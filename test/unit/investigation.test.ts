import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const script = path.resolve("skills/rvw-watch-comments/scripts/investigation.mjs");
interface Handoff {
  key: string;
  requestPath: string;
  resultPath: string;
  continuation?: { previousLeaseId: string; question?: string };
}
const { createInvestigation, investigationKey, readOutcome, discardInvestigation } = (await import(
  script
)) as {
  createInvestigation: (statePath: string, batch: unknown) => Handoff;
  investigationKey: (pullRequest: string, ref: string, thread: unknown) => string;
  readOutcome: (handoff: Handoff) => unknown;
  discardInvestigation: (handoff: Handoff) => void;
};

const { investigationQueue } = (await import(
  path.join(path.dirname(script), "investigation-queue.mjs")
)) as {
  investigationQueue: (
    state: string,
    capacity: number,
    write: (event: unknown) => void,
    finish: (
      leaseId: string,
      input: { statusPostId: string; body: string },
    ) => { updatedAt: string },
  ) => {
    offer(batch: unknown): { investigation?: Handoff };
    stopIntake(): void;
    drain(activeLeases: string[]): Promise<void>;
    close(): void;
  };
};

const head = "a".repeat(40);
const commentRef = "rvw://comment/042afccb-dce6-4946-ac85-b024218c4425";
const pullRequest = "https://github.com/acme/repo/pull/1";
const thread = {
  latestHeadOid: head,
  investigationContext: "c".repeat(64),
  exactSource: { sourceOid: head, excerpt: "private code" },
  comment: {
    target: { kind: "document", documentKind: "repository-file", path: "code.ts", sourceOid: head },
    posts: [{ body: "Question" }],
  },
};
const batch = {
  type: "acknowledged",
  lane: "investigate",
  leaseId: "lease",
  pullRequest,
  operations: [{ commentRef, thread }],
};
const outcome = {
  commentRef,
  body: "📝 調査結果\n\n回答",
  relatedCommitOid: null,
  references: [],
  pushStatus: "not-needed",
  pushedHeadOid: null,
  synchronizedHeadOid: null,
};
const expected = { leaseId: "lease", pullRequest, outcomes: [outcome] };

function submit(requestPath: string, input: string, ...args: string[]) {
  return spawnSync(process.execPath, [script, requestPath, ...args], {
    input,
    encoding: "utf8",
    timeout: 5000,
  });
}

function overlappingInvestigations(state: string) {
  const file = path.join(path.dirname(state), "thread.json");
  vi.stubEnv("RVW_BIN", process.execPath);
  vi.stubEnv(
    "RVW_BIN_ARGS_JSON",
    JSON.stringify([
      "-e",
      "process.stdout.write(require('node:fs').readFileSync(process.argv[1]))",
      file,
    ]),
  );
  const posts: { id: string; body: string; updatedAt: string; lastModifiedBy: string }[] = [];
  const current = {
    ...thread,
    pullRequest: { url: pullRequest },
    comment: { ...thread.comment, ref: commentRef, resolved: false, posts },
  };
  const save = () => writeFileSync(file, JSON.stringify(current));
  const messages: unknown[] = [];
  const finish = vi.fn(
    (leaseId: string, { statusPostId, body }: { statusPostId: string; body: string }) => {
      const ack = posts.find((p) => p.id === statusPostId)!;
      ack.body = body;
      ack.updatedAt = "completed-" + leaseId;
      save();
      return { updatedAt: ack.updatedAt };
    },
  );
  const queue = investigationQueue(state, 3, (message) => messages.push(message), finish);
  function ask(leaseId: string) {
    const question = {
      id: "q-" + leaseId,
      body: leaseId,
      updatedAt: "asked",
      allowChanges: false,
      lastModifiedBy: "human",
    };
    posts.push(question);
    const ack = {
      id: "ack-" + leaseId,
      body: "🔎 確認中です…",
      updatedAt: "acknowledged",
      lastModifiedBy: "agent",
    };
    const offered = queue.offer({
      ...batch,
      leaseId,
      events: [{ postId: question.id, commentRef, allowChanges: false }],
      operations: [
        { commentRef, statusPostId: ack.id, statusUpdatedAt: ack.updatedAt, thread: current },
      ],
    }).investigation!;
    posts.push(ack);
    save();
    return {
      question,
      ack,
      continuation: offered.continuation,
      publish: () => writeFileSync(offered.resultPath, JSON.stringify({ ...expected, leaseId })),
    };
  }
  return { queue, messages, finish, ask, posts, save };
}

describe("single-thread investigation", () => {
  let root: string;
  let state: string;
  let handoff: Handoff;

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "rvw-handoff-"));
    state = path.join(root, "task.db");
    handoff = createInvestigation(state, batch);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it("keeps a private snapshot and uses the same key only for follow-ups at the same source", () => {
    expect(readOutcome(handoff)).toBeNull();
    expect(existsSync(state)).toBe(false);
    expect(JSON.parse(readFileSync(handoff.requestPath, "utf8"))).toEqual(batch);
    if (process.platform !== "win32") {
      expect(statSync(path.dirname(handoff.requestPath)).mode & 0o777).toBe(0o700);
      expect(statSync(handoff.requestPath).mode & 0o777).toBe(0o600);
    }
    const next = (changes: Partial<typeof thread>) =>
      createInvestigation(state, {
        ...batch,
        leaseId: "another-lease",
        operations: [{ commentRef, thread: { ...thread, ...changes } }],
      });
    const followUp = next({ comment: { ...thread.comment, posts: [{ body: "More" }] } });
    expect(followUp.key).toEqual(handoff.key);
    expect(followUp.requestPath).not.toBe(handoff.requestPath);
    const other = "b".repeat(40);
    expect(investigationKey(pullRequest, commentRef, thread)).toBe(handoff.key);
    expect(investigationKey(pullRequest, commentRef + "-other", thread)).not.toBe(handoff.key);
    const walkthroughKey = (sourceOid: string) =>
      investigationKey(pullRequest, commentRef, {
        ...thread,
        comment: { target: { kind: "walkthrough", walkthroughId: "guide" } },
        walkthrough: { sourceOid },
      });
    expect(walkthroughKey(other)).not.toBe(walkthroughKey(head));
    const updated = investigationKey(pullRequest, commentRef, {
      ...thread,
      comment: { target: { kind: "walkthrough", walkthroughId: "guide" } },
      walkthrough: { sourceOid: head, updatedAt: "2026-12-19T00:00:00.000Z" },
    });
    expect(updated).not.toBe(walkthroughKey(head));
    expect(next({ latestHeadOid: other }).key).not.toBe(handoff.key);
    expect(next({ investigationContext: "d".repeat(64) }).key).not.toBe(handoff.key);
    expect(next({ exactSource: { ...thread.exactSource, sourceOid: other } }).key).not.toBe(
      handoff.key,
    );
    expect(
      next({ comment: { ...thread.comment, target: { ...thread.comment.target, path: "x" } } }).key,
    ).not.toBe(handoff.key);
    expect(() => createInvestigation(state, { ...batch, lane: "change" })).toThrow();
    expect(() =>
      createInvestigation(state, {
        ...batch,
        operations: batch.operations.concat(batch.operations),
      }),
    ).toThrow();
  });

  it("keeps changes and multi-thread leases manual and refuses misdirected results", async () => {
    const messages: unknown[] = [];
    const queue = investigationQueue(
      state,
      1,
      (message) => messages.push(message),
      () => {
        throw new Error("No edit expected");
      },
    );
    const request = {
      ...batch,
      events: [{ postId: "question", commentRef, allowChanges: false }],
      operations: [
        {
          commentRef,
          statusPostId: "ack",
          statusUpdatedAt: "now",
          thread: {
            ...thread,
            comment: {
              ...thread.comment,
              posts: [{ id: "question", body: "Why?", updatedAt: "then", allowChanges: false }],
            },
          },
        },
      ],
    };
    expect(queue.offer({ ...request, lane: "change" }).investigation).toBeUndefined();
    for (const investigationContext of [undefined, "a".repeat(63), "A".repeat(64)]) {
      const operation = request.operations[0]!;
      const invalid = { ...operation, thread: { ...operation.thread, investigationContext } };
      expect(queue.offer({ ...request, operations: [invalid] }).investigation).toBeUndefined();
    }
    expect(
      queue.offer({ ...request, operations: [...request.operations, ...request.operations] })
        .investigation,
    ).toBeUndefined();
    for (const result of [
      { ...expected, leaseId: "unrelated" },
      { ...expected, pullRequest: pullRequest + "0" },
      { ...expected, outcomes: [{ ...outcome, commentRef: commentRef + "x" }] },
    ]) {
      const offered = queue.offer(request).investigation!;
      writeFileSync(offered.resultPath, JSON.stringify(result));
      await queue.drain([request.leaseId]);
      expect(messages.pop()).toMatchObject({
        type: "investigation-needs-review",
        reason: "invalid-result",
      });
      expect(existsSync(offered.requestPath)).toBe(false);
    }
    const released = queue.offer(request).investigation!;
    await queue.drain([]);
    expect(existsSync(released.requestPath)).toBe(false);
    const interrupted = queue.offer(request).investigation!;
    queue.close();
    expect(existsSync(interrupted.requestPath)).toBe(false);
    expect(messages).toEqual([]);
  });

  it("accepts exact earlier answers across drains and within one drain, guarding the fresh history", async () => {
    const { ask, queue, finish, messages } = overlappingInvestigations(state);
    const first = ask("1");
    const second = ask("2");
    const third = ask("3");
    first.publish();
    await queue.drain(["1", "2", "3"]);
    second.publish();
    third.publish();
    await queue.drain(["2", "3"]);
    expect(messages).toMatchObject(
      ["1", "2", "3"].map((leaseId) => ({ type: "investigation-completed", leaseId })),
    );
    const revisions = [first.question, first.ack, second.question, second.ack, third.question].map(
      (p) => [p.id, p.updatedAt],
    );
    const hash = createHash("sha256").update(JSON.stringify(revisions)).digest("hex");
    expect(finish.mock.calls.at(-1)?.[1]).toMatchObject({
      statusPostId: third.ack.id,
      expectedInvestigation: {
        contextHash: thread.investigationContext,
        history: { count: 5, hash },
      },
    });
    expect(ask("4").continuation).toBeUndefined();
    queue.close();
  });

  it("drains only active results submitted before the first stop signal", async () => {
    const { ask, queue, messages, finish } = overlappingInvestigations(state);
    const first = ask("1");
    const second = ask("2");
    const released = ask("3");
    first.publish();
    released.publish();
    queue.stopIntake();
    second.publish();
    queue.stopIntake();
    await queue.drain(["1", "2"]);
    queue.close();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(messages).toMatchObject([{ type: "investigation-completed", leaseId: "1" }]);
  });

  it("delivers a later answer while an earlier investigation is still running", async () => {
    const { ask, queue, messages } = overlappingInvestigations(state);
    const first = ask("1");
    const second = ask("2");
    second.publish();
    await queue.drain(["1", "2"]);
    expect(messages).toMatchObject([{ type: "investigation-completed", leaseId: "2" }]);
    first.publish();
    await queue.drain(["1"]);
    expect(messages.at(-1)).toMatchObject({ type: "investigation-completed", leaseId: "1" });
  });

  it("does not absorb an intervening edit to the follow-up when the first answer is saved", async () => {
    const { ask, queue, messages, save } = overlappingInvestigations(state);
    const first = ask("1");
    const second = ask("2");
    second.question.updatedAt = "edited";
    save();
    first.publish();
    second.publish();
    await queue.drain(["1", "2"]);
    expect(messages).toMatchObject([
      { type: "investigation-completed", leaseId: "1" },
      { type: "investigation-needs-review", leaseId: "2", reason: "context-changed" },
    ]);
  });

  it.each(["human edit", "agent edit", "deletion", "withdrawn lease", "changed question"])(
    "rejects a changed earlier post after %s",
    async (change) => {
      const { ask, queue, messages, finish, posts, save } = overlappingInvestigations(state);
      const first = ask("1");
      const second = ask("2");
      if (change !== "withdrawn lease") {
        first.publish();
        await queue.drain(["1", "2"]);
      }
      if (change === "deletion") posts.splice(posts.indexOf(first.ack), 1);
      else if (change === "changed question") first.question.updatedAt = "edited";
      else {
        first.ack.body = outcome.body;
        first.ack.lastModifiedBy = change === "human edit" ? "human" : "agent";
        first.ack.updatedAt = change === "withdrawn lease" ? "completed-1" : "edited";
      }
      save();
      second.publish();
      await queue.drain(["2"]);
      expect(messages.at(-1)).toMatchObject({
        type: "investigation-needs-review",
        reason: "context-changed",
        leaseId: "2",
      });
      expect(finish).toHaveBeenCalledTimes(change === "withdrawn lease" ? 0 : 1);
    },
  );

  it("publishes one complete answer and keeps unrelated files on cleanup", () => {
    const { requestPath, resultPath } = handoff;
    const first = submit(requestPath, "回答\n");
    expect(first.status, first.stderr).toBe(0);
    expect(first.stdout).toBe('{"ok":true}\n');
    expect(submit(requestPath, "", "--text", "overwrite").status).toBe(1);
    expect(readOutcome(handoff)).toEqual(expected);
    if (process.platform !== "win32") expect(statSync(resultPath).mode & 0o777).toBe(0o600);
    const unrelated = path.join(path.dirname(requestPath), "unrelated");
    writeFileSync(unrelated, "keep");
    discardInvestigation(handoff);
    expect(existsSync(requestPath)).toBe(false);
    expect(existsSync(resultPath)).toBe(false);
    expect(readFileSync(unrelated, "utf8")).toBe("keep");
  });

  it("supports a one-line answer and idempotent cleanup", () => {
    expect(submit(handoff.requestPath, "", "--text", "回答").status).toBe(0);
    expect(readOutcome(handoff)).toEqual(expected);
    discardInvestigation(handoff);
    discardInvestigation(handoff);
    expect(existsSync(path.dirname(handoff.requestPath))).toBe(false);
  });

  it("supports typed references without accepting arbitrary outcome metadata", () => {
    const ref = { id: "fn", label: "fn", path: "code.ts", startLine: 3, endLine: 5 };
    const answer = { body: "[code](rvw-ref:fn)", relatedCommitOid: head, references: [ref] };
    for (const invalid of [
      { ...answer, pushStatus: "pushed" },
      { ...answer, relatedCommitOid: null },
      { ...answer, references: [{ ...ref, endLine: 2 }] },
      { ...answer, references: [ref, ref] },
    ]) {
      expect(submit(handoff.requestPath, JSON.stringify(invalid), "--json").status).toBe(1);
      expect(readOutcome(handoff)).toBeNull();
    }
    expect(submit(handoff.requestPath, JSON.stringify(answer), "--json").status).toBe(0);
    expect(readOutcome(handoff)).toEqual({
      ...expected,
      outcomes: [
        {
          ...outcome,
          ...answer,
          body: "📝 調査結果\n\n" + answer.body,
          references: [{ ...ref, description: null }],
        },
      ],
    });
  });

  it("rejects malformed worker results including invalid UTF-8 and oversized files", () => {
    for (const result of [
      null,
      { ...expected, other: true },
      { ...expected, outcomes: [outcome, outcome] },
      ...[
        { pushStatus: "pushed" },
        { pushedHeadOid: head },
        { synchronizedHeadOid: head },
        { body: "回答" },
        { body: "📝 調査結果\n\n " },
        { body: "📝 調査結果\n\n" + "あ".repeat(22_000) },
        { references: null },
        { extra: 1 },
      ].map((changes) => ({ ...expected, outcomes: [{ ...outcome, ...changes }] })),
    ]) {
      writeFileSync(handoff.resultPath, JSON.stringify(result));
      expect(() => readOutcome(handoff)).toThrow();
    }
    const valid = Buffer.from(JSON.stringify(expected));
    valid[valid.indexOf("回答")] = 0xff;
    writeFileSync(handoff.resultPath, valid);
    expect(() => readOutcome(handoff)).toThrow();
    truncateSync(handoff.resultPath, 64 * 1024 * 1024);
    expect(() => readOutcome(handoff)).toThrow();
  });

  it.skipIf(process.platform === "win32")(
    "rejects links and named pipes without following them",
    () => {
      const target = path.join(root, "outside.json");
      writeFileSync(target, JSON.stringify(expected));
      symlinkSync(target, handoff.resultPath);
      expect(() => readOutcome(handoff)).toThrow();
      discardInvestigation(handoff);
      expect(readFileSync(target, "utf8")).toBe(JSON.stringify(expected));
      const next = createInvestigation(state, batch);
      execFileSync("mkfifo", [next.resultPath]);
      expect(() => readOutcome(next)).toThrow();
      rmSync(next.requestPath);
      writeFileSync(target, JSON.stringify(batch));
      symlinkSync(target, next.requestPath);
      const failure = submit(next.requestPath, "secret");
      expect(failure.status).toBe(1);
      expect(failure.stderr).not.toContain("secret");
    },
  );
});
