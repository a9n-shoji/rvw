import { getEventListeners } from "node:events";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type { Command } from "commander";
import openBrowser from "open";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRuntime, type Runtime } from "../../src/application/runtime.js";
import type { RvwService } from "../../src/application/rvw-service.js";
import {
  createProgram,
  runCli,
  viewerLaunchOptions,
  waitForCommentWatchInterval,
} from "../../src/cli/main.js";
import { structurePublishInputSchema, walkthroughListOutputSchema } from "../../src/cli/schemas.js";
import type {
  CommentPost,
  GitHubPullRequest,
  PullRequest,
  ReviewComment,
} from "../../src/domain/models.js";
import { RvwDatabase } from "../../src/infrastructure/db/database.js";
import { startRuntimeAgentSocket } from "../../src/server/agent-socket.js";
import * as viewerServer from "../../src/server/start-server.js";

vi.mock("open", () => ({ default: vi.fn().mockResolvedValue(undefined) }));

const pullRequest: PullRequest = {
  id: "pull-request-1",
  host: "github.com",
  owner: "acme",
  repository: "review-repo",
  number: 7,
  url: "https://github.com/acme/review-repo/pull/7",
  latestAuthorLogin: "review-author",
  latestHeadRepositoryOwner: "review-author",
  latestHeadRepositoryName: "review-repo",
  localRepositoryPath: "/review-repo",
  gitCommonDir: "/review-repo/.git",
  latestTitle: "Improve review context",
  latestBody: "Give Agents the complete context.",
  latestBaseRefName: "main",
  latestHeadRefName: "feature",
  latestBaseOid: "a".repeat(40),
  latestComparisonBaseOid: "b".repeat(40),
  latestHeadOid: "c".repeat(40),
  githubCreatedAt: "2026-08-09T00:00:00.000Z",
  githubUpdatedAt: "2026-08-10T00:00:00.000Z",
  githubState: "OPEN",
  githubIsDraft: false,
  archivedAt: null,
  githubApprovalCount: 2,
  fetchedAt: "2026-08-10T00:01:00.000Z",
  createdAt: "2026-08-10T00:01:00.000Z",
  updatedAt: "2026-08-10T00:01:00.000Z",
};

const commentRef = "rvw://comment/10000000-0000-4000-8000-000000000001";
const rootPost: CommentPost = {
  id: "post-1",
  commentId: "comment-1",
  body: "Please preserve this line.",
  relatedCommitOid: null,
  references: [],
  authorLabel: "Reviewer",
  lastModifiedBy: null,
  isRoot: true,
  allowChanges: false,
  createdAt: "2026-08-10T00:02:00.000Z",
  updatedAt: "2026-08-10T00:02:00.000Z",
};
const reviewCommentWithoutPosts: Omit<ReviewComment, "posts"> = {
  id: "comment-1",
  ref: commentRef,
  pullRequestId: pullRequest.id,
  createdHeadOid: "d".repeat(40),
  resolvedAt: null,
  createdAt: "2026-08-10T00:02:00.000Z",
  updatedAt: "2026-08-10T00:03:00.000Z",
  target: {
    kind: "document",
    documentKind: "repository-file",
    sourceOid: "d".repeat(40),
    path: "src/example.ts",
    startLine: 12,
    endLine: 12,
  },
};

const formattedPullRequest = {
  url: pullRequest.url,
  owner: pullRequest.owner,
  repository: pullRequest.repository,
  number: pullRequest.number,
  authorLogin: pullRequest.latestAuthorLogin,
  headRepository: {
    owner: "review-author",
    name: "review-repo",
    url: "https://github.com/review-author/review-repo",
  },
  title: pullRequest.latestTitle,
  baseRefName: pullRequest.latestBaseRefName,
  baseOid: pullRequest.latestBaseOid,
  comparisonBaseOid: pullRequest.latestComparisonBaseOid,
  headRefName: pullRequest.latestHeadRefName,
  headOid: pullRequest.latestHeadOid,
  githubUpdatedAt: pullRequest.githubUpdatedAt,
  fetchedAt: pullRequest.fetchedAt,
  localRepositoryPath: pullRequest.localRepositoryPath,
};
const formattedPullRequestWithBody = {
  ...formattedPullRequest,
  body: pullRequest.latestBody,
};

const commentReviewContext = {
  pullRequest,
  comment: {
    ...reviewCommentWithoutPosts,
    posts: [rootPost],
  },
  latestPlacement: {
    outdated: false,
    range: { startLine: 12, endLine: 12 },
    path: "src/example.ts",
  },
  exactSource: {
    sourceOid: "d".repeat(40),
    path: "src/example.ts",
    availability: "available",
    excerpt: {
      startLine: 1,
      endLine: 20,
      text: "export function example() {}",
      truncatedBefore: false,
      truncatedAfter: true,
      truncatedByBytes: false,
    },
  },
  walkthrough: null,
  githubState: {
    liveCheckedAt: null,
    staleAgainstGitHub: null,
    live: null,
  },
};

function captureStdout(): () => unknown {
  let stdout = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  return () => JSON.parse(stdout) as unknown;
}

function captureJsonSequence(): () => unknown[] {
  let stdout = "";
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  return () =>
    stdout
      .split("\u001e")
      .filter((value) => value.trim().length > 0)
      .map((value) => JSON.parse(value) as unknown);
}

function provideStdin(value: unknown): void {
  vi.spyOn(process, "stdin", "get").mockReturnValue(
    Readable.from([JSON.stringify(value)]) as unknown as typeof process.stdin,
  );
}

function mockRuntime(service: Record<string, unknown>): {
  runtime: Runtime;
  close: ReturnType<typeof vi.fn>;
} {
  const close = vi.fn();
  return {
    runtime: { service, close } as unknown as Runtime,
    close,
  };
}

describe("CLI protocol discovery", () => {
  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it("advertises the current artifact lifecycle capabilities", async () => {
    const readStdout = captureStdout();
    const program = createProgram(() => {
      throw new Error("protocol discovery must not initialize the runtime");
    });

    await program.parseAsync(["node", "rvw", "protocol", "--json"]);

    expect(readStdout()).toEqual({
      protocolVersion: 8,
      appVersion: "0.17.0",
      capabilities: [
        "agent.transport",
        "comment.create",
        "comment.list",
        "comment.watch",
        "comment.watchOwnership",
        "comment.changePermission",
        "comment.read",
        "comment.reply",
        "comment.edit",
        "comment.codeReferences",
        "comment.githubArtifact",
        "comment.resolve",
        "comment.reopen",
        "pullRequest.sync",
        "pullRequest.list",
        "pullRequest.archive",
        "structure.list",
        "structure.read",
        "structure.preview",
        "structure.presentation",
        "structure.publish",
        "structure.update",
        "structure.delete",
        "walkthrough.list",
        "walkthrough.read",
        "walkthrough.publish",
        "walkthrough.update",
        "walkthrough.delete",
        "walkthrough.htmlPreview",
        "walkthrough.staticAssets",
      ],
    });
    expect(
      program.commands
        .find((command) => command.name() === "comment")
        ?.commands.map((command) => command.name()),
    ).toEqual([
      "watch",
      "watch-task",
      "create",
      "list",
      "get",
      "reply",
      "edit",
      "resolve",
      "reopen",
    ]);
    expect(
      program.commands
        .find((command) => command.name() === "comment")
        ?.commands.find((command) => command.name() === "watch-task")
        ?.commands.map((command) => command.name()),
    ).toEqual(["activate", "verify", "reserve-write", "release-write"]);
    expect(
      program.commands
        .find((command) => command.name() === "walkthrough")
        ?.commands.map((command) => command.name()),
    ).toEqual(["publish", "list", "get", "update", "delete"]);
    expect(
      program.commands
        .find((command) => command.name() === "structure")
        ?.commands.map((command) => command.name()),
    ).toEqual(["preview", "publish", "get", "list", "update", "delete"]);
    expect(
      program.commands
        .find((command) => command.name() === "agent")
        ?.commands.map((command) => command.name()),
    ).toEqual(["ping", "status"]);
    expect(
      program.commands
        .find((command) => command.name() === "open")
        ?.options.map((option) => option.long),
    ).toEqual(["--no-open", "--foreground", "--port"]);
    expect(program.options.map((option) => option.long)).toEqual([
      "--version",
      "--no-open",
      "--foreground",
      "--port",
    ]);
    expect(
      program
        .createHelp()
        .visibleCommands(program)
        .map((command) => command.name()),
    ).not.toContain("__open-worker");
  });

  it("streams a resumable comment watch as an RFC 7464 sequence", async () => {
    const listCommentPostEvents = vi.fn().mockReturnValue({
      databaseId: "0123456789abcdef0123456789abcdef",
      startCursor: "previous-cursor",
      cursor: "next-cursor",
      anchoredAtCurrent: false,
      hasMore: false,
      events: [
        {
          cursor: "next-cursor",
          event: {
            sequence: 2,
            createdAt: "2026-08-20T00:00:00.000Z",
            postId: "reply-1",
            commentId: "comment-1",
            commentRef,
            pullRequestId: pullRequest.id,
            pullRequestUrl: pullRequest.url,
            deleted: false,
          },
        },
      ],
    });
    const { runtime } = mockRuntime({ listCommentPostEvents });
    const readStdout = captureJsonSequence();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "watch",
      "--after",
      "previous-cursor",
      "--once",
      "--json-seq",
    ]);

    expect(listCommentPostEvents).toHaveBeenCalledWith("previous-cursor", 100);
    expect(readStdout()).toMatchObject([
      {
        type: "ready",
        databaseId: "0123456789abcdef0123456789abcdef",
        cursor: "previous-cursor",
        anchoredAtCurrent: false,
      },
      {
        type: "comment-posted",
        cursor: "next-cursor",
        event: {
          sequence: 2,
          postId: "reply-1",
          commentRef,
          pullRequestUrl: pullRequest.url,
          deleted: false,
        },
      },
      { type: "stopped", cursor: "next-cursor" },
    ]);
  });

  it("ends a comment watch poll when SIGINT arrives and keeps the listener until stopped", async () => {
    const sigintBefore = process.listenerCount("SIGINT");
    const listCommentPostEvents = vi.fn().mockReturnValue({
      databaseId: "0123456789abcdef0123456789abcdef",
      startCursor: "previous-cursor",
      cursor: "next-cursor",
      anchoredAtCurrent: true,
      hasMore: false,
      events: [],
    });
    const { runtime } = mockRuntime({ listCommentPostEvents });
    const readStdout = captureJsonSequence();
    const pending = createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "watch",
      "--interval",
      "300",
      "--json-seq",
    ]);
    await vi.waitFor(() =>
      expect(readStdout()).toContainEqual(expect.objectContaining({ type: "ready" })),
    );
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore + 1);
    process.emit("SIGINT");
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore + 1);
    await pending;
    expect(readStdout().at(-1)).toEqual({ type: "stopped", cursor: "next-cursor" });
    expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
  });

  it("resolves a comment watch interval when stop wins the race with the timer", async () => {
    const controller = new AbortController();
    const waiting = waitForCommentWatchInterval(300_000, controller.signal);
    const outcome = Promise.race([
      waiting.then(() => "done"),
      new Promise<string>((resolve) => setTimeout(() => resolve("timeout"), 500)),
    ]);
    controller.abort();
    await expect(outcome).resolves.toBe("done");
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("drops the abort listener when a comment watch interval elapses", async () => {
    const controller = new AbortController();
    await waitForCommentWatchInterval(0, controller.signal);
    expect(controller.signal.aborted).toBe(false);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    await waitForCommentWatchInterval(0, controller.signal);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("resolves a comment watch interval immediately when already stopped", async () => {
    const controller = new AbortController();
    controller.abort();
    await waitForCommentWatchInterval(300_000, controller.signal);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("activates a logical comment watch task and returns its shared generation", async () => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const activateCommentWatchTask = vi.fn().mockReturnValue({
      databaseId: "0123456789abcdef0123456789abcdef",
      taskId,
      generation: 7,
      status: "activated",
    });
    const { runtime } = mockRuntime({ activateCommentWatchTask });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "watch-task",
      "activate",
      "--task-id",
      taskId,
      "--json",
    ]);

    expect(activateCommentWatchTask).toHaveBeenCalledWith(taskId);
    expect(readStdout()).toEqual({
      ok: true,
      databaseId: "0123456789abcdef0123456789abcdef",
      taskId,
      generation: 7,
      status: "activated",
    });
  });

  it("reserves a shared writer with the watch generation fence", async () => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const leaseId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const reserveCommentWatchWriter = vi.fn().mockReturnValue({
      databaseId: "0123456789abcdef0123456789abcdef",
      taskId,
      generation: 7,
      leaseId,
      writeKey: "acme/repo",
      status: "reserved",
    });
    const { runtime } = mockRuntime({ reserveCommentWatchWriter });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "watch-task",
      "reserve-write",
      "--task-id",
      taskId,
      "--generation",
      "7",
      "--lease-id",
      leaseId,
      "--write-key",
      "Acme/Repo",
      "--json",
    ]);

    expect(reserveCommentWatchWriter).toHaveBeenCalledWith(taskId, 7, leaseId, "acme/repo");
    expect(readStdout()).toMatchObject({ ok: true, leaseId, writeKey: "acme/repo" });
  });

  it("canonicalizes a branch write key without lowercasing the branch", async () => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const leaseId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const writeKey = "acme/repo#Feature%2FA";
    const reserveCommentWatchWriter = vi.fn().mockReturnValue({
      databaseId: "0123456789abcdef0123456789abcdef",
      taskId,
      generation: 7,
      leaseId,
      writeKey,
      status: "reserved",
    });
    const { runtime } = mockRuntime({ reserveCommentWatchWriter });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "watch-task",
      "reserve-write",
      "--task-id",
      taskId,
      "--generation",
      "7",
      "--lease-id",
      leaseId,
      "--write-key",
      "Acme/Repo#Feature%2fA",
      "--json",
    ]);

    expect(reserveCommentWatchWriter).toHaveBeenCalledWith(taskId, 7, leaseId, writeKey);
    expect(readStdout()).toMatchObject({ ok: true, writeKey });
  });

  it("rejects a branch write key with malformed percent-encoding", async () => {
    const readStdout = captureStdout();
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await runCli([
      "node",
      "rvw",
      "comment",
      "watch-task",
      "reserve-write",
      "--task-id",
      "11111111-1111-4111-8111-111111111111",
      "--generation",
      "7",
      "--lease-id",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "--write-key",
      "acme/repo#%",
      "--json",
    ]);

    expect(process.exitCode).toBe(2);
    expect(readStdout()).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT" },
    });
  });

  it("releases an exact shared writer lease after supersession", async () => {
    const taskId = "11111111-1111-4111-8111-111111111111";
    const leaseId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const releaseCommentWatchWriter = vi.fn().mockReturnValue({
      databaseId: "0123456789abcdef0123456789abcdef",
      taskId,
      generation: 7,
      leaseId,
      writeKey: "acme/repo",
      status: "released",
    });
    const { runtime } = mockRuntime({ releaseCommentWatchWriter });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "watch-task",
      "release-write",
      "--task-id",
      taskId,
      "--generation",
      "7",
      "--lease-id",
      leaseId,
      "--json",
    ]);

    expect(releaseCommentWatchWriter).toHaveBeenCalledWith(taskId, 7, leaseId);
    expect(readStdout()).toMatchObject({ ok: true, leaseId, status: "released" });
  });

  it("creates one unresolved comment from a strict stdin payload", async () => {
    const input = {
      pullRequest: pullRequest.url,
      target: {
        kind: "document" as const,
        documentKind: "repository-file" as const,
        sourceOid: "d".repeat(40),
        path: "src/example.ts",
        startLine: 12,
        endLine: 12,
      },
      body: "Inspect [the implementation](rvw-ref:implementation).",
      relatedCommitOid: "d".repeat(40),
      references: [
        {
          id: "implementation",
          label: "Implementation",
          path: "src/example.ts",
          startLine: 12,
          endLine: 12,
          description: null,
        },
      ],
      authorLabel: "Codex",
    };
    const created = {
      ...reviewCommentWithoutPosts,
      target: input.target,
      posts: [{ ...rootPost, authorLabel: "Codex" }],
    };
    const createCommentForReference = vi.fn().mockResolvedValue(created);
    const { runtime, close } = mockRuntime({ createCommentForReference });
    const readStdout = captureStdout();
    provideStdin(input);

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "create",
      "--stdin",
      "--json",
    ]);

    expect(createCommentForReference).toHaveBeenCalledWith(input);
    expect(readStdout()).toEqual({ ok: true, comment: created });
    expect(close).toHaveBeenCalledOnce();
  });

  it("passes a watch generation fence through an acknowledgement reply", async () => {
    const input = {
      body: "🔎 確認中です…",
      idempotencyKey: "watch-acknowledgement",
      watchTask: {
        taskId: "11111111-1111-4111-8111-111111111111",
        generation: 7,
      },
    };
    const reply = { ...rootPost, ...input, id: "reply-1", isRoot: false };
    const replyToComment = vi.fn().mockResolvedValue(reply);
    const { runtime, close } = mockRuntime({ replyToComment });
    const readStdout = captureStdout();
    provideStdin(input);

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "reply",
      commentRef,
      "--stdin",
      "--json",
    ]);

    expect(replyToComment).toHaveBeenCalledWith(commentRef, {
      ...input,
      lastModifiedBy: "agent",
    });
    expect(readStdout()).toEqual({ ok: true, post: reply });
    expect(close).toHaveBeenCalledOnce();
  });

  it("replaces one recorded comment post through the Agent CLI", async () => {
    const watchTask = {
      taskId: "11111111-1111-4111-8111-111111111111",
      generation: 7,
    };
    const input = {
      body: "✅ [対応しました](rvw-ref:result)",
      relatedCommitOid: "d".repeat(40),
      references: [
        {
          id: "result",
          label: "Result",
          path: "src/example.ts",
          startLine: 12,
          endLine: 12,
          description: null,
        },
      ],
      watchTask,
    };
    const edited = { ...rootPost, ...input, updatedAt: "2026-08-20T00:00:00.000Z" };
    const editCommentPost = vi.fn().mockResolvedValue(edited);
    const { runtime, close } = mockRuntime({ editCommentPost });
    const readStdout = captureStdout();
    provideStdin(input);

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "edit",
      commentRef,
      "--post",
      rootPost.id,
      "--stdin",
      "--json",
    ]);

    expect(editCommentPost).toHaveBeenCalledWith(commentRef, rootPost.id, {
      ...input,
      lastModifiedBy: "agent",
    });
    expect(readStdout()).toEqual({ ok: true, post: edited });
    expect(close).toHaveBeenCalledOnce();
  });

  it("shows the GitHub artifact cache count before and after PR reset", async () => {
    const counts = {
      comments: 0,
      posts: 0,
      commentReferences: 0,
      targets: 0,
      walkthroughs: 0,
      walkthroughReferences: 0,
      structures: 0,
      githubArtifacts: 3,
      gitRefs: 1,
    };
    const resetPullRequest = vi.fn().mockResolvedValue({
      pullRequest,
      commits: [],
      deleted: { ...counts, githubArtifacts: 4 },
    });
    const { runtime } = mockRuntime({
      resolveStoredPullRequest: () => pullRequest,
      getResetPreview: () => ({ pullRequest, counts, confirmationRequired: true }),
      resetPullRequest,
    });
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const args = ["node", "rvw", "pr", "reset", pullRequest.url];
    await createProgram(() => runtime).parseAsync(args);
    expect(resetPullRequest).not.toHaveBeenCalled();
    expect(stdout).toHaveBeenCalledWith(expect.stringContaining("GitHub Artifactsのキャッシュ3件"));
    await createProgram(() => runtime).parseAsync([...args, "--yes"]);
    expect(resetPullRequest).toHaveBeenCalledWith(pullRequest.id);
    expect(stdout).toHaveBeenCalledWith(
      expect.stringContaining("GitHub Artifactsのキャッシュを4件削除しました"),
    );
  });

  it("lists unresolved comments by default with latest placement", async () => {
    const listCommentReviewContexts = vi.fn().mockResolvedValue({
      pullRequest,
      comments: [
        {
          comment: reviewCommentWithoutPosts,
          rootPost,
          postCount: 2,
          latestPlacement: {
            outdated: false,
            range: { startLine: 12, endLine: 12 },
            path: "src/example.ts",
          },
        },
      ],
      page: {
        offset: 0,
        limit: 50,
        returned: 1,
        total: 1,
        hasMore: false,
        nextOffset: null,
      },
    });
    const { runtime } = mockRuntime({ listCommentReviewContexts });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "list",
      pullRequest.url,
      "--json",
    ]);

    expect(listCommentReviewContexts).toHaveBeenCalledWith(pullRequest.url, false, {
      limit: 50,
      offset: 0,
    });
    expect(readStdout()).toEqual({
      ok: true,
      pullRequest: formattedPullRequest,
      state: "unresolved",
      page: {
        offset: 0,
        limit: 50,
        returned: 1,
        total: 1,
        hasMore: false,
        nextOffset: null,
      },
      comments: [
        {
          comment: {
            ref: commentRef,
            resolved: false,
            createdAt: reviewCommentWithoutPosts.createdAt,
            updatedAt: reviewCommentWithoutPosts.updatedAt,
            target: {
              kind: "document",
              documentKind: "repository-file",
              path: "src/example.ts",
              startLine: 12,
              endLine: 12,
            },
            postCount: 2,
            rootPost: {
              body: "Please preserve this line.",
              bodyTruncated: false,
              allowChanges: false,
              authorLabel: "Reviewer",
              relatedCommitOid: null,
              createdAt: rootPost.createdAt,
              updatedAt: rootPost.updatedAt,
            },
          },
          latestPlacement: {
            outdated: false,
            range: { startLine: 12, endLine: 12 },
            path: "src/example.ts",
          },
        },
      ],
    });
  });

  it("bounds the list root-post preview by UTF-8 bytes", async () => {
    const listCommentReviewContexts = vi.fn().mockResolvedValue({
      pullRequest,
      comments: [
        {
          comment: reviewCommentWithoutPosts,
          rootPost: { ...rootPost, body: "あ".repeat(1_000) },
          postCount: 1,
          latestPlacement: { outdated: true, range: null, path: "src/example.ts" },
        },
      ],
      page: {
        offset: 0,
        limit: 1,
        returned: 1,
        total: 1,
        hasMore: false,
        nextOffset: null,
      },
    });
    const { runtime } = mockRuntime({ listCommentReviewContexts });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "list",
      pullRequest.url,
      "--limit",
      "1",
      "--json",
    ]);

    const output = readStdout() as {
      comments: Array<{ comment: { rootPost: { body: string; bodyTruncated: boolean } } }>;
    };
    const preview = output.comments[0]?.comment.rootPost;
    expect(Buffer.byteLength(preview?.body ?? "", "utf8")).toBeLessThanOrEqual(512);
    expect(preview?.bodyTruncated).toBe(true);
  });

  it.each([
    ["resolved", true],
    ["all", undefined],
  ] as const)("maps the %s comment list state to the service filter", async (state, resolved) => {
    const listCommentReviewContexts = vi.fn().mockResolvedValue({
      pullRequest,
      comments: [],
      page: {
        offset: 10,
        limit: 5,
        returned: 0,
        total: 10,
        hasMore: false,
        nextOffset: null,
      },
    });
    const { runtime } = mockRuntime({ listCommentReviewContexts });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "list",
      pullRequest.url,
      "--state",
      state,
      "--limit",
      "5",
      "--offset",
      "10",
      "--json",
    ]);

    expect(listCommentReviewContexts).toHaveBeenCalledWith(pullRequest.url, resolved, {
      limit: 5,
      offset: 10,
    });
    expect(readStdout()).toEqual({
      ok: true,
      pullRequest: formattedPullRequest,
      state,
      page: {
        offset: 10,
        limit: 5,
        returned: 0,
        total: 10,
        hasMore: false,
        nextOffset: null,
      },
      comments: [],
    });
  });

  it("returns an INVALID_INPUT JSON error for an invalid list state", async () => {
    const readStdout = captureStdout();
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await runCli([
      "node",
      "rvw",
      "comment",
      "list",
      pullRequest.url,
      "--state",
      "invalid",
      "--json",
    ]);

    expect(process.exitCode).toBe(2);
    expect(readStdout()).toMatchObject({
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: "入力がCLI schemaに適合しません。",
        suggestions: [],
      },
    });
  });

  it("gets PR metadata without the body, derived placement, and bounded exact source", async () => {
    const getCommentReviewContext = vi.fn().mockResolvedValue(commentReviewContext);
    const { runtime } = mockRuntime({ getCommentReviewContext });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "get",
      commentRef,
      "--json",
    ]);

    expect(getCommentReviewContext).toHaveBeenCalledWith(commentRef, { live: false });
    expect(readStdout()).toEqual({
      ok: true,
      pullRequest: formattedPullRequest,
      comment: {
        ...reviewCommentWithoutPosts,
        posts: [rootPost],
        resolved: false,
      },
      latestHeadOid: "c".repeat(40),
      latestPlacement: {
        outdated: false,
        range: { startLine: 12, endLine: 12 },
        path: "src/example.ts",
      },
      exactSource: {
        sourceOid: "d".repeat(40),
        path: "src/example.ts",
        availability: "available",
        excerpt: {
          startLine: 1,
          endLine: 20,
          text: "export function example() {}",
          truncatedBefore: false,
          truncatedAfter: true,
          truncatedByBytes: false,
        },
      },
      walkthrough: null,
      githubState: {
        liveCheckedAt: null,
        staleAgainstGitHub: null,
        live: null,
      },
    });
  });

  it.each([
    { assets: undefined },
    { assets: [] },
    {
      assets: [
        {
          path: "assets/pixel.png",
          mediaType: "image/png",
          byteLength: 68,
          sha256: "a".repeat(64),
        },
        {
          path: "assets/editorial.woff2",
          mediaType: "font/woff2",
          byteLength: 128,
          sha256: "b".repeat(64),
        },
      ],
    },
  ])("gets a Walkthrough comment with asset metadata $assets", async ({ assets }) => {
    const walkthrough = {
      id: "70000000-0000-4000-8000-000000000001",
      ref: "rvw://walkthrough/70000000-0000-4000-8000-000000000001",
      pullRequestId: commentReviewContext.comment.pullRequestId,
      sourceOid: "c".repeat(40),
      title: "Review guide",
      body: "Review the implementation.",
      authorLabel: null,
      diagramBindings: {},
      references: [],
      createdAt: rootPost.createdAt,
      updatedAt: rootPost.updatedAt,
      ...(assets === undefined ? {} : { assets }),
    };
    const getCommentReviewContext = vi.fn().mockResolvedValue({
      ...commentReviewContext,
      comment: {
        ...commentReviewContext.comment,
        target: {
          kind: "walkthrough",
          walkthroughId: walkthrough.id,
          walkthroughTitle: walkthrough.title,
          sourceDocumentHash: null,
          quotedText: null,
          startLine: null,
          endLine: null,
        },
      },
      latestPlacement: { outdated: false, range: null, path: null },
      exactSource: null,
      walkthrough,
    });
    const { runtime, close } = mockRuntime({ getCommentReviewContext });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "get",
      commentRef,
      "--json",
    ]);

    expect(getCommentReviewContext).toHaveBeenCalledWith(commentRef, { live: false });
    const output = readStdout();
    expect(output).toMatchObject({ ok: true, walkthrough });
    expect((output as { walkthrough: unknown }).walkthrough).toEqual(walkthrough);
    expect(close).toHaveBeenCalledOnce();
  });

  it("includes the PR body in comment get only when requested", async () => {
    const getCommentReviewContext = vi.fn().mockResolvedValue(commentReviewContext);
    const { runtime } = mockRuntime({ getCommentReviewContext });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "comment",
      "get",
      commentRef,
      "--include-pr-body",
      "--json",
    ]);

    expect(getCommentReviewContext).toHaveBeenCalledWith(commentRef, { live: false });
    expect(readStdout()).toMatchObject({
      ok: true,
      pullRequest: formattedPullRequestWithBody,
    });
  });

  it("reads the current Walkthrough through the CLI", async () => {
    const uri = "rvw://walkthrough/70000000-0000-4000-8000-000000000001";
    const getWalkthroughByUri = vi.fn().mockReturnValue({
      pullRequest: { id: "pull-request-1", localRepositoryPath: "/review-repo" },
      walkthrough: { id: "70000000-0000-4000-8000-000000000001", ref: uri },
    });
    const { runtime, close } = mockRuntime({ getWalkthroughByUri });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "walkthrough",
      "get",
      uri,
      "--json",
    ]);

    expect(getWalkthroughByUri).toHaveBeenCalledWith(uri);
    expect(readStdout()).toMatchObject({
      ok: true,
      pullRequest: { id: "pull-request-1" },
      walkthrough: { ref: uri },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("lists bounded Walkthrough metadata for one registered Pull Request", async () => {
    const id = "70000000-0000-4000-8000-000000000001";
    const ref = `rvw://walkthrough/${id}`;
    const listWalkthroughsByReference = vi.fn().mockReturnValue({
      pullRequest,
      walkthroughs: [
        {
          id,
          ref,
          title: "Request flow",
          sourceOid: "d".repeat(40),
          authorLabel: "Codex",
          createdAt: "2026-08-10T00:02:00.000Z",
        },
      ],
      page: {
        offset: 1,
        limit: 1,
        returned: 1,
        total: 3,
        hasMore: true,
        nextOffset: 2,
      },
    });
    const { runtime, close } = mockRuntime({ listWalkthroughsByReference });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "walkthrough",
      "list",
      pullRequest.url,
      "--limit",
      "1",
      "--offset",
      "1",
      "--json",
    ]);

    expect(listWalkthroughsByReference).toHaveBeenCalledWith(pullRequest.url, {
      limit: 1,
      offset: 1,
    });
    expect(readStdout()).toEqual({
      ok: true,
      pullRequest: formattedPullRequest,
      walkthroughs: [
        {
          id,
          ref,
          title: "Request flow",
          sourceOid: "d".repeat(40),
          authorLabel: "Codex",
          createdAt: "2026-08-10T00:02:00.000Z",
        },
      ],
      page: {
        offset: 1,
        limit: 1,
        returned: 1,
        total: 3,
        hasMore: true,
        nextOffset: 2,
      },
    });
    expect(readStdout()).not.toHaveProperty("walkthroughs.0.body");
    expect(readStdout()).not.toHaveProperty("walkthroughs.0.references");
    expect(readStdout()).not.toHaveProperty("walkthroughs.0.diagramBindings");
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ["--limit", "0"],
    ["--limit", "101"],
    ["--limit", "1.5"],
    ["--offset", "-1"],
    ["--offset", "1.5"],
  ])("rejects an invalid Walkthrough list option %s %s", async (name, value) => {
    const readStdout = captureStdout();
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await runCli(["node", "rvw", "walkthrough", "list", pullRequest.url, name, value, "--json"]);

    expect(process.exitCode).toBe(2);
    expect(readStdout()).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", message: "入力がCLI schemaに適合しません。" },
    });
  });

  it("imports standalone HTML and a local bundle through the publish command", async () => {
    const publishWalkthrough = vi.fn().mockResolvedValue({ ref: "rvw://walkthrough/example" });
    const { runtime } = mockRuntime({ publishWalkthrough });
    captureStdout();
    provideStdin({
      pullRequest: pullRequest.url,
      sourceOid: "b".repeat(40),
      title: "Editorial",
      references: [
        {
          id: "handler",
          label: "Handler",
          path: "src.txt",
          startLine: 1,
          endLine: 2,
          description: null,
        },
      ],
    });
    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "walkthrough",
      "publish",
      "--html",
      "test/fixtures/static-artifact/editorial.html",
      "--assets-dir",
      "test/fixtures/static-artifact/assets",
      "--stdin",
      "--json",
    ]);
    const published = publishWalkthrough.mock.calls[0]?.[0] as {
      body: string;
      assets: Array<{ path: string; mediaType: string }>;
    };
    expect(published.body).toContain("<!doctype html>");
    expect(published.assets.map(({ path, mediaType }) => ({ path, mediaType }))).toEqual([
      { path: "assets/editorial.woff2", mediaType: "font/woff2" },
      { path: "assets/pixel.png", mediaType: "image/png" },
    ]);
  });

  it("passes a complete Walkthrough replacement from stdin to the service", async () => {
    const uri = "rvw://walkthrough/70000000-0000-4000-8000-000000000001";
    const input = {
      sourceOid: "b".repeat(40),
      title: "Improved explanation",
      body: "Open [the handler](rvw-ref:handler).",
      diagramBindings: { Handler: "handler" },
      references: [
        {
          id: "handler",
          label: "RequestHandler.execute",
          path: "src/request-handler.ts",
          startLine: 12,
          endLine: 28,
          description: "Expanded after reviewer feedback",
        },
      ],
    };
    const updateWalkthrough = vi
      .fn()
      .mockResolvedValue({ id: "walkthrough-1", ref: uri, ...input });
    const { runtime, close } = mockRuntime({ updateWalkthrough });
    const readStdout = captureStdout();
    provideStdin(input);

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "walkthrough",
      "update",
      uri,
      "--stdin",
      "--json",
    ]);

    expect(updateWalkthrough).toHaveBeenCalledWith(uri, input);
    expect(readStdout()).toMatchObject({
      ok: true,
      walkthrough: { ref: uri, title: "Improved explanation" },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("previews Walkthrough deletion and exits without deleting when --yes is absent", async () => {
    const uri = "rvw://walkthrough/70000000-0000-4000-8000-000000000001";
    const getWalkthroughDeletePreview = vi.fn().mockReturnValue({
      walkthrough: { id: "walkthrough-1", ref: uri, title: "Temporary explanation" },
      counts: { comments: 1, posts: 2, references: 3 },
      confirmationRequired: true,
    });
    const deleteWalkthroughByUri = vi.fn();
    const { runtime, close } = mockRuntime({
      getWalkthroughDeletePreview,
      deleteWalkthroughByUri,
    });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "walkthrough",
      "delete",
      uri,
      "--json",
    ]);

    expect(getWalkthroughDeletePreview).toHaveBeenCalledWith(uri);
    expect(deleteWalkthroughByUri).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(2);
    expect(readStdout()).toMatchObject({
      ok: false,
      error: { code: "WALKTHROUGH_DELETE_CONFIRMATION_REQUIRED" },
      counts: { comments: 1, posts: 2, references: 3 },
      confirmationRequired: true,
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("deletes the exact Walkthrough after --yes confirmation", async () => {
    const uri = "rvw://walkthrough/70000000-0000-4000-8000-000000000001";
    const getWalkthroughDeletePreview = vi.fn();
    const deleteWalkthroughByUri = vi.fn().mockReturnValue({
      id: "walkthrough-1",
      ref: uri,
      pullRequestId: "pull-request-1",
      counts: { comments: 1, posts: 2, references: 3 },
    });
    const { runtime, close } = mockRuntime({
      getWalkthroughDeletePreview,
      deleteWalkthroughByUri,
    });
    const readStdout = captureStdout();

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "walkthrough",
      "delete",
      uri,
      "--yes",
      "--json",
    ]);

    expect(getWalkthroughDeletePreview).not.toHaveBeenCalled();
    expect(deleteWalkthroughByUri).toHaveBeenCalledWith(uri);
    expect(process.exitCode).toBeUndefined();
    expect(readStdout()).toMatchObject({
      ok: true,
      deleted: { ref: uri, counts: { comments: 1, posts: 2, references: 3 } },
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("publishes and reads a Structure through the CLI", async () => {
    const uri = "rvw://structure/70000000-0000-4000-8000-000000000002";
    const input = {
      idempotencyKey: "structure-publish-auth-boundary",
      pullRequest: pullRequest.url,
      sourceOid: "b".repeat(40),
      title: "Authorization boundary",
      scope: "Relationships around authorization.",
      originNodeId: "entry",
      presentation: null,
      nodes: [
        {
          id: "entry",
          label: "Entry",
          anchor: { path: "src/entry.ts", startLine: 1, endLine: 1 },
        },
      ],
      edges: [],
    };
    const publishStructure = vi.fn().mockResolvedValue({ ref: uri, ...input });
    const getStructureByUri = vi.fn().mockReturnValue({
      pullRequest: { id: pullRequest.id },
      structure: { ref: uri, ...input },
    });
    const listStructuresByReference = vi.fn().mockReturnValue({
      pullRequest: { id: pullRequest.id },
      structures: [{ ref: uri, title: input.title }],
    });
    const { runtime } = mockRuntime({
      publishStructure,
      getStructureByUri,
      listStructuresByReference,
    });
    const readPublish = captureStdout();
    provideStdin(input);
    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "structure",
      "publish",
      "--stdin",
      "--json",
    ]);
    expect(publishStructure).toHaveBeenCalledWith(
      expect.objectContaining({
        ...input,
        nodes: [expect.objectContaining({ description: null, kind: null, notation: "plain" })],
      }),
    );
    expect(readPublish()).toMatchObject({
      ok: true,
      structure: { ref: uri, presentation: null },
      warnings: [{ code: "STRUCTURE_ORIGIN_NO_OUTGOING_DIRECTIONAL_RELATION" }],
    });

    vi.restoreAllMocks();
    const readGet = captureStdout();
    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "structure",
      "get",
      uri,
      "--json",
    ]);
    expect(getStructureByUri).toHaveBeenCalledWith(uri);
    expect(readGet()).toMatchObject({ ok: true, structure: { ref: uri, presentation: null } });

    vi.restoreAllMocks();
    const readList = captureStdout();
    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "structure",
      "list",
      pullRequest.url,
      "--json",
    ]);
    expect(listStructuresByReference).toHaveBeenCalledWith(pullRequest.url);
    expect(readList()).toMatchObject({ ok: true, structures: [{ ref: uri }] });
  });

  it("previews canonical Structure diagnostics without initializing runtime", async () => {
    const input = {
      sourceOid: "b".repeat(40),
      title: "Terminal boundary",
      scope: "A pure preview.",
      originNodeId: "terminal",
      presentation: {
        thesis: "Understand the transition into the terminal boundary.",
        startNodeId: "entry",
        primaryBackbone: { edgeIds: ["entry-terminal"] },
      },
      nodes: [
        {
          id: "entry",
          label: "Entry",
          anchor: { path: "src/entry.ts", startLine: 1, endLine: 1 },
        },
        {
          id: "terminal",
          label: "Terminal",
          anchor: { path: "src/terminal.ts", startLine: 1, endLine: 1 },
        },
      ],
      edges: [
        {
          id: "entry-terminal",
          from: "entry",
          to: "terminal",
          label: "updates",
          directed: true,
          anchors: [],
        },
      ],
    };
    const readStdout = captureStdout();
    provideStdin(input);
    const program = createProgram(() => {
      throw new Error("preview must not initialize runtime");
    });

    await program.parseAsync(["node", "rvw", "structure", "preview", "--stdin", "--json"]);

    expect(readStdout()).toEqual({
      ok: true,
      layout: {
        columnCount: 2,
        rowsPerColumn: [1, 1],
        maxRows: 1,
        directionalLinkCount: 1,
        nonForwardDirectionalLinkCount: 0,
        nonForwardDirectionalLinkRatio: 0,
        originOutgoingDirectionalLinkCount: 0,
      },
      warnings: [
        expect.objectContaining({ code: "STRUCTURE_ORIGIN_NO_OUTGOING_DIRECTIONAL_RELATION" }),
      ],
    });
  });

  it("previews a start-only Structure presentation without inventing an organizer", async () => {
    const input = {
      sourceOid: "b".repeat(40),
      title: "Policy hub",
      scope: "A start-only spatial explanation.",
      originNodeId: "hub",
      presentation: {
        thesis: "The hub integrates otherwise independent policies.",
        startNodeId: "hub",
        primaryBackbone: null,
      },
      nodes: [
        {
          id: "hub",
          label: "Hub",
          anchor: { path: "src/hub.ts", startLine: 1, endLine: 1 },
        },
        {
          id: "policy-a",
          label: "Policy A",
          anchor: { path: "src/policy-a.ts", startLine: 1, endLine: 1 },
        },
        {
          id: "policy-b",
          label: "Policy B",
          anchor: { path: "src/policy-b.ts", startLine: 1, endLine: 1 },
        },
      ],
      edges: [
        {
          id: "hub-policy-a",
          from: "hub",
          to: "policy-a",
          label: "applies",
          directed: true,
          anchors: [],
        },
        {
          id: "hub-policy-b",
          from: "hub",
          to: "policy-b",
          label: "applies",
          directed: true,
          anchors: [],
        },
      ],
    };
    const readStdout = captureStdout();
    provideStdin(input);
    const program = createProgram(() => {
      throw new Error("preview must not initialize runtime");
    });

    await program.parseAsync(["node", "rvw", "structure", "preview", "--stdin", "--json"]);

    expect(readStdout()).toMatchObject({
      ok: true,
      layout: {
        directionalLinkCount: 2,
        nonForwardDirectionalLinkCount: 0,
        originOutgoingDirectionalLinkCount: 2,
      },
      warnings: [],
    });
  });

  it("keeps a stdin JSON syntax error in the machine-readable details", async () => {
    const readStdout = captureStdout();
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    vi.spyOn(process, "stdin", "get").mockReturnValue(
      Readable.from(["{ not json"]) as unknown as typeof process.stdin,
    );

    await runCli(["node", "rvw", "structure", "preview", "--stdin", "--json"]);

    expect(process.exitCode).toBe(2);
    const output = readStdout() as {
      ok?: unknown;
      error?: { code?: unknown; message?: unknown; details?: { parse?: unknown } };
    };
    expect(output.ok).toBe(false);
    expect(output.error?.code).toBe("INVALID_INPUT");
    expect(output.error?.message).toBe("stdinのJSONを解析できません。");
    const parse = output.error?.details?.parse;
    expect(typeof parse).toBe("string");
    expect(parse).not.toBe("");
    expect(parse).not.toBe(output.error?.message);
  });

  it("returns a machine-readable error for invalid Structure preview stdin", async () => {
    const readStdout = captureStdout();
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    provideStdin({ sourceOid: "not-an-oid" });

    await runCli(["node", "rvw", "structure", "preview", "--stdin", "--json"]);

    expect(process.exitCode).toBe(2);
    expect(readStdout()).toMatchObject({
      ok: false,
      error: { code: "INVALID_INPUT", message: "入力がCLI schemaに適合しません。" },
    });
  });

  it("omits additive publish warnings when the persisted origin has an outgoing link", async () => {
    const input = {
      idempotencyKey: "structure-publish-forward-flow",
      pullRequest: pullRequest.url,
      sourceOid: "b".repeat(40),
      title: "Forward flow",
      scope: "A normal entrypoint flow.",
      originNodeId: "entry",
      presentation: {
        thesis: "Follow the forward flow.",
        startNodeId: "entry",
        primaryBackbone: { edgeIds: ["entry-next"] },
      },
      nodes: [
        {
          id: "entry",
          label: "Entry",
          anchor: { path: "src/entry.ts", startLine: 1, endLine: 1 },
        },
        { id: "next", label: "Next" },
      ],
      edges: [
        {
          id: "entry-next",
          from: "entry",
          to: "next",
          label: "calls",
          directed: true,
        },
      ],
    };
    const published = structurePublishInputSchema.parse(input);
    const publishStructure = vi.fn().mockResolvedValue({
      id: "70000000-0000-4000-8000-000000000003",
      ref: "rvw://structure/70000000-0000-4000-8000-000000000003",
      pullRequestId: pullRequest.id,
      ...published,
      createdAt: "2026-09-02T00:00:00.000Z",
      updatedAt: "2026-09-02T00:00:00.000Z",
    });
    const { runtime } = mockRuntime({ publishStructure });
    const readStdout = captureStdout();
    provideStdin(input);

    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "structure",
      "publish",
      "--stdin",
      "--json",
    ]);

    expect(readStdout()).toMatchObject({
      ok: true,
      structure: {
        originNodeId: "entry",
        presentation: {
          thesis: "Follow the forward flow.",
          startNodeId: "entry",
          primaryBackbone: { edgeIds: ["entry-next"] },
        },
      },
    });
    expect(readStdout()).not.toHaveProperty("warnings");
  });

  it("passes a complete Structure replacement and requires delete confirmation", async () => {
    const uri = "rvw://structure/70000000-0000-4000-8000-000000000002";
    const input = {
      expectedUpdatedAt: "2026-08-30T00:00:00.000Z",
      sourceOid: "b".repeat(40),
      title: "Updated boundary",
      scope: "The same declared subject.",
      originNodeId: "entry",
      presentation: null,
      nodes: [
        {
          id: "entry",
          label: "Updated entry",
          anchor: { path: "src/entry.ts", startLine: 1, endLine: 1 },
        },
      ],
      edges: [],
    };
    const updateStructure = vi.fn().mockResolvedValue({ ref: uri, ...input });
    const getStructureDeletePreview = vi.fn().mockReturnValue({
      structure: { ref: uri, ...input, updatedAt: input.expectedUpdatedAt },
      counts: { nodes: 1, edges: 0, anchors: 0 },
      confirmationRequired: true,
    });
    const deleteStructureByUri = vi.fn();
    const { runtime } = mockRuntime({
      updateStructure,
      getStructureDeletePreview,
      deleteStructureByUri,
    });
    const readUpdate = captureStdout();
    provideStdin(input);
    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "structure",
      "update",
      uri,
      "--stdin",
      "--json",
    ]);
    expect(updateStructure).toHaveBeenCalledWith(
      uri,
      expect.objectContaining({ nodes: [expect.objectContaining({ id: "entry" })] }),
    );
    expect(readUpdate()).toMatchObject({
      ok: true,
      structure: { ref: uri, presentation: null },
      warnings: [{ code: "STRUCTURE_ORIGIN_NO_OUTGOING_DIRECTIONAL_RELATION" }],
    });

    vi.restoreAllMocks();
    const readDeletePreview = captureStdout();
    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "structure",
      "delete",
      uri,
      "--json",
    ]);
    expect(getStructureDeletePreview).toHaveBeenCalledWith(uri);
    expect(deleteStructureByUri).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(2);
    const deletePreviewOutput = readDeletePreview() as {
      error: { suggestions: string[] };
    };
    expect(deletePreviewOutput).toMatchObject({
      ok: false,
      error: { code: "STRUCTURE_DELETE_CONFIRMATION_REQUIRED" },
      counts: { nodes: 1, edges: 0, anchors: 0 },
    });
    expect(deletePreviewOutput.error.suggestions[0]).toContain(
      `--expected-updated-at '${input.expectedUpdatedAt}'`,
    );

    vi.restoreAllMocks();
    process.exitCode = undefined;
    deleteStructureByUri.mockReturnValue({ ref: uri });
    const readConfirmedDelete = captureStdout();
    await createProgram(() => runtime).parseAsync([
      "node",
      "rvw",
      "structure",
      "delete",
      uri,
      "--yes",
      "--expected-updated-at",
      input.expectedUpdatedAt,
      "--json",
    ]);
    expect(deleteStructureByUri).toHaveBeenCalledWith(uri, input.expectedUpdatedAt);
    expect(readConfirmedDelete()).toMatchObject({ ok: true, deleted: { ref: uri } });
  });
});

describe("CLI Walkthrough list transport parity", () => {
  const originalDatabasePath = process.env.RVW_DATABASE_PATH;
  const originalSocketPath = process.env.RVW_AGENT_SOCKET_PATH;

  afterEach(() => {
    if (originalDatabasePath === undefined) delete process.env.RVW_DATABASE_PATH;
    else process.env.RVW_DATABASE_PATH = originalDatabasePath;
    if (originalSocketPath === undefined) delete process.env.RVW_AGENT_SOCKET_PATH;
    else process.env.RVW_AGENT_SOCKET_PATH = originalSocketPath;
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it("returns the same contract through direct fallback and an active runtime socket", async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-walkthrough-list-transport-"));
    const databasePath = path.join(directory, "review.db");
    const database = new RvwDatabase({
      filePath: databasePath,
      migrationsDirectory: "./migrations",
    });
    const githubPullRequest: GitHubPullRequest = {
      host: pullRequest.host,
      owner: pullRequest.owner,
      repository: pullRequest.repository,
      number: pullRequest.number,
      url: pullRequest.url,
      authorLogin: pullRequest.latestAuthorLogin,
      headRepositoryOwner: pullRequest.latestHeadRepositoryOwner,
      headRepositoryName: pullRequest.latestHeadRepositoryName,
      title: pullRequest.latestTitle,
      body: pullRequest.latestBody,
      baseRefName: pullRequest.latestBaseRefName,
      baseOid: pullRequest.latestBaseOid,
      headRefName: pullRequest.latestHeadRefName,
      headOid: pullRequest.latestHeadOid,
      createdAt: pullRequest.githubCreatedAt!,
      updatedAt: pullRequest.githubUpdatedAt,
      state: "OPEN",
      isDraft: false,
      approvalCount: pullRequest.githubApprovalCount ?? 0,
    };
    const stored = database.upsertPullRequest(
      githubPullRequest,
      {
        localRepositoryPath: pullRequest.localRepositoryPath,
        gitCommonDir: pullRequest.gitCommonDir,
      },
      pullRequest.latestComparisonBaseOid,
    );
    database.createWalkthrough({
      pullRequestId: stored.id,
      sourceOid: pullRequest.latestHeadOid,
      title: "Transport-neutral discovery",
      body: "The list must not return this body.",
      authorLabel: "Codex",
      diagramBindings: {},
      references: [],
    });
    database.close();
    process.env.RVW_DATABASE_PATH = databasePath;
    delete process.env.RVW_AGENT_SOCKET_PATH;

    let directStdout = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      directStdout += String(chunk);
      return true;
    });
    await createProgram().parseAsync([
      "node",
      "rvw",
      "walkthrough",
      "list",
      pullRequest.url,
      "--json",
    ]);
    const directOutput = walkthroughListOutputSchema.parse(JSON.parse(directStdout) as unknown);
    vi.restoreAllMocks();

    process.env.RVW_AGENT_SOCKET_PATH = path.join(directory, "agent.sock");
    let running: Awaited<ReturnType<typeof startRuntimeAgentSocket>>;
    try {
      running = await startRuntimeAgentSocket(databasePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") return;
      throw error;
    }
    const runtime = createRuntime({
      database: { filePath: databasePath, migrationsDirectory: "./migrations" },
    });
    running.setHandler({
      service: runtime.service,
      openViewer: vi.fn(),
    });
    let socketStdout = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      socketStdout += String(chunk);
      return true;
    });
    try {
      await createProgram().parseAsync([
        "node",
        "rvw",
        "walkthrough",
        "list",
        pullRequest.url,
        "--json",
      ]);
      const socketOutput = walkthroughListOutputSchema.parse(JSON.parse(socketStdout) as unknown);
      expect(socketOutput).toEqual(directOutput);
      expect(socketOutput).toMatchObject({
        ok: true,
        walkthroughs: [{ title: "Transport-neutral discovery" }],
        page: { offset: 0, limit: 50, returned: 1, total: 1, hasMore: false },
      });
      expect(socketOutput.walkthroughs[0]?.ref).toMatch(/^rvw:\/\/walkthrough\//);
    } finally {
      await running.close();
      runtime.close();
    }
  });
});

describe("CLI viewer runtime options", () => {
  const originalDatabasePath = process.env.RVW_DATABASE_PATH;
  const originalSocketPath = process.env.RVW_AGENT_SOCKET_PATH;

  afterEach(() => {
    if (originalDatabasePath === undefined) delete process.env.RVW_DATABASE_PATH;
    else process.env.RVW_DATABASE_PATH = originalDatabasePath;
    if (originalSocketPath === undefined) delete process.env.RVW_AGENT_SOCKET_PATH;
    else process.env.RVW_AGENT_SOCKET_PATH = originalSocketPath;
    vi.restoreAllMocks();
  });

  it.each([
    ["--help", "commander.helpDisplayed"],
    ["--version", "commander.version"],
  ])("does not initialize a runtime for %s", async (option, code) => {
    const runtimeFactory = vi.fn(() => {
      throw new Error("help and version must not launch the viewer");
    });
    const output = vi.fn();
    const program = createProgram(runtimeFactory)
      .exitOverride()
      .configureOutput({ writeOut: output, writeErr: output });

    await expect(program.parseAsync(["node", "rvw", option])).rejects.toMatchObject({
      code,
      exitCode: 0,
    });
    expect(output).toHaveBeenCalled();
    expect(runtimeFactory).not.toHaveBeenCalled();
  });

  it("passes list and port options to the internal worker command", async () => {
    const runtimeFactory = vi.fn(() => {
      throw new Error("parsing worker options must not initialize a runtime");
    });
    const program = createProgram(runtimeFactory);
    const worker = program.commands.find((command) => command.name() === "__open-worker")!;
    const runWorker = vi.fn();
    worker.action(runWorker);

    await program.parseAsync([
      "node",
      "rvw",
      "__open-worker",
      "--list",
      "--port",
      "0",
      "--requested-port",
      "0",
    ]);

    expect(runWorker.mock.calls[0]?.[0]).toEqual({ list: true, port: 0, requestedPort: 0 });
    expect(runtimeFactory).not.toHaveBeenCalled();
  });

  it.each<{
    name: string;
    args: string[];
    expected: ReturnType<typeof viewerLaunchOptions>;
  }>([
    { name: "default options", args: ["open"], expected: { open: true } },
    {
      name: "prefix launch options",
      args: ["--no-open", "--port", "0", "open", "45"],
      expected: { open: false, port: 0 },
    },
    {
      name: "suffix launch options over parent defaults",
      args: ["open", "45", "--no-open", "--port", "4321"],
      expected: { open: false, port: 4321 },
    },
    {
      name: "mixed prefix and suffix launch options",
      args: ["--no-open", "open", "45", "--port", "4321"],
      expected: { open: false, port: 4321 },
    },
    {
      name: "suffix port over an explicit prefix port",
      args: ["--port", "12345", "open", "45", "--port", "0"],
      expected: { open: true, port: 0 },
    },
    {
      name: "prefix foreground",
      args: ["--foreground", "open", "45"],
      expected: { open: true, foreground: true },
    },
    {
      name: "suffix foreground",
      args: ["open", "45", "--foreground"],
      expected: { open: true, foreground: true },
    },
  ])("resolves $name for rvw open", async ({ args, expected }) => {
    const runtimeFactory = vi.fn(() => {
      throw new Error("parsing launch options must not initialize a runtime");
    });
    const program = createProgram(runtimeFactory);
    const open = program.commands.find((command) => command.name() === "open")!;
    const launch = vi.fn();
    open.action((_reference: string | undefined, _options: unknown, command: Command) => {
      launch(viewerLaunchOptions(command));
    });

    await program.parseAsync(["node", "rvw", ...args]);

    expect(launch).toHaveBeenCalledExactlyOnceWith(expected);
    expect(runtimeFactory).not.toHaveBeenCalled();
  });

  it("preserves root launch options without a parent command", async () => {
    const program = createProgram(() => {
      throw new Error("parsing launch options must not initialize a runtime");
    });
    program.action(() => undefined);

    await program.parseAsync(["node", "rvw", "--no-open", "--foreground", "--port", "0"]);

    expect(viewerLaunchOptions(program)).toEqual({ open: false, foreground: true, port: 0 });
    expect(viewerLaunchOptions(program)).not.toBe(program.opts());
  });

  it.each<{ name: string; pullRequests: PullRequest[]; args: string[] }>([
    { name: "bare rvw", pullRequests: [pullRequest], args: [] },
    { name: "empty database", pullRequests: [], args: ["--no-open", "--port", "0"] },
    { name: "saved PR", pullRequests: [pullRequest], args: ["--no-open", "--port", "0"] },
  ])("starts the list without a PR lookup and serves $name", async ({ pullRequests, args }) => {
    const openPullRequest = vi.fn().mockRejectedValue(new Error("not a Git repository"));
    const listPullRequests = vi.fn().mockReturnValue({
      pullRequests,
      page: { offset: 0, limit: 50, returned: pullRequests.length, total: pullRequests.length },
    });
    const { runtime, close } = mockRuntime({ openPullRequest, listPullRequests });
    const ready = Promise.withResolvers<string>();
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      const match = /^rvw: (http:\/\/127\.0\.0\.1:\d+\/)\n$/.exec(String(chunk));
      if (match?.[1]) ready.resolve(match[1]);
      return true;
    });
    vi.mocked(openBrowser).mockClear();
    const launching = createProgram(() => runtime).parseAsync(["node", "rvw", ...args]);
    void launching.catch(ready.reject);
    try {
      const url = await ready.promise;
      expect(new URL(url).search).toBe("");
      const response = await fetch(new URL("/api/pull-requests", url));
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ ok: true, pullRequests });
      expect(listPullRequests).toHaveBeenCalledOnce();
      expect(openPullRequest).not.toHaveBeenCalled();
      if (args.includes("--no-open")) expect(openBrowser).not.toHaveBeenCalled();
      else expect(openBrowser).toHaveBeenCalledWith(url);
    } finally {
      process.emit("SIGTERM", "SIGTERM");
      await launching;
    }
    expect(close).toHaveBeenCalledOnce();
  });

  it.each<{ name: string; reference: string | undefined; args: string[] }>([
    {
      name: "implicit PR and suffix launch options",
      reference: undefined,
      args: ["open", "--no-open", "--port", "0"],
    },
    {
      name: "explicit PR and suffix launch options",
      reference: "45",
      args: ["open", "45", "--no-open", "--port", "0"],
    },
    {
      name: "prefix launch options",
      reference: "45",
      args: ["--no-open", "--port", "0", "open", "45"],
    },
    {
      name: "mixed prefix and suffix launch options",
      reference: "45",
      args: ["--no-open", "open", "45", "--port", "0"],
    },
    {
      name: "suffix port overriding prefix port",
      reference: "45",
      args: ["--no-open", "--port", "12345", "open", "45", "--port", "0"],
    },
  ])(
    "keeps rvw open PR resolution when starting a fresh runtime with $name",
    async ({ reference, args }) => {
      const openPullRequest = vi.fn().mockResolvedValue({ pullRequest });
      const listPullRequests = vi.fn().mockReturnValue({
        pullRequests: [pullRequest],
        page: { offset: 0, limit: 50, returned: 1, total: 1 },
      });
      const { runtime, close } = mockRuntime({ openPullRequest, listPullRequests });
      const startServer = vi.spyOn(viewerServer, "startServer");
      const ready = Promise.withResolvers<string>();
      vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
        const match = /^rvw: (http:\/\/127\.0\.0\.1:\d+\/\?pullRequestId=\S+)\n$/.exec(
          String(chunk),
        );
        if (match?.[1]) ready.resolve(match[1]);
        return true;
      });
      vi.mocked(openBrowser).mockClear();
      const launching = createProgram(() => runtime).parseAsync(["node", "rvw", ...args]);
      void launching.catch(ready.reject);
      try {
        const url = await ready.promise;
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(new URL(url).searchParams.get("pullRequestId")).toBe(pullRequest.id);
        expect(startServer).toHaveBeenCalledExactlyOnceWith(
          runtime.service,
          expect.objectContaining({ port: 0 }),
        );
        const response = await fetch(new URL("/api/pull-requests", url));
        expect(response.status).toBe(200);
        await expect(response.json()).resolves.toMatchObject({
          ok: true,
          pullRequests: [pullRequest],
        });
        expect(openPullRequest).toHaveBeenCalledExactlyOnceWith(
          reference,
          process.cwd(),
          expect.any(AbortSignal),
        );
        expect(openBrowser).not.toHaveBeenCalled();
      } finally {
        process.emit("SIGTERM", "SIGTERM");
        await launching;
      }
      expect(close).toHaveBeenCalledOnce();
    },
  );

  it.for<{ name: string; args: string[] }>([
    { name: "bare rvw", args: [] },
    { name: "--no-open", args: ["--no-open"] },
    { name: "explicit port", args: ["--no-open", "--port", "4321"] },
  ])("opens the saved PR list in an existing runtime with $name", async ({ args }, context) => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-cli-list-"));
    const databasePath = path.join(directory, "review.db");
    process.env.RVW_DATABASE_PATH = databasePath;
    process.env.RVW_AGENT_SOCKET_PATH = path.join(directory, "agent.sock");
    let running: Awaited<ReturnType<typeof startRuntimeAgentSocket>>;
    try {
      running = await startRuntimeAgentSocket(databasePath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM") {
        context.skip(true, "Unix sockets are unavailable in this environment");
      }
      throw error;
    }
    const openViewer = vi.fn().mockResolvedValue({
      url: "http://127.0.0.1:4321/",
      origin: "http://127.0.0.1:4321",
      port: 4321,
      pullRequestId: null,
      ownerPid: process.pid,
    });
    running.setHandler({
      service: { database: { filePath: databasePath } } as unknown as RvwService,
      openViewer,
    });
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    vi.mocked(openBrowser).mockClear();
    try {
      await createProgram().parseAsync(["node", "rvw", ...args]);
      expect(openViewer).toHaveBeenCalledWith({
        list: true,
        cwd: process.cwd(),
        requestedPort: args.includes("--port") ? 4321 : 0,
      });
      expect(stdout).toHaveBeenCalledWith("rvw: http://127.0.0.1:4321/\n");
      if (args.includes("--no-open")) expect(openBrowser).not.toHaveBeenCalled();
      else expect(openBrowser).toHaveBeenCalledWith("http://127.0.0.1:4321/");
    } finally {
      await running.close();
    }
  });

  it.for(["45", undefined])(
    "keeps rvw open PR selection when reusing an active runtime: %s",
    async (reference, context) => {
      const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-cli-no-open-"));
      const databasePath = path.join(directory, "review.db");
      process.env.RVW_DATABASE_PATH = databasePath;
      process.env.RVW_AGENT_SOCKET_PATH = path.join(directory, "agent.sock");
      let running: Awaited<ReturnType<typeof startRuntimeAgentSocket>>;
      try {
        running = await startRuntimeAgentSocket(databasePath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EPERM") {
          context.skip(true, "Unix sockets are unavailable in this environment");
        }
        throw error;
      }
      const openViewer = vi.fn().mockResolvedValue({
        url: "http://127.0.0.1:4321/?pullRequestId=pr-45",
        origin: "http://127.0.0.1:4321",
        port: 4321,
        pullRequestId: "pr-45",
        ownerPid: process.pid,
      });
      running.setHandler({
        service: { database: { filePath: databasePath } } as unknown as RvwService,
        openViewer,
      });
      const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
      try {
        await createProgram().parseAsync([
          "node",
          "rvw",
          "open",
          ...(reference === undefined ? [] : [reference]),
          "--no-open",
        ]);
        expect(openViewer).toHaveBeenCalledWith({
          ...(reference === undefined ? {} : { reference }),
          cwd: process.cwd(),
          requestedPort: 0,
        });
        expect(stdout).toHaveBeenCalledWith("rvw: http://127.0.0.1:4321/?pullRequestId=pr-45\n");
      } finally {
        await running.close();
      }
    },
  );

  it.for([
    { name: "rvw open", args: ["open", "45", "--foreground"] },
    { name: "rvw", args: ["--foreground"] },
  ])(
    "makes $name --foreground conflict with an active runtime before Runtime construction",
    async ({ args }, context) => {
      const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-cli-foreground-"));
      const databasePath = path.join(directory, "review.db");
      process.env.RVW_DATABASE_PATH = databasePath;
      process.env.RVW_AGENT_SOCKET_PATH = path.join(directory, "agent.sock");
      let running: Awaited<ReturnType<typeof startRuntimeAgentSocket>>;
      try {
        running = await startRuntimeAgentSocket(databasePath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EPERM") {
          context.skip(true, "Unix sockets are unavailable in this environment");
        }
        throw error;
      }
      running.setHandler({
        service: { database: { filePath: databasePath } } as unknown as RvwService,
        openViewer: vi.fn(),
      });
      try {
        await expect(createProgram().parseAsync(["node", "rvw", ...args])).rejects.toMatchObject({
          code: "PROCESS_FAILED",
        });
      } finally {
        await running.close();
      }
    },
  );
});
