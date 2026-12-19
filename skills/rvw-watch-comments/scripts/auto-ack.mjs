#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { runRvw, successfulJson } from "./rvw-command.mjs";

const ACKNOWLEDGEMENT_BODY = "🔎 確認中です…";
const MAX_AUTHOR_LABEL_CHARACTERS = 100;
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const stateScript = path.join(scriptDirectory, "watch-state.mjs");

function fail(message, details, domain) {
  const error = new Error(message);
  error.details = details;
  if (typeof domain === "string") error.domain = domain;
  throw error;
}

function parseOptions(values) {
  const options = {};
  for (let index = 0; index < values.length; index += 2) {
    const key = values[index];
    const value = values[index + 1];
    if (!key?.startsWith("--") || value === undefined || value.startsWith("--")) {
      fail(`Expected --name value, received ${key ?? ""}`);
    }
    options[key.slice(2)] = value;
  }
  return options;
}

function required(options, key) {
  const value = options[key];
  if (typeof value !== "string" || value.length === 0) fail(`--${key} is required`);
  return value;
}

async function runState(state, command, args = [], input) {
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [stateScript, command, "--state", state, ...args], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const stdout = [];
  const stderr = [];
  child.stdout.on("data", (chunk) => stdout.push(chunk));
  child.stderr.on("data", (chunk) => stderr.push(chunk));
  child.stdin.end(input === undefined ? undefined : JSON.stringify(input));
  const code = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  const stdoutText = Buffer.concat(stdout).toString("utf8");
  const stderrText = Buffer.concat(stderr).toString("utf8");
  let json = null;
  try {
    json = JSON.parse(stdoutText);
  } catch {
    // Report the original output below.
  }
  if (code !== 0 || !json?.ok) {
    let reported = null;
    try {
      reported = JSON.parse(stderrText);
    } catch {
      // Keep the raw stderr in the failure details.
    }
    fail(
      `watch-state ${command} failed`,
      { code, stdout: stdoutText, stderr: stderrText },
      typeof reported?.domain === "string" ? reported.domain : undefined,
    );
  }
  return json;
}

function rvwFailure(command, result) {
  return {
    command,
    exitCode: result.code,
    signal: result.signal,
    output: result.json,
    stderr: result.stderr.trim() || null,
    stdout: result.json ? null : result.stdout.trim() || null,
  };
}

function isGone(result) {
  return (
    result.json?.ok === false &&
    ["COMMENT_NOT_FOUND", "NOT_FOUND"].includes(result.json?.error?.code)
  );
}

function isResolved(result) {
  return successfulJson(result) && result.json?.comment?.resolved === true;
}

function isNoLongerActionable(result) {
  return result.json?.ok === false && result.json?.error?.code === "COMMENT_NOT_ACTIONABLE";
}

function authorityDomain(result) {
  return result?.json?.error?.code === "WATCH_TASK_SUPERSEDED" ? "authority" : undefined;
}

async function skipOperation(state, leaseId, operation, reason, thread) {
  await runState(state, "skip", ["--lease", leaseId], {
    commentRef: operation.commentRef,
    reason,
  });
  return {
    ...operation,
    status: "skipped",
    skipReason: reason,
    acknowledgement: "skipped",
    thread,
  };
}

function isAcknowledgement(post) {
  return (
    post.isRoot === false &&
    post.lastModifiedBy === "agent" &&
    post.body === ACKNOWLEDGEMENT_BODY &&
    post.allowChanges === false &&
    post.relatedCommitOid === null &&
    post.references?.length === 0 &&
    typeof post.updatedAt === "string"
  );
}

async function finalizeRevokedChange(operation, post, watchTask) {
  const stopped = await runRvw(
    ["comment", "edit", operation.commentRef, "--post", post.id, "--stdin", "--json"],
    {
      input: {
        body: "📝 調査結果\n変更許可が取り消されたため、この変更作業を停止しました。",
        relatedCommitOid: null,
        references: [],
        watchTask,
        expectedAcknowledgementAt: post.updatedAt,
      },
    },
  );
  if (successfulJson(stopped)) return "permission-revoked";
  if (isNoLongerActionable(stopped)) return "resolved";
  if (isGone(stopped) || stopped.json?.error?.code === "COMMENT_POST_NOT_FOUND") return "gone";
  if (stopped.json?.error?.code === "STALE_CONTENT") return "status-changed";
  fail("Cannot finalize revoked change acknowledgement", undefined, authorityDomain(stopped));
}

async function acknowledgeOperation(state, claimed, operation, threadResult, currentEvents) {
  const { leaseId, watchTask } = claimed;
  const thread = threadResult.json;
  const skip = (reason) => skipOperation(state, leaseId, operation, reason, thread);
  if (isGone(threadResult)) {
    return await skipOperation(state, leaseId, operation, "gone", null);
  }
  if (!successfulJson(threadResult)) {
    fail(
      `rvw comment get failed for ${operation.commentRef}`,
      { failure: rvwFailure("comment get", threadResult) },
      authorityDomain(threadResult),
    );
  }
  if (isResolved(threadResult)) return await skip("resolved");

  // A crash can interrupt delivery after the rvw edit commits but before task completion.
  // Only reuse a still-pending reply. Never reset an existing post to the acknowledgement.
  let post;
  if (operation.statusPostId !== null || operation.status === "acknowledged") {
    post = thread.comment.posts.find((item) => item.id === operation.statusPostId);
    if (!post) return await skip("gone");
    if (!isAcknowledgement(post)) return await skip("status-changed");
  }
  const events = claimed.events.filter((event) => event.commentRef === operation.commentRef);
  const withdrawnPostIds = events
    .filter((event) => !currentEvents.has(event))
    .map((event) => event.postId);
  if (events.length === withdrawnPostIds.length) {
    if (!thread.comment.posts.some((item) => withdrawnPostIds.includes(item.id))) {
      return await skip("gone");
    }
    // Older CLIs cannot condition the edit on the acknowledgement still being intact.
    const reason =
      post && thread.investigationContext
        ? await finalizeRevokedChange(operation, post, watchTask)
        : "permission-revoked";
    return await skip(reason);
  }
  if (!post) {
    const reply = await runRvw(["comment", "reply", operation.commentRef, "--stdin", "--json"], {
      input: {
        body: ACKNOWLEDGEMENT_BODY,
        idempotencyKey: operation.idempotencyKey,
        watchTask,
        ...(operation.authorLabel === null ? {} : { authorLabel: operation.authorLabel }),
      },
    });
    if (isNoLongerActionable(reply)) return await skip("resolved");
    if (isGone(reply) || reply.json?.error?.code === "IDEMPOTENCY_RESULT_DELETED") {
      return await skip("gone");
    }
    if (!successfulJson(reply) || typeof reply.json?.post?.id !== "string") {
      fail(
        `rvw comment reply failed for ${operation.commentRef}`,
        { failure: rvwFailure("comment reply", reply) },
        authorityDomain(reply),
      );
    }
    post = reply.json.post;
  }
  await runState(state, "ack", ["--lease", leaseId], {
    commentRef: operation.commentRef,
    postId: post.id,
    withdrawnPostIds,
  });
  // Replaying a reply after a crash before "ack" returns the post's current body.
  // Suppress its original event even if it was subsequently edited.
  if (!isAcknowledgement(post)) {
    return await skipOperation(
      state,
      leaseId,
      { ...operation, statusPostId: post.id },
      "status-changed",
      thread,
    );
  }
  return {
    ...operation,
    statusPostId: post.id,
    status: "acknowledged",
    statusUpdatedAt: post.updatedAt,
    acknowledgement: operation.statusPostId === null ? "created" : "reused",
    thread,
  };
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const state = path.resolve(required(options, "state"));
  const pullRequest = required(options, "pull-request");
  const authorLabel = options["author-label"] ?? null;
  if (
    authorLabel !== null &&
    (authorLabel.length === 0 || authorLabel.length > MAX_AUTHOR_LABEL_CHARACTERS)
  ) {
    fail(`--author-label must contain 1 through ${MAX_AUTHOR_LABEL_CHARACTERS} characters`);
  }
  let claimed = null;
  try {
    const claimArgs = ["--pull-request", pullRequest];
    if (options.lane) claimArgs.push("--lane", options.lane);
    if (options["write-key"]) claimArgs.push("--write-key", options["write-key"]);
    if (authorLabel === null) claimArgs.push("--no-author-label");
    else claimArgs.push("--author-label", authorLabel);
    claimed = await runState(state, "claim", claimArgs);
    const threads = new Map(
      await Promise.all(
        claimed.operations.map(async ({ commentRef }) => [
          commentRef,
          await runRvw(["comment", "get", commentRef, "--json"]),
        ]),
      ),
    );
    const currentEvents = new Set(
      claimed.events.filter((event) =>
        threads
          .get(event.commentRef)
          ?.json?.comment?.posts.some(
            (post) =>
              post.id === event.postId && (!event.allowChanges || post.allowChanges === true),
          ),
      ),
    );
    const operations = [];
    for (const operation of claimed.operations) {
      operations.push(
        await acknowledgeOperation(
          state,
          claimed,
          { ...operation, authorLabel: claimed.authorLabel },
          threads.get(operation.commentRef),
          currentEvents,
        ),
      );
    }
    const actionableOperations = operations.filter(
      (operation) => operation.status === "acknowledged",
    );
    const skippedOperations = operations.filter((operation) => operation.status === "skipped");
    const actionableCommentRefs = new Set(
      actionableOperations.map((operation) => operation.commentRef),
    );
    if (actionableOperations.length === 0) {
      await runState(state, "complete", ["--lease", claimed.leaseId], { postIds: [] });
      process.stdout.write(
        `${JSON.stringify({
          ok: true,
          type: "skipped",
          batchId: claimed.batchId,
          pullRequest: claimed.pullRequest,
          attempts: claimed.attempts,
          events: [],
          operations: [],
          skippedOperations,
        })}\n`,
      );
      return;
    }
    // Fence dispatch as well as the acknowledgement writes. A task superseded while
    // reading or acknowledging the batch must not emit new actionable work.
    await runState(state, "verify");
    process.stdout.write(
      `${JSON.stringify({
        ok: true,
        type: "acknowledged",
        leaseId: claimed.leaseId,
        batchId: claimed.batchId,
        pullRequest: claimed.pullRequest,
        attempts: claimed.attempts,
        writeKey: claimed.writeKey,
        lane: claimed.lane,
        events: [...currentEvents].filter((event) => actionableCommentRefs.has(event.commentRef)),
        operations: actionableOperations,
        skippedOperations,
      })}\n`,
    );
  } catch (error) {
    let leaseFailure = null;
    if (claimed?.leaseId) {
      try {
        leaseFailure = await runState(state, "fail", ["--lease", claimed.leaseId], {
          error: error instanceof Error ? error.message : String(error),
          retryable: true,
        });
      } catch (failError) {
        leaseFailure = { ok: false, error: String(failError) };
      }
    }
    process.stdout.write(
      `${JSON.stringify({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        ...(typeof error?.domain === "string" ? { domain: error.domain } : {}),
        details: error?.details ?? null,
        leaseFailure,
      })}\n`,
    );
    process.exitCode = 1;
  }
}

await main();
