import { existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const script = path.resolve("skills/rvw-watch-comments/scripts/watch-state.mjs");
const authorityScript = path.resolve("test/fixtures/fake-watch-authority-rvw.mjs");

function authorityEnvironment(state: string) {
  return {
    ...process.env,
    RVW_BIN: process.execPath,
    RVW_BIN_ARGS_JSON: JSON.stringify([authorityScript]),
    FAKE_WATCH_STATE: state,
  };
}

function run(
  state: string,
  command: string,
  args: string[] = [],
  input?: unknown,
  environment: Record<string, string> = {},
) {
  const result = spawnSync(process.execPath, [script, command, "--state", state, ...args], {
    encoding: "utf8",
    env: { ...authorityEnvironment(state), ...environment },
    ...(input === undefined ? {} : { input: JSON.stringify(input) }),
  });
  if (result.status !== 0) throw new Error(result.stderr);
  return JSON.parse(result.stdout) as Record<string, unknown>;
}

function bindAuthority(state: string) {
  const database = new DatabaseSync(state);
  database.prepare("UPDATE meta SET value = '1' WHERE key = 'watch_ownership_schema'").run();
  database
    .prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('watch_generation', '1')")
    .run();
  database
    .prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('watch_ownership_status', 'active')")
    .run();
  database.close();
}

function ingest(state: string, frame: unknown) {
  const result = run(state, "ingest", [], frame);
  if ((frame as { type?: unknown })?.type === "ready") bindAuthority(state);
  return result;
}

describe("rvw-watch-comments task state", () => {
  function permissionLease(allowChanges = false, eventCount = 1) {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-artifact-")), "task.db");
    const pr = "https://github.com/acme/repo/pull/1";
    run(state, "init");
    ingest(state, {
      type: "ready",
      databaseId: "abc123abc123abc123abc123abc123ab",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    const enqueue = (sequence: number) =>
      ingest(state, {
        type: "comment-posted",
        cursor: `cursor-${sequence}`,
        event: {
          sequence,
          postId: `post-${sequence}`,
          commentRef: `rvw://comment/${sequence}`,
          pullRequestUrl: pr,
          createdAt: new Date().toISOString(),
          deleted: false,
          allowChanges,
        },
      });
    for (let sequence = 1; sequence <= eventCount; sequence++) enqueue(sequence);
    const lease = run(state, "claim", [
      "--pull-request",
      pr,
      "--lane",
      allowChanges ? "change" : "investigate",
    ]);
    const args = ["--lease", String(lease.leaseId), "--write-key", "acme/repo#feature"];
    return { state, pr, lease, args, enqueue };
  }

  describe("finish-investigation", () => {
    const expectedInvestigation = {
      headOid: "a".repeat(40),
      statusUpdatedAt: "2026-08-20T00:00:01.000Z",
      triggers: [{ postId: "post-1", updatedAt: "2026-08-20T00:00:00.000Z" }],
    };

    function acknowledgedLease({ allowChanges = false, eventCount = 1 } = {}) {
      const { state, pr, lease, args } = permissionLease(allowChanges, eventCount);
      const leaseArgs = ["--lease", String(lease.leaseId)];
      const input = {
        pullRequest: pr,
        commentRef: "rvw://comment/1",
        statusPostId: "ack-1",
        expectedInvestigation,
        body: "📝 調査結果\n\nAnswer",
        relatedCommitOid: null,
        references: [],
      };
      run(state, "ack", leaseArgs, { commentRef: input.commentRef, postId: input.statusPostId });

      function expectRejected(reason: string, changes: Partial<typeof input> = {}) {
        const before = run(state, "status");
        expect(before).toMatchObject({ batches: { inFlight: 1 } });
        const editMarker = state + ".edit";
        const environment = {
          RVW_BIN_ARGS_JSON: JSON.stringify([
            "-e",
            "require('node:fs').writeFileSync(process.argv[1], 'attempted')",
            "--",
            editMarker,
          ]),
        };
        expect(() =>
          run(state, "finish-investigation", leaseArgs, { ...input, ...changes }, environment),
        ).toThrow(reason);
        expect(existsSync(editMarker)).toBe(false);
        expect(run(state, "status")).toEqual(before);
      }
      return { state, pr, lease, leaseArgs, args, expectRejected };
    }

    it("rejects a failed lease even when its retry owns the same status post", () => {
      const { state, pr, lease, leaseArgs, expectRejected } = acknowledgedLease();
      run(state, "fail", leaseArgs, { error: "worker interrupted", retryable: true });
      const database = new DatabaseSync(state);
      database
        .prepare("UPDATE batches SET next_attempt_at = NULL WHERE id = ?")
        .run(String(lease.batchId));
      database.close();
      const retry = run(state, "claim", ["--pull-request", pr]);
      expect(retry.leaseId).not.toBe(lease.leaseId);
      expect(retry).toMatchObject({
        batchId: lease.batchId,
        operations: [{ status: "acknowledged", statusPostId: "ack-1" }],
      });
      expectRejected("Not a live read-only investigation");
    });

    it("rejects a different PR, comment or acknowledgement before editing", () => {
      const { expectRejected } = acknowledgedLease();
      expectRejected("Not a live read-only investigation", {
        pullRequest: "https://github.com/acme/repo/pull/2",
      });
      expectRejected("Investigation status post mismatch", { commentRef: "rvw://comment/2" });
      expectRejected("Investigation status post mismatch", { statusPostId: "ack-2" });
    });

    it("cannot complete a second operation by answering just the first thread", () => {
      acknowledgedLease({ eventCount: 2 }).expectRejected("Investigation status post mismatch");
    });

    it("rejects a change lease even before it reserves a writer", () => {
      acknowledgedLease({ allowChanges: true }).expectRejected(
        "Not a live read-only investigation",
      );
    });

    it("keeps the Artifact write reservation on a rejected investigation", () => {
      const { state, args, expectRejected } = acknowledgedLease();
      run(state, "reserve-write", [...args, "--purpose", "artifact"]);
      expectRejected("Not a live read-only investigation");
    });

    it("rejects missing, replaced or additional triggers before editing", () => {
      const { expectRejected } = acknowledgedLease();
      const other = { postId: "post-2", updatedAt: "2026-08-20T00:00:02.000Z" };
      for (const triggers of [[], [other], [...expectedInvestigation.triggers, other]]) {
        expectRejected("Investigation trigger mismatch", {
          expectedInvestigation: { ...expectedInvestigation, triggers },
        });
      }
    });
  });

  it("reserves unchecked Artifact work without granting code permission and serializes writers", () => {
    const { state, pr, args, enqueue } = permissionLease();
    expect(() => run(state, "reserve-write", args)).toThrow("no change permission");
    expect(() => run(state, "reserve-write", [...args, "--purpose", "unknown"])).toThrow(
      "purpose must be code or artifact",
    );
    expect(run(state, "reserve-write", [...args, "--purpose", "artifact"])).toMatchObject({
      purpose: "artifact",
      status: "reserved",
      writeKey: "acme/repo#feature",
    });
    expect(() => run(state, "reserve-write", args)).toThrow("no change permission");
    enqueue(2);
    const second = run(state, "claim", ["--pull-request", pr]);
    expect(() =>
      run(state, "reserve-write", [
        "--lease",
        String(second.leaseId),
        "--write-key",
        "acme/repo#feature",
        "--purpose",
        "artifact",
      ]),
    ).toThrow("Another write-capable batch owns repository");
  });

  it.each(["FAKE_WATCH_COMMENT_RESOLVED", "FAKE_WATCH_COMMENT_GONE"])(
    "rejects Artifact writes for a non-actionable request (%s)",
    (key) => {
      const { state, args } = permissionLease();
      expect(() =>
        run(state, "reserve-write", [...args, "--purpose", "artifact"], undefined, { [key]: "1" }),
      ).toThrow("no longer actionable");
    },
  );

  it("keeps Artifact permission after code permission is revoked without upgrading the lease", () => {
    const { state, args } = permissionLease(true);
    const database = new DatabaseSync(state);
    database.prepare("UPDATE events SET lane = 'investigate'").run();
    database.close();
    expect(() => run(state, "reserve-write", args)).toThrow("permission was revoked");
    expect(run(state, "reserve-write", [...args, "--purpose", "artifact"])).toMatchObject({
      purpose: "artifact",
      status: "reserved",
    });
    expect(() => run(state, "reserve-write", args)).toThrow("permission was revoked");
  });

  it("does not suppress human permission changes to an Agent-created post", () => {
    const state = path.join(
      mkdtempSync(path.join(os.tmpdir(), "rvw-human-permission-")),
      "task.db",
    );
    const pr = "https://github.com/acme/repo/pull/1";
    run(state, "init");
    ingest(state, {
      type: "ready",
      databaseId: "abc123abc123abc123abc123abc123ab",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    const event = (sequence: number, postId: string, kind = "posted", allowChanges = false) =>
      ingest(state, {
        type: "comment-posted",
        cursor: `cursor-${sequence}`,
        event: {
          sequence,
          postId,
          commentRef: "rvw://comment/1",
          pullRequestUrl: pr,
          createdAt: new Date().toISOString(),
          deleted: false,
          allowChanges,
          kind,
        },
      });
    event(1, "human");
    const lease = run(state, "claim", ["--pull-request", pr]);
    event(2, "agent");
    event(3, "agent", "permission-changed", true);
    run(state, "ack", ["--lease", String(lease.leaseId)], {
      commentRef: "rvw://comment/1",
      postId: "agent",
    });
    run(state, "complete", ["--lease", String(lease.leaseId)], { postIds: ["agent"] });
    expect(run(state, "list")).toMatchObject({ pending: [{ lane: "change", eventCount: 1 }] });
    event(4, "agent", "permission-changed", false);
    expect(run(state, "list")).toMatchObject({ pending: [{ lane: "investigate", eventCount: 1 }] });
  });

  it("starts a new investigation while an older investigation is in retry backoff", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-read-retry-")), "task.db");
    const pr = "https://github.com/acme/repo/pull/1";
    run(state, "init");
    ingest(state, {
      type: "ready",
      databaseId: "abc123abc123abc123abc123abc123ab",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    const enqueue = (sequence: number) =>
      ingest(state, {
        type: "comment-posted",
        cursor: `cursor-${sequence}`,
        event: {
          sequence,
          postId: `post-${sequence}`,
          commentRef: `rvw://comment/${sequence}`,
          pullRequestUrl: pr,
          createdAt: new Date().toISOString(),
          deleted: false,
          allowChanges: false,
        },
      });
    enqueue(1);
    const first = run(state, "claim", ["--pull-request", pr]);
    run(state, "fail", ["--lease", String(first.leaseId)], { error: "temporary", retryable: true });
    enqueue(2);
    const second = run(state, "claim", ["--pull-request", pr]);
    expect(second.batchId).not.toBe(first.batchId);
    expect(second).toMatchObject({ events: [{ postId: "post-2" }] });
  });

  it("rejects removed task modes and prevents legacy policy from claiming new work", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-removed-mode-")), "task.db");
    expect(() => run(state, "init", ["--own-mode", "fix-and-push"])).toThrow(
      "Task modes were removed",
    );
    run(state, "init");
    ingest(state, {
      type: "ready",
      databaseId: "abc123abc123abc123abc123abc123ab",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    const db = new DatabaseSync(state);
    db.prepare("UPDATE meta SET value = 'fix-and-push' WHERE key = 'own_mode'").run();
    db.close();
    expect(run(state, "status")).toMatchObject({ ownPullRequests: "fix-and-push" });
    expect(() => run(state, "verify")).toThrow("Legacy task modes cannot claim new work");
    expect(run(state, "recover")).toMatchObject({ recovered: 0 });
  });

  it("serializes permitted work per PR while investigations and other PRs proceed", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-per-post-")), "task.db");
    const pr = "https://github.com/acme/repo/pull/1";
    const other = "https://github.com/acme/repo/pull/2";
    run(state, "init");
    ingest(state, {
      type: "ready",
      databaseId: "abc123abc123abc123abc123abc123ab",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    const post = (
      sequence: number,
      allowChanges: boolean,
      pullRequestUrl = pr,
      postId = `post-${sequence}`,
      kind = "posted",
    ) =>
      ingest(state, {
        type: "comment-posted",
        cursor: `cursor-${sequence}`,
        event: {
          sequence,
          postId,
          commentRef: `rvw://comment/${postId}`,
          pullRequestUrl,
          createdAt: "2026-11-01T00:00:00.000Z",
          deleted: false,
          allowChanges,
          kind,
        },
      });
    post(1, true);
    const editing = run(state, "claim", ["--pull-request", pr, "--lane", "change"]);
    expect(editing).toMatchObject({
      lane: "change",
      events: [{ postId: "post-1", allowChanges: true }],
    });
    post(2, true);
    post(3, false);
    post(4, true, other);
    expect(run(state, "list")).toMatchObject({
      changeInFlight: 1,
      pending: [
        { pullRequest: pr, lane: "investigate" },
        { pullRequest: other, lane: "change" },
      ],
    });
    expect(() => run(state, "claim", ["--pull-request", pr, "--lane", "change"])).toThrow(
      "already has a change worker",
    );
    const reading = run(state, "claim", ["--pull-request", pr, "--lane", "investigate"]);
    expect(() =>
      run(state, "reserve-write", [
        "--lease",
        String(reading.leaseId),
        "--write-key",
        "acme/repo#feature",
      ]),
    ).toThrow("no change permission");
    run(state, "claim", ["--pull-request", other, "--lane", "change"]);
    // Complete the first lease without fabricating an acknowledgement.
    run(state, "skip", ["--lease", String(editing.leaseId)], {
      commentRef: "rvw://comment/post-1",
      reason: "gone",
    });
    run(state, "complete", ["--lease", String(editing.leaseId)], { postIds: [] });
    expect(run(state, "list")).toMatchObject({ pending: [{ pullRequest: pr, lane: "change" }] });
    post(5, false, pr, "post-2", "permission-changed");
    expect(run(state, "list")).toMatchObject({ pending: [{ lane: "investigate", eventCount: 1 }] });
    post(6, true, pr, "post-2", "permission-changed");
    expect(run(state, "list")).toMatchObject({ pending: [{ lane: "change", eventCount: 1 }] });
  });

  it("fails closed instead of silently activating a legacy task state", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-watch-legacy-")), "task.db");
    run(state, "init");
    const database = new DatabaseSync(state);
    database.prepare("DELETE FROM meta WHERE key LIKE 'watch_ownership_%'").run();
    database.close();

    for (const command of ["activate", "verify"]) {
      const result = spawnSync(process.execPath, [script, command, "--state", state], {
        encoding: "utf8",
        env: authorityEnvironment(state),
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("Legacy watch state cannot be");
    }
  });

  it("durably skips operations independently and completes an all-skipped batch", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-watch-skip-")), "task.db");
    const pullRequest = "https://github.com/acme/repo/pull/10";
    run(state, "init");
    ingest(state, {
      type: "ready",
      databaseId: "00112233445566778899aabbccddeeff",
      cursor: "cursor-0",
      anchoredAtCurrent: false,
    });
    for (const [sequence, commentRef] of [
      "rvw://comment/resolved",
      "rvw://comment/gone",
    ].entries()) {
      ingest(state, {
        type: "comment-posted",
        cursor: `cursor-${sequence + 1}`,
        event: {
          sequence: sequence + 1,
          postId: `post-${sequence + 1}`,
          commentRef,
          pullRequestUrl: pullRequest,
          createdAt: "2026-08-20T00:00:00.000Z",
          deleted: false,
        },
      });
    }
    const claimed = run(state, "claim", ["--pull-request", pullRequest]);

    expect(
      run(state, "skip", ["--lease", String(claimed.leaseId)], {
        commentRef: "rvw://comment/resolved",
        reason: "resolved",
      }),
    ).toMatchObject({ status: "skipped", batchCompleted: false });
    expect(
      run(state, "skip", ["--lease", String(claimed.leaseId)], {
        commentRef: "rvw://comment/gone",
        reason: "gone",
      }),
    ).toMatchObject({ status: "skipped", batchCompleted: true });
    expect(
      run(state, "complete", ["--lease", String(claimed.leaseId)], { postIds: [] }),
    ).toMatchObject({ status: "completed" });
    expect(run(state, "list")).toMatchObject({ inFlight: 0, pending: [] });
    expect(run(state, "status")).toMatchObject({
      batches: { completed: 1, inFlight: 0, unbatchedEvents: 0 },
    });
  });

  it("finishes a batch interrupted after the last durable skip", () => {
    const { state, lease } = permissionLease();
    const args = ["--lease", String(lease.leaseId)];
    const post = { commentRef: "rvw://comment/1", postId: "ack-1" };
    run(state, "ack", args, post);
    run(state, "skip", args, { commentRef: post.commentRef, reason: "status-changed" });
    expect(() => run(state, "ack", args, post)).toThrow("already skipped");
    expect(run(state, "recover")).toMatchObject({ recovered: 1, pending: 0, quarantined: 0 });
    expect(run(state, "status")).toMatchObject({
      batches: { completed: 1, pending: 0, inFlight: 0 },
    });
  });

  it("waits for the pending set to become non-empty and emits monitor-ready JSON", async () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-watch-wait-")), "task.db");
    run(state, "init");
    ingest(state, {
      type: "ready",
      databaseId: "ffeeddccbbaa00998877665544332211",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    const waiter = spawn(
      process.execPath,
      [script, "wait", "--state", state, "--interval-ms", "10"],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const output = new Promise<string>((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      waiter.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      waiter.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      waiter.on("error", reject);
      waiter.on("close", (code) => {
        if (code === 0) resolve(stdout);
        else reject(new Error(stderr));
      });
    });
    ingest(state, {
      type: "comment-posted",
      cursor: "cursor-1",
      event: {
        sequence: 1,
        postId: "human-post-wait",
        commentRef: "rvw://comment/comment-wait",
        pullRequestUrl: "https://github.com/acme/repo/pull/8",
        createdAt: "2026-08-20T00:00:00.000Z",
        deleted: false,
      },
    });

    expect(JSON.parse(await output)).toMatchObject({
      ok: true,
      type: "pending",
      pullRequests: ["https://github.com/acme/repo/pull/8"],
      pending: [{ commentRefs: ["rvw://comment/comment-wait"] }],
    });
  });

  it("can reserve a repository writer after an automatically acknowledged claim", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-watch-reserve-")), "task.db");
    run(state, "init", []);
    ingest(state, {
      type: "ready",
      databaseId: "abcdefabcdefabcdefabcdefabcdefab",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    ingest(state, {
      type: "comment-posted",
      cursor: "cursor-1",
      event: {
        sequence: 1,
        postId: "human-post-reserve",
        commentRef: "rvw://comment/comment-reserve",
        pullRequestUrl: "https://github.com/acme/repo/pull/9",
        createdAt: "2026-08-20T00:00:00.000Z",
        deleted: false,
        allowChanges: true,
      },
    });
    bindAuthority(state);
    const claimed = run(state, "claim", [
      "--lane",
      "change",
      "--pull-request",
      "https://github.com/acme/repo/pull/9",
    ]);

    expect(
      run(state, "reserve-write", ["--lease", String(claimed.leaseId), "--write-key", "Acme/Repo"]),
    ).toMatchObject({ status: "reserved", writeKey: "acme/repo" });
    expect(run(state, "status")).toMatchObject({
      inFlightBatches: [
        {
          leaseId: claimed.leaseId,
          writeKey: "acme/repo",
          operations: [{ commentRef: "rvw://comment/comment-reserve" }],
        },
      ],
    });
    expect(
      run(state, "complete", ["--lease", String(claimed.leaseId)], { postIds: [] }),
    ).toMatchObject({ status: "completed" });
  });

  it("allows concurrent leases for the same PR under an investigate-only policy", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-watch-parallel-")), "task.db");
    const pullRequest = "https://github.com/acme/repo/pull/9";
    run(state, "init", []);
    ingest(state, {
      type: "ready",
      databaseId: "abc123abc123abc123abc123abc123ab",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    ingest(state, {
      type: "comment-posted",
      cursor: "cursor-1",
      event: {
        sequence: 1,
        postId: "human-post-parallel-1",
        commentRef: "rvw://comment/comment-parallel-1",
        pullRequestUrl: pullRequest,
        createdAt: "2026-08-20T00:00:00.000Z",
        deleted: false,
      },
    });
    const first = run(state, "claim", ["--pull-request", pullRequest]);

    ingest(state, {
      type: "comment-posted",
      cursor: "cursor-2",
      event: {
        sequence: 2,
        postId: "human-post-parallel-2",
        commentRef: "rvw://comment/comment-parallel-2",
        pullRequestUrl: pullRequest,
        createdAt: "2026-08-20T00:00:01.000Z",
        deleted: false,
      },
    });
    expect(run(state, "list")).toMatchObject({
      inFlight: 1,
      pending: [{ pullRequest, commentRefs: ["rvw://comment/comment-parallel-2"] }],
    });

    const second = run(state, "claim", ["--pull-request", pullRequest]);
    expect(second).toMatchObject({ pullRequest, attempts: 1, writeKey: null });
    expect(second.batchId).not.toBe(first.batchId);
    expect(run(state, "status")).toMatchObject({ batches: { inFlight: 2 } });

    const writeCapableClaim = spawnSync(
      process.execPath,
      [
        script,
        "claim",
        "--state",
        state,
        "--pull-request",
        pullRequest,
        "--write-key",
        "acme/repo",
      ],
      { encoding: "utf8", env: authorityEnvironment(state) },
    );
    expect(writeCapableClaim.status).toBe(1);
    expect(writeCapableClaim.stderr).toContain("No pending events for Pull Request");

    const writeReservation = spawnSync(
      process.execPath,
      [
        script,
        "reserve-write",
        "--state",
        state,
        "--lease",
        String(first.leaseId),
        "--write-key",
        "acme/repo",
      ],
      { encoding: "utf8", env: authorityEnvironment(state) },
    );
    expect(writeReservation.status).toBe(1);
    expect(writeReservation.stderr).toContain("This lease has no change permission");
  });

  it("records a new durable status post for a later batch in the same thread", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-watch-state-")), "task.db");
    run(state, "init", ["--expected-login", "reviewer"]);
    ingest(state, {
      type: "ready",
      databaseId: "0123456789abcdef0123456789abcdef",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    ingest(state, {
      type: "comment-posted",
      cursor: "cursor-1",
      event: {
        sequence: 1,
        postId: "human-post",
        commentId: "comment-1",
        commentRef: "rvw://comment/comment-1",
        pullRequestId: "pr-1",
        pullRequestUrl: "https://github.com/acme/repo/pull/1",
        createdAt: "2026-08-20T00:00:00.000Z",
        deleted: false,
        allowChanges: true,
      },
    });

    expect(run(state, "list")).toMatchObject({
      pending: [
        {
          pullRequest: "https://github.com/acme/repo/pull/1",
          commentRefs: ["rvw://comment/comment-1"],
        },
      ],
    });
    const claimed = run(state, "claim", [
      "--lane",
      "change",
      "--pull-request",
      "https://github.com/acme/repo/pull/1",
      "--write-key",
      "acme/repo",
    ]);
    expect(claimed).toMatchObject({
      attempts: 1,
      operations: [{ commentRef: "rvw://comment/comment-1", statusPostId: null }],
    });
    const acknowledgementKey = (claimed.operations as Array<{ idempotencyKey: string }>)[0]!
      .idempotencyKey;

    ingest(state, {
      type: "comment-posted",
      cursor: "cursor-2",
      event: {
        sequence: 2,
        postId: "agent-post",
        commentId: "comment-1",
        commentRef: "rvw://comment/comment-1",
        pullRequestId: "pr-1",
        pullRequestUrl: "https://github.com/acme/repo/pull/1",
        createdAt: "2026-08-20T00:00:01.000Z",
        deleted: false,
        allowChanges: true,
      },
    });
    expect(
      run(state, "ack", ["--lease", String(claimed.leaseId)], {
        commentRef: "rvw://comment/comment-1",
        postId: "agent-post",
      }),
    ).toMatchObject({ status: "recorded", statusPostId: "agent-post" });
    run(state, "complete", ["--lease", String(claimed.leaseId)], {
      postIds: [],
    });

    expect(run(state, "list")).toMatchObject({ pending: [] });
    expect(run(state, "status")).toMatchObject({
      cursor: "cursor-2",
      batches: { inFlight: 0, unbatchedEvents: 0 },
    });

    ingest(state, {
      type: "comment-posted",
      cursor: "cursor-3",
      event: {
        sequence: 3,
        postId: "human-follow-up",
        commentRef: "rvw://comment/comment-1",
        pullRequestUrl: "https://github.com/acme/repo/pull/1",
        createdAt: "2026-08-20T00:00:02.000Z",
        deleted: false,
        allowChanges: true,
      },
    });
    const interruptedFollowUp = run(state, "claim", [
      "--lane",
      "change",
      "--pull-request",
      "https://github.com/acme/repo/pull/1",
    ]);
    const legacyState = new DatabaseSync(state);
    legacyState.exec(`
      DELETE FROM operations;
      ALTER TABLE operations DROP COLUMN post_id;
      CREATE TABLE comment_statuses (
        comment_ref TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        post_id TEXT UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    legacyState
      .prepare(
        `INSERT INTO comment_statuses(
          comment_ref, idempotency_key, post_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        "rvw://comment/comment-1",
        acknowledgementKey,
        "agent-post",
        "2026-08-20T00:00:01.000Z",
        "2026-08-20T00:00:01.000Z",
      );
    legacyState.prepare("DELETE FROM meta WHERE key = 'batch_scoped_status_posts'").run();
    legacyState.close();
    expect(run(state, "recover")).toMatchObject({ recovered: 1, pending: 1 });
    const followUp = run(state, "claim", [
      "--lane",
      "change",
      "--pull-request",
      "https://github.com/acme/repo/pull/1",
    ]);
    expect(followUp).toMatchObject({
      batchId: interruptedFollowUp.batchId,
      attempts: 2,
    });
    expect(followUp).toMatchObject({
      operations: [
        {
          commentRef: "rvw://comment/comment-1",
          statusPostId: null,
        },
      ],
    });
    const followUpKey = (followUp.operations as Array<{ idempotencyKey: string }>)[0]!
      .idempotencyKey;
    expect(followUpKey).not.toBe(acknowledgementKey);
    run(state, "ack", ["--lease", String(followUp.leaseId)], {
      commentRef: "rvw://comment/comment-1",
      postId: "agent-follow-up",
    });

    ingest(state, {
      type: "comment-posted",
      cursor: "cursor-4",
      event: {
        sequence: 4,
        postId: "agent-follow-up",
        commentRef: "rvw://comment/comment-1",
        pullRequestUrl: "https://github.com/acme/repo/pull/1",
        createdAt: "2026-08-20T00:00:03.000Z",
        deleted: true,
      },
    });
    expect(run(state, "recover")).toMatchObject({ recovered: 1, pending: 1 });
    const afterDeletion = run(state, "claim", [
      "--lane",
      "change",
      "--pull-request",
      "https://github.com/acme/repo/pull/1",
    ]);
    expect(afterDeletion.operations).toMatchObject([
      { statusPostId: "agent-follow-up", idempotencyKey: followUpKey },
    ]);
  });

  it("recovers a lease with the same idempotency key and serializes repository writers", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-watch-state-")), "task.db");
    run(state, "init", []);
    ingest(state, {
      type: "ready",
      databaseId: "fedcba9876543210fedcba9876543210",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    for (const [sequence, pull] of [
      [1, 1],
      [2, 2],
    ] as const) {
      ingest(state, {
        type: "comment-posted",
        cursor: `cursor-${sequence}`,
        event: {
          sequence,
          postId: `post-${sequence}`,
          commentId: `comment-${sequence}`,
          commentRef: `rvw://comment/comment-${sequence}`,
          pullRequestId: `pr-${pull}`,
          pullRequestUrl: `https://github.com/acme/repo/pull/${pull}`,
          createdAt: "2026-08-20T00:00:00.000Z",
          deleted: false,
          allowChanges: true,
        },
      });
    }
    const first = run(state, "claim", [
      "--lane",
      "change",
      "--pull-request",
      "https://github.com/acme/repo/pull/1",
      "--write-key",
      "acme/repo",
    ]);
    const blocked = spawnSync(
      process.execPath,
      [
        script,
        "claim",
        "--state",
        state,
        "--lane",
        "change",
        "--pull-request",
        "https://github.com/acme/repo/pull/2",
        "--write-key",
        "acme/repo",
      ],
      { encoding: "utf8", env: authorityEnvironment(state) },
    );
    expect(blocked.status).toBe(1);

    const firstKey = (first.operations as Array<{ idempotencyKey: string }>)[0]!.idempotencyKey;
    run(state, "ack", ["--lease", String(first.leaseId)], {
      commentRef: "rvw://comment/comment-1",
      postId: "agent-status-1",
    });
    expect(run(state, "recover")).toMatchObject({ recovered: 1, pending: 1 });
    const retried = run(state, "claim", [
      "--lane",
      "change",
      "--pull-request",
      "https://github.com/acme/repo/pull/1",
      "--write-key",
      "acme/repo",
    ]);
    expect((retried.operations as Array<{ idempotencyKey: string }>)[0]!.idempotencyKey).toBe(
      firstKey,
    );
    expect(retried).toMatchObject({
      operations: [{ commentRef: "rvw://comment/comment-1", statusPostId: "agent-status-1" }],
    });
  });

  it("migrates the status post of an unfinished thread-scoped legacy batch", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-watch-state-")), "task.db");
    const pullRequest = "https://github.com/acme/repo/pull/4";
    const commentRef = "rvw://comment/comment-4";
    run(state, "init");
    ingest(state, {
      type: "ready",
      databaseId: "11223344556677889900aabbccddeeff",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    ingest(state, {
      type: "comment-posted",
      cursor: "cursor-1",
      event: {
        sequence: 1,
        postId: "human-post-4",
        commentRef,
        pullRequestUrl: pullRequest,
        createdAt: "2026-08-20T00:00:00.000Z",
        deleted: false,
      },
    });
    const first = run(state, "claim", ["--pull-request", pullRequest]);
    const legacyKey = "legacy-task:batch:1";
    const database = new DatabaseSync(state);
    database.exec(`
      CREATE TABLE comment_statuses (
        comment_ref TEXT PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        post_id TEXT UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const batchCreatedAt = String(
      database.prepare("SELECT created_at FROM batches WHERE id = ?").get(String(first.batchId))!
        .created_at,
    );
    database.prepare("DELETE FROM operations WHERE batch_id = ?").run(String(first.batchId));
    database.exec("ALTER TABLE operations DROP COLUMN post_id;");
    database
      .prepare(
        `INSERT INTO comment_statuses(
          comment_ref, idempotency_key, post_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(commentRef, legacyKey, "legacy-status-post", batchCreatedAt, batchCreatedAt);
    database.prepare("DELETE FROM meta WHERE key = 'batch_scoped_status_posts'").run();
    database.close();

    run(state, "recover");
    const migrated = run(state, "claim", ["--pull-request", pullRequest]);
    expect(migrated).toMatchObject({
      operations: [{ commentRef, idempotencyKey: legacyKey, statusPostId: "legacy-status-post" }],
    });
  });

  it("surfaces status posts for an interrupted third attempt that becomes quarantined", () => {
    const state = path.join(mkdtempSync(path.join(os.tmpdir(), "rvw-watch-state-")), "task.db");
    const pullRequest = "https://github.com/acme/repo/pull/3";
    const commentRef = "rvw://comment/comment-3";
    run(state, "init");
    ingest(state, {
      type: "ready",
      databaseId: "00112233445566778899aabbccddeeff",
      cursor: "cursor-0",
      anchoredAtCurrent: true,
    });
    ingest(state, {
      type: "comment-posted",
      cursor: "cursor-1",
      event: {
        sequence: 1,
        postId: "human-post-3",
        commentRef,
        pullRequestUrl: pullRequest,
        createdAt: "2026-08-20T00:00:00.000Z",
        deleted: false,
      },
    });

    const first = run(state, "claim", ["--pull-request", pullRequest]);
    run(state, "ack", ["--lease", String(first.leaseId)], {
      commentRef,
      postId: "agent-status-3",
    });
    expect(run(state, "recover")).toMatchObject({ pending: 1, quarantined: 0 });
    run(state, "claim", ["--pull-request", pullRequest]);
    expect(run(state, "recover")).toMatchObject({ pending: 1, quarantined: 0 });
    run(state, "claim", ["--pull-request", pullRequest]);

    expect(run(state, "recover")).toMatchObject({
      pending: 0,
      quarantined: 1,
      quarantinedBatches: [
        {
          pullRequest,
          operations: [{ commentRef, statusPostId: "agent-status-3" }],
        },
      ],
    });
    expect(run(state, "status")).toMatchObject({
      batches: { quarantined: 1 },
      quarantinedBatches: [
        {
          pullRequest,
          operations: [{ commentRef, statusPostId: "agent-status-3" }],
        },
      ],
    });
  });
});
