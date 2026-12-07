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

async function acknowledgeOperation(state, leaseId, operation, threadResult, watchTask) {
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
  if (isResolved(threadResult)) {
    return await skipOperation(state, leaseId, operation, "resolved", threadResult.json);
  }
  if (operation.statusPostId === null) {
    const reply = await runRvw(["comment", "reply", operation.commentRef, "--stdin", "--json"], {
      input: {
        body: ACKNOWLEDGEMENT_BODY,
        idempotencyKey: operation.idempotencyKey,
        watchTask,
        ...(operation.authorLabel === null ? {} : { authorLabel: operation.authorLabel }),
      },
    });
    if (isNoLongerActionable(reply)) {
      return await skipOperation(state, leaseId, operation, "resolved", threadResult.json);
    }
    if (!successfulJson(reply) || typeof reply.json?.post?.id !== "string") {
      fail(
        `rvw comment reply failed for ${operation.commentRef}`,
        { failure: rvwFailure("comment reply", reply) },
        authorityDomain(reply),
      );
    }
    await runState(state, "ack", ["--lease", leaseId], {
      commentRef: operation.commentRef,
      postId: reply.json.post.id,
    });
    return {
      ...operation,
      statusPostId: reply.json.post.id,
      status: "acknowledged",
      acknowledgement: "created",
      thread: threadResult.json,
    };
  }
  const edit = await runRvw(
    [
      "comment",
      "edit",
      operation.commentRef,
      "--post",
      operation.statusPostId,
      "--stdin",
      "--json",
    ],
    {
      input: {
        body: ACKNOWLEDGEMENT_BODY,
        relatedCommitOid: null,
        watchTask,
      },
    },
  );
  if (isNoLongerActionable(edit)) {
    return await skipOperation(state, leaseId, operation, "resolved", threadResult.json);
  }
  if (!successfulJson(edit)) {
    fail(
      `rvw comment edit failed for ${operation.commentRef}`,
      { failure: rvwFailure("comment edit", edit) },
      authorityDomain(edit),
    );
  }
  await runState(state, "ack", ["--lease", leaseId], {
    commentRef: operation.commentRef,
    postId: operation.statusPostId,
  });
  return {
    ...operation,
    status: "acknowledged",
    acknowledgement: "restored",
    thread: threadResult.json,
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
    const authority = await runState(state, "verify");
    const watchTask = { taskId: authority.taskId, generation: authority.generation };
    const claimArgs = ["--pull-request", pullRequest];
    if (options.lane) claimArgs.push("--lane", options.lane);
    if (options["write-key"]) claimArgs.push("--write-key", options["write-key"]);
    if (authorLabel === null) claimArgs.push("--no-author-label");
    else claimArgs.push("--author-label", authorLabel);
    claimed = await runState(state, "claim", claimArgs);
    const threadResults = await Promise.all(
      claimed.operations.map((operation) =>
        runRvw(["comment", "get", operation.commentRef, "--json"]),
      ),
    );
    const operations = [];
    for (let index = 0; index < claimed.operations.length; index += 1) {
      const operation = claimed.operations[index];
      const thread = threadResults[index];
      if (
        claimed.lane === "change" &&
        successfulJson(thread) &&
        !claimed.events.some(
          (event) =>
            event.commentRef === operation.commentRef &&
            thread.json.comment.posts.some(
              (post) => post.id === event.postId && post.allowChanges === true,
            ),
        )
      ) {
        if (operation.statusPostId && !thread.json.comment.resolved) {
          const stopped = await runRvw(
            [
              "comment",
              "edit",
              operation.commentRef,
              "--post",
              operation.statusPostId,
              "--stdin",
              "--json",
            ],
            {
              input: {
                body: "📝 調査結果\n変更許可が取り消されたため、この変更作業を停止しました。",
                relatedCommitOid: null,
                references: [],
                watchTask,
              },
            },
          );
          if (!successfulJson(stopped)) {
            fail(
              "Cannot finalize revoked change acknowledgement",
              undefined,
              authorityDomain(stopped),
            );
          }
        }
        operations.push(
          await skipOperation(state, claimed.leaseId, operation, "permission-revoked", thread.json),
        );
        continue;
      }
      operations.push(
        await acknowledgeOperation(
          state,
          claimed.leaseId,
          { ...claimed.operations[index], authorLabel: claimed.authorLabel },
          threadResults[index],
          watchTask,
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
        events: claimed.events.filter((event) => actionableCommentRefs.has(event.commentRef)),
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
