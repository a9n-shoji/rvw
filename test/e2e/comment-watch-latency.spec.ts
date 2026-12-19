import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { RvwDatabase } from "../../src/infrastructure/db/database.js";
import { commitFile, createGitRepository, git } from "../fixtures/git-repository.js";

const stateScript = path.resolve("skills/rvw-watch-comments/scripts/watch-state.mjs");
const driverScript = path.resolve("skills/rvw-watch-comments/scripts/watch-driver.mjs");
const investigationScript = path.resolve("skills/rvw-watch-comments/scripts/investigation.mjs");
const preflightScript = path.resolve("skills/rvw-watch-comments/scripts/preflight.mjs");
const cli = path.resolve("dist/cli.mjs");
const pullRequestUrl = "https://github.com/acme/review-repo/pull/77";
const sourcePath = "src/cli/main.ts";

function runState(
  state: string,
  command: string,
  args: string[] = [],
  input?: unknown,
  env?: NodeJS.ProcessEnv,
) {
  const result = spawnSync(process.execPath, [stateScript, command, "--state", state, ...args], {
    encoding: "utf8",
    ...(env === undefined ? {} : { env }),
    ...(input === undefined ? {} : { input: JSON.stringify(input) }),
  });
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as Record<string, unknown>;
}

function childEnvironment(databasePath: string): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  delete environment.RVW_AGENT_SOCKET_PATH;
  return {
    ...environment,
    RVW_DATABASE_PATH: databasePath,
    RVW_BIN: process.execPath,
    RVW_BIN_ARGS_JSON: JSON.stringify([cli]),
  };
}

function collectJsonLines(child: ChildProcessWithoutNullStreams) {
  const messages: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    predicate: (message: Record<string, unknown>) => boolean;
    resolve: (message: Record<string, unknown>) => void;
  }> = [];
  let buffered = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffered += chunk;
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const line of lines.filter(Boolean)) {
      const message = JSON.parse(line) as Record<string, unknown>;
      messages.push(message);
      for (const waiter of [...waiters]) {
        if (!waiter.predicate(message)) continue;
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  });
  return {
    messages,
    waitFor(predicate: (message: Record<string, unknown>) => boolean) {
      const existing = messages.find(predicate);
      if (existing) return Promise.resolve(existing);
      return new Promise<Record<string, unknown>>((resolve, reject) => {
        const waiter = { predicate, resolve };
        waiters.push(waiter);
        setTimeout(() => {
          const index = waiters.indexOf(waiter);
          if (index < 0) return;
          waiters.splice(index, 1);
          reject(new Error("Timed out waiting for watch-driver output"));
        }, 10_000);
      });
    },
  };
}

function startWatch(autoFinish: boolean, capacity = 1) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-watch-e2e-"));
  const databasePath = path.join(directory, "rvw.db");
  const state = path.join(directory, "watch-state.db");
  const database = new RvwDatabase({ filePath: databasePath, migrationsDirectory: "./migrations" });
  // A typed reference retains a Git ref. Keep those writes inside the fixture repository.
  const repository = createGitRepository("rvw-watch-source-");
  const baseOid = git(repository, "rev-parse", "HEAD");
  mkdirSync(path.join(repository, "src/cli"), { recursive: true });
  const source = git(process.cwd(), "show", `HEAD:${sourcePath}`);
  const headOid = commitFile(repository, sourcePath, source, "Add CLI source");
  const pullRequest = database.upsertPullRequest(
    {
      host: "github.com",
      owner: "acme",
      repository: "review-repo",
      number: 77,
      url: pullRequestUrl,
      authorLogin: "review-author",
      headRepositoryOwner: "acme",
      headRepositoryName: "review-repo",
      title: "Measure comment acknowledgement latency",
      body: "Keep the watcher feedback loop short.",
      baseRefName: "main",
      baseOid,
      headRefName: "feature/watch-latency",
      headOid,
      createdAt: "2026-08-19T00:00:00.000Z",
      updatedAt: "2026-08-20T00:00:00.000Z",
      state: "OPEN",
      isDraft: false,
      approvalCount: 0,
    },
    { localRepositoryPath: repository, gitCommonDir: path.join(repository, ".git") },
    baseOid,
  );
  runState(state, "init");

  const startedAt = performance.now();
  const preflight = spawnSync(process.execPath, [preflightScript], {
    encoding: "utf8",
    env: childEnvironment(databasePath),
  });
  expect(preflight.status, preflight.stderr).toBe(0);
  expect(JSON.parse(preflight.stdout)).toMatchObject({
    ok: true,
    rvw: { protocolVersion: 9, missingCapabilities: [] },
    checks: { agentStatus: true, agentPingInspected: true },
  });
  runState(state, "activate", [], undefined, childEnvironment(databasePath));
  const driver = spawn(
    process.execPath,
    [
      driverScript,
      state,
      "--auto-ack",
      "--max-in-flight",
      String(capacity),
      ...(autoFinish ? ["--auto-finish"] : []),
    ],
    {
      env: childEnvironment(databasePath),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const output = collectJsonLines(driver);
  const driverExit = new Promise<number | null>((resolve) => driver.once("close", resolve));
  let stderr = "";
  driver.stderr.setEncoding("utf8");
  driver.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  async function stop() {
    if (driver.exitCode === null && driver.signalCode === null) driver.kill("SIGTERM");
    const exitCode = await driverExit;
    database.close();
    rmSync(directory, { recursive: true, force: true });
    rmSync(repository, { recursive: true, force: true });
    expect(exitCode, stderr).toBe(0);
  }
  return { database, databasePath, state, pullRequest, headOid, source, output, startedAt, stop };
}

test("watch startup, auto-ack, and final replacement stay on the fast path", async () => {
  const { database, databasePath, state, pullRequest, headOid, output, startedAt, stop } =
    startWatch(false);
  try {
    await output.waitFor((message) => message.type === "watch-ready");
    const startupMs = performance.now() - startedAt;
    const postedAt = performance.now();
    const comment = database.createComment({
      pullRequestId: pullRequest.id,
      createdHeadOid: headOid,
      target: { kind: "pull-request" },
      body: "Please confirm that the acknowledgement is immediate.",
      authorLabel: "Reviewer",
    });

    const acknowledged = await output.waitFor((message) => message.type === "batch-acknowledged");
    const acknowledgementMs = performance.now() - postedAt;
    const leaseId = String(acknowledged.leaseId);
    const operation = (
      acknowledged.operations as Array<{ commentRef: string; statusPostId: string }>
    )[0];
    expect(operation).toBeDefined();
    if (!operation) throw new Error("auto-ack did not return an operation");
    expect(operation.commentRef).toBe(comment.ref);
    const finalBody = "📝 調査結果\n\nWatcher fast path verified.";
    const edited = spawnSync(
      process.execPath,
      [
        cli,
        "comment",
        "edit",
        operation.commentRef,
        "--post",
        operation.statusPostId,
        "--stdin",
        "--json",
      ],
      {
        encoding: "utf8",
        env: childEnvironment(databasePath),
        input: JSON.stringify({ body: finalBody, relatedCommitOid: null }),
      },
    );
    expect(edited.status, edited.stderr).toBe(0);
    runState(
      state,
      "complete",
      ["--lease", leaseId],
      { postIds: [] },
      childEnvironment(databasePath),
    );

    expect(database.getComment(comment.id)?.posts).toMatchObject([
      { isRoot: true, body: "Please confirm that the acknowledgement is immediate." },
      { id: operation.statusPostId, isRoot: false, body: finalBody },
    ]);
    database.insertReply(comment.id, {
      body: "Please also confirm that a follow-up keeps the first answer.",
      authorLabel: "Reviewer",
    });

    const followUpAcknowledged = await output.waitFor(
      (message) =>
        message.type === "batch-acknowledged" && message.batchId !== acknowledged.batchId,
    );
    const followUpLeaseId = String(followUpAcknowledged.leaseId);
    const followUpOperation = (
      followUpAcknowledged.operations as Array<{ commentRef: string; statusPostId: string }>
    )[0];
    expect(followUpOperation).toBeDefined();
    if (!followUpOperation) throw new Error("follow-up auto-ack did not return an operation");
    expect(followUpOperation.commentRef).toBe(comment.ref);
    expect(followUpOperation.statusPostId).not.toBe(operation.statusPostId);

    const pendingPosts = database.listCommentPosts(comment.id);
    expect(pendingPosts.find((post) => post.id === operation.statusPostId)?.body).toBe(finalBody);
    expect(pendingPosts.find((post) => post.id === followUpOperation.statusPostId)?.body).toBe(
      "🔎 確認中です…",
    );

    const followUpFinalBody = "📝 追加調査結果\n\nThe first answer was preserved.";
    const followUpEdited = spawnSync(
      process.execPath,
      [
        cli,
        "comment",
        "edit",
        followUpOperation.commentRef,
        "--post",
        followUpOperation.statusPostId,
        "--stdin",
        "--json",
      ],
      {
        encoding: "utf8",
        env: childEnvironment(databasePath),
        input: JSON.stringify({ body: followUpFinalBody, relatedCommitOid: null }),
      },
    );
    expect(followUpEdited.status, followUpEdited.stderr).toBe(0);
    runState(
      state,
      "complete",
      ["--lease", followUpLeaseId],
      { postIds: [] },
      childEnvironment(databasePath),
    );

    const finalPosts = database.listCommentPosts(comment.id);
    expect(finalPosts.find((post) => post.id === operation.statusPostId)?.body).toBe(finalBody);
    expect(finalPosts.find((post) => post.id === followUpOperation.statusPostId)?.body).toBe(
      followUpFinalBody,
    );
    expect(startupMs).toBeLessThan(5_000);
    expect(acknowledgementMs).toBeLessThan(5_000);
    console.log(
      JSON.stringify({
        latency: {
          startupMs: Math.round(startupMs),
          acknowledgementMs: Math.round(acknowledgementMs),
        },
      }),
    );
  } finally {
    await stop();
  }
});

function startInvestigations(capacity = 1) {
  const watch = startWatch(true, capacity);
  const { output } = watch;
  const seen = new Set<string>();
  async function nextInvestigation(commentRef: string) {
    const message = await output.waitFor(
      (frame) => frame.type === "batch-acknowledged" && !seen.has(String(frame.leaseId)),
    );
    expect(message).toMatchObject({
      commentRef,
      lane: "investigate",
      leaseId: expect.any(String),
      statusPostId: expect.any(String),
      investigation: { requestPath: expect.any(String) },
    });
    const leaseId = String(message.leaseId);
    seen.add(leaseId);
    const { requestPath, continuation } = message.investigation as {
      requestPath: string;
      continuation?: { previousLeaseId: string; question: string };
    };
    return { leaseId, statusPostId: String(message.statusPostId), requestPath, continuation };
  }

  async function submit(
    { leaseId, requestPath }: { leaseId: string; requestPath: string },
    answer: string | { body: string; relatedCommitOid: string; references: unknown[] },
  ) {
    const result = spawnSync(
      process.execPath,
      [
        investigationScript,
        requestPath,
        ...(typeof answer === "string" ? ["--text", answer] : ["--json"]),
      ],
      {
        encoding: "utf8",
        ...(typeof answer === "string" ? {} : { input: JSON.stringify(answer) }),
      },
    );
    expect(result.status, result.stderr).toBe(0);
    const outcome = await output.waitFor(
      (frame) =>
        frame.leaseId === leaseId &&
        (frame.type === "investigation-completed" || frame.type === "investigation-needs-review"),
    );
    expect(existsSync(path.dirname(requestPath))).toBe(false);
    return outcome;
  }

  return { ...watch, nextInvestigation, submit };
}

test("overlapping questions can finish in order without weakening protection for human edits", async () => {
  const { database, pullRequest, headOid, output, nextInvestigation, submit, state, stop } =
    startInvestigations(3);
  try {
    await output.waitFor((frame) => frame.type === "watch-ready");
    const thread = database.createComment({
      pullRequestId: pullRequest.id,
      createdHeadOid: headOid,
      target: { kind: "pull-request" },
      body: "What changed?",
      lastModifiedBy: "human",
    });
    const first = await nextInvestigation(thread.ref);
    database.insertReply(thread.id, { body: "What about tests?", lastModifiedBy: "human" });
    const second = await nextInvestigation(thread.ref);
    database.insertReply(thread.id, { body: "And deployment?", lastModifiedBy: "human" });
    const third = await nextInvestigation(thread.ref);
    expect(await submit(first, "New CLI.")).toMatchObject({ type: "investigation-completed" });
    expect(await submit(second, "Tests passed.")).toMatchObject({
      type: "investigation-completed",
    });
    const edited = database.updateCommentPost(
      thread.id,
      first.statusPostId,
      "Correction.",
      null,
      [],
      "human",
    );
    expect(await submit(third, "Ready.")).toMatchObject({
      type: "investigation-needs-review",
      reason: "context-changed",
    });
    const posts = database.listCommentPosts(thread.id);
    expect(posts).toHaveLength(6);
    expect(posts.find((p) => p.id === first.statusPostId)).toEqual(edited);
    expect(posts.find((p) => p.id === second.statusPostId)?.body).toBe(
      "📝 調査結果\n\nTests passed.",
    );
    expect(posts.find((p) => p.id === third.statusPostId)?.body).toBe("🔎 確認中です…");
    expect(runState(state, "status")).toMatchObject({ batches: { completed: 2, inFlight: 1 } });
  } finally {
    await stop();
  }
});

test("auto-finish posts guarded investigation answers and continues only matching threads", async () => {
  const { database, state, pullRequest, headOid, source, output, stop, nextInvestigation, submit } =
    startInvestigations();
  try {
    const ready = await output.waitFor((frame) => frame.type === "watch-ready");
    expect(ready).toMatchObject({ autoAck: true, autoFinish: true, intervalMs: 100 });
    const location = { path: sourcePath, startLine: 1, endLine: 1 };
    const comment = database.createComment({
      pullRequestId: pullRequest.id,
      createdHeadOid: headOid,
      target: {
        kind: "document",
        documentKind: "repository-file",
        sourceOid: headOid,
        ...location,
      },
      body: "Where does the CLI source begin?",
      lastModifiedBy: "human",
    });
    const initial = await nextInvestigation(comment.ref);
    expect(initial.continuation).toBeUndefined();
    expect(JSON.parse(readFileSync(initial.requestPath, "utf8"))).toMatchObject({
      operations: [
        {
          thread: {
            comment: { target: comment.target },
            exactSource: {
              sourceOid: headOid,
              excerpt: { text: expect.stringContaining(source.split("\n")[0]!) },
            },
          },
        },
      ],
    });
    const answer = {
      // A legal near-limit answer crosses a pipe boundary inside a multibyte character.
      body: "See the [first line](rvw-ref:cli).\n" + "文".repeat(21_820),
      relatedCommitOid: headOid,
      references: [{ id: "cli", label: "CLI", ...location }],
    };
    expect(await submit(initial, answer)).toMatchObject({ type: "investigation-completed" });
    const firstPosts = database.listCommentPosts(comment.id);
    expect(firstPosts).toMatchObject([
      { isRoot: true, body: comment.posts[0]!.body },
      {
        ...answer,
        id: initial.statusPostId,
        body: "📝 調査結果\n\n" + answer.body,
        lastModifiedBy: "agent",
      },
    ]);

    const question = database.insertReply(comment.id, {
      body: "Is that reference pinned to this commit?",
      lastModifiedBy: "human",
    });
    const followUp = await nextInvestigation(comment.ref);
    expect(followUp.continuation).toEqual({
      previousLeaseId: initial.leaseId,
      question: question.body,
    });
    const shortAnswer = "Yes, it uses the exact commit.";
    expect(await submit(followUp, shortAnswer)).toMatchObject({ type: "investigation-completed" });
    const answered = database.listCommentPosts(comment.id);
    expect(answered).toMatchObject([
      ...firstPosts,
      question,
      {
        id: followUp.statusPostId,
        body: "📝 調査結果\n\n" + shortAnswer,
        relatedCommitOid: null,
        references: [],
      },
    ]);
    expect(runState(state, "status")).toMatchObject({ batches: { inFlight: 0, completed: 2 } });
    console.log(
      JSON.stringify({
        postToSavedReplyMsWithoutModel: {
          initial: Date.parse(firstPosts[1]!.updatedAt) - Date.parse(firstPosts[0]!.createdAt),
          followUp: Date.parse(answered[3]!.updatedAt) - Date.parse(question.createdAt),
        },
      }),
    );

    // Editing an earlier question invalidates continuation even with the same thread and source.
    const revised = database.updateCommentPost(
      comment.id,
      question.id,
      "Revised question",
      null,
      [],
      "human",
    );
    const pending = database.insertReply(comment.id, {
      body: "Another question",
      lastModifiedBy: "human",
    });
    const stale = await nextInvestigation(comment.ref);
    expect(stale.continuation).toBeUndefined();
    const changed = database.updateCommentPost(
      comment.id,
      pending.id,
      "Changed while investigating",
      null,
      [],
      "human",
    );
    expect(await submit(stale, "Reply to the old question")).toMatchObject({
      type: "investigation-needs-review",
      reason: "context-changed",
      statusPostId: stale.statusPostId,
    });
    expect(database.listCommentPosts(comment.id)).toMatchObject([
      ...firstPosts,
      revised,
      answered[3],
      changed,
      { id: stale.statusPostId, body: "🔎 確認中です…" },
    ]);
    expect(runState(state, "status")).toMatchObject({
      batches: { inFlight: 1, completed: 2 },
      inFlightBatches: [{ leaseId: stale.leaseId }],
    });
  } finally {
    await stop();
  }
});
