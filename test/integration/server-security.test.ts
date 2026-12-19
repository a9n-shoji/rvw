import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ReviewComment } from "../../src/domain/models.js";
import { describe, expect, it, vi } from "vitest";
import { RvwService } from "../../src/application/rvw-service.js";
import { RvwDatabase } from "../../src/infrastructure/db/database.js";
import { GitClient } from "../../src/infrastructure/git/git-client.js";
import type { GitHubPort } from "../../src/infrastructure/github/github-client.js";
import { createApp } from "../../src/server/app.js";
import { MAX_HTTP_BODY_BYTES } from "../../src/shared/constants.js";
import { startServer } from "../../src/server/start-server.js";
import { RvwError } from "../../src/shared/errors.js";
import { createGitRepository, git } from "../fixtures/git-repository.js";

const github: GitHubPort = {
  doctor() {
    return Promise.resolve({ version: "fake", authenticated: true });
  },
  getPullRequest() {
    return Promise.reject(new Error("not used"));
  },
  getPullRequestStatuses() {
    return Promise.reject(new Error("not used"));
  },
  getAttachment() {
    return Promise.reject(new Error("not used"));
  },
};

const attachmentUrl =
  "https://github.com/user-attachments/assets/37948111-1227-4cdb-a76d-dc8eb469ae5c";
const png = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1,
  0, 0, 0, 1, 8, 6, 0, 0, 0, 0, 0, 0, 0,
]);

function registerPullRequest(
  database: RvwDatabase,
  options: {
    owner?: string;
    number?: number;
    state?: "OPEN" | "CLOSED";
    updatedAt?: string;
  } = {},
): string {
  const owner = options.owner ?? "acme";
  const number = options.number ?? 7;
  return database.upsertPullRequest(
    {
      host: "github.com",
      owner,
      repository: "review-repo",
      number,
      url: `https://github.com/${owner}/review-repo/pull/${number}`,
      authorLogin: "reviewer",
      headRepositoryOwner: owner,
      headRepositoryName: "review-repo",
      title: "Review",
      body: "Body",
      baseRefName: "main",
      baseOid: "a".repeat(40),
      headRefName: "feature",
      headOid: "b".repeat(40),
      createdAt: "2026-08-20T00:00:00.000Z",
      updatedAt: options.updatedAt ?? "2026-08-21T00:00:00.000Z",
      state: options.state ?? "OPEN",
      isDraft: false,
      approvalCount: 2,
    },
    {
      localRepositoryPath: owner === "acme" ? "/repo" : `/${owner}`,
      gitCommonDir: owner === "acme" ? "/repo/.git" : `/${owner}/.git`,
    },
    "a".repeat(40),
  ).id;
}

describe("local HTTP security", () => {
  it("sets browser defenses on successful and rejected requests", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    try {
      const app = createApp(new RvwService(database, new GitClient(), github), {
        security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
      });
      for (const host of ["127.0.0.1:4321", "evil.example"]) {
        const response = await app.request("http://127.0.0.1:4321/api/preferences/theme", {
          headers: { host },
        });
        expect(response.status).toBe(host === "evil.example" ? 403 : 200);
        expect(response.headers.get("x-frame-options")).toBe("DENY");
        expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
        expect(response.headers.get("content-security-policy")).toContain("connect-src 'self'");
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      }
    } finally {
      database.close();
    }
  });

  it("rejects oversized declared and streamed bodies before parsing or writing", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    try {
      const app = createApp(new RvwService(database, new GitClient(), github), {
        security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
      });
      const original = database.getThemePreference();
      for (const declared of [true, false]) {
        const response = await app.request("http://127.0.0.1:4321/api/preferences/theme", {
          method: "POST",
          headers: {
            host: "127.0.0.1:4321",
            "content-type": "application/json",
            ...(declared ? { "content-length": String(MAX_HTTP_BODY_BYTES + 1) } : {}),
          },
          body: declared ? "{" : " ".repeat(MAX_HTTP_BODY_BYTES + 1),
        });
        expect(response.status).toBe(413);
        expect(await response.json()).toMatchObject({
          ok: false,
          error: { code: "INVALID_INPUT" },
        });
        expect(database.getThemePreference()).toBe(original);
      }
      const body = JSON.stringify({ themePreference: "dark" });
      const accepted = await app.request("http://127.0.0.1:4321/api/preferences/theme", {
        method: "POST",
        headers: { host: "127.0.0.1:4321", "content-type": "application/json" },
        body: body.padEnd(MAX_HTTP_BODY_BYTES),
      });
      expect(accepted.status).toBe(200);
      expect(database.getThemePreference()).toBe("dark");
    } finally {
      database.close();
    }
  });

  it("accepts human per-post grants, rejects cross-origin grants, and keeps agent replies unprivileged", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const pullRequestId = registerPullRequest(database);
    const service = new RvwService(database, new GitClient(), github);
    const app = createApp(service, {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    const headers = {
      host: "127.0.0.1:4321",
      origin: "http://127.0.0.1:4321",
      "content-type": "application/json",
    };
    const created = await app.request("http://127.0.0.1:4321/api/comments", {
      method: "POST",
      headers,
      body: JSON.stringify({
        pullRequestId,
        target: { kind: "pull-request" },
        body: "Explain this choice",
        allowChanges: true,
      }),
    });
    expect(created.status).toBe(201);
    const { comment } = (await created.json()) as { comment: ReviewComment };
    expect(comment.posts[0]!.allowChanges).toBe(true);
    await expect(
      service.replyToComment(comment.id, {
        body: "Answer",
        allowChanges: true,
        lastModifiedBy: "agent",
      }),
    ).rejects.toThrow("変更許可は人間のUI操作でのみ設定できます");
    expect(
      (await service.replyToComment(comment.id, { body: "Answer", lastModifiedBy: "agent" }))
        .allowChanges,
    ).toBe(false);
    const url = `http://127.0.0.1:4321/api/comments/${comment.id}/posts/${comment.posts[0]!.id}/permission`;
    const denied = await app.request(url, {
      method: "PATCH",
      headers: { ...headers, origin: "https://evil.example" },
      body: JSON.stringify({ allowChanges: false }),
    });
    expect(denied.status).toBe(403);
    expect(database.getComment(comment.id)?.posts[0]?.allowChanges).toBe(true);
    const revoked = await app.request(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ allowChanges: false }),
    });
    expect(revoked.status).toBe(200);
    expect(
      ((await revoked.json()) as { comment: ReviewComment }).comment.posts[0]!.allowChanges,
    ).toBe(false);
    database.close();
  });

  it("serves only PR-owned, hash-matching bundled assets with restrictive headers", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const service = new RvwService(database, new GitClient(), github);
    const pr = registerPullRequest(database);
    const otherPr = registerPullRequest(database, { owner: "other", number: 8 });
    const walkthrough = database.createWalkthrough({
      pullRequestId: pr,
      sourceOid: "b".repeat(40),
      title: "Artifact",
      body: "Body",
      diagramBindings: {},
      references: [],
      assets: [{ path: "pixel.png", mediaType: "image/png", base64: png.toString("base64") }],
    });
    const hash = walkthrough.assets![0]!.sha256;
    const app = createApp(service, {
      security: { expectedOrigin: "http://127.0.0.1:4321", expectedHost: "127.0.0.1:4321" },
    });
    const url = `http://127.0.0.1:4321/api/pull-requests/${pr}/walkthroughs/${walkthrough.id}/asset?path=pixel.png&sha256=${hash}`;
    const response = await app.request(url, { headers: { host: "127.0.0.1:4321" } });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(png));
    expect(
      (await app.request(url.replace(hash, "stale"), { headers: { host: "127.0.0.1:4321" } }))
        .status,
    ).toBe(404);
    expect(
      (await app.request(url.replace(pr, otherPr), { headers: { host: "127.0.0.1:4321" } })).status,
    ).toBe(404);
    expect(
      (await app.request(url, { headers: { host: "127.0.0.1:4321", origin: "https://evil.test" } }))
        .status,
    ).toBe(403);
    database.close();
  });

  it("resolves a code reference placement through the local API", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const service = new RvwService(database, new GitClient(), github);
    const placement = {
      outdated: false as const,
      range: { startLine: 8, endLine: 9 },
      path: "src/renamed.ts",
    };
    const placeCodeReference = vi
      .spyOn(service, "placeCodeReferenceAtCommit")
      .mockResolvedValue(placement);
    const app = createApp(service, {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    const pullRequestId = "11111111-1111-4111-8111-111111111111";
    const sourceOid = "a".repeat(40);
    const destinationOid = "b".repeat(40);
    const reference = {
      id: "stable-range",
      label: "Stable range",
      path: "src/original.ts",
      startLine: 7,
      endLine: 8,
      description: null,
    };

    const response = await app.request(
      `http://127.0.0.1:4321/api/pull-requests/${pullRequestId}/code-reference-placement`,
      {
        method: "POST",
        headers: {
          host: "127.0.0.1:4321",
          origin: "http://127.0.0.1:4321",
          "content-type": "application/json",
        },
        body: JSON.stringify({ sourceOid, destinationOid, reference }),
      },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, placement });
    expect(placeCodeReference).toHaveBeenCalledWith(
      pullRequestId,
      sourceOid,
      reference,
      destinationOid,
    );
    database.close();
  });

  it("indexes cross-PR conversations from SQLite with whole-group limits, literal reply search, and stable post order", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const first = registerPullRequest(database);
    const second = registerPullRequest(database, { owner: "another", number: 8 });
    const closed = registerPullRequest(database, { owner: "closed", number: 9, state: "CLOSED" });
    const app = createApp(new RvwService(database, new GitClient(), github), {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    const read = async (query: string) => {
      const response = await app.request(`http://127.0.0.1:4321/api/comment-feed?${query}`, {
        headers: { host: "127.0.0.1:4321" },
      });
      expect(response.status).toBe(200);
      return (await response.json()) as import("../../src/domain/models.js").CommentFeedIndex;
    };
    vi.useFakeTimers();
    try {
      const create = (pullRequestId: string, body: string) =>
        database.createComment({
          pullRequestId,
          createdHeadOid: "b".repeat(40),
          target: { kind: "pull-request" },
          body,
        });
      vi.setSystemTime(new Date("2026-10-01T00:00:00Z"));
      const a = create(first, "First root");
      const b = create(first, "Second root");
      vi.setSystemTime(new Date("2026-10-02T00:00:00Z"));
      create(second, "Another repository");
      create(closed, "Closed PR");
      vi.setSystemTime(new Date("2026-10-03T00:00:00Z"));
      database.insertReply(a.id, { body: "Literal 100%_MATCH reply" });
      const limited = await read("limit=1");
      expect(limited.totalGroups).toBe(2);
      expect(limited.totalComments).toBe(3);
      expect(limited.groups).toHaveLength(1);
      expect(limited.groups[0]?.pullRequest.id).toBe(first);
      expect(limited.groups[0]?.commentIds).toEqual([a.id, b.id]);
      expect(limited.pullRequests).toHaveLength(3);
      expect(JSON.stringify(limited)).not.toContain("createdHeadOid");
      expect((await read("search=100%25_match")).groups[0]?.commentIds).toEqual([a.id]);
      expect((await read("search=%25not-a-wildcard")).groups).toEqual([]);
      expect((await read("repository=another%2Freview-repo")).groups[0]?.pullRequest.id).toBe(
        second,
      );
      expect((await read(`pullRequestId=${closed}&hideClosedOrMerged=false`)).totalGroups).toBe(1);
      vi.setSystemTime(new Date("2026-10-04T00:00:00Z"));
      database.setCommentResolved(b.id, true);
      expect((await read("status=all&limit=1")).groups[0]?.commentIds).toEqual([a.id, b.id]);
      expect((await read("status=resolved")).groups[0]?.commentIds).toEqual([b.id]);
      expect((await read("hideClosedOrMerged=false")).totalGroups).toBe(3);
      for (const invalid of [
        "limit=0",
        "limit=1001",
        "status=invalid",
        "pullRequestId=invalid",
        "hideClosedOrMerged=maybe",
      ]) {
        const response = await app.request(`http://127.0.0.1:4321/api/comment-feed?${invalid}`, {
          headers: { host: "127.0.0.1:4321" },
        });
        expect(response.status).toBe(400);
      }
    } finally {
      vi.useRealTimers();
      database.close();
    }
  });

  it("preserves single-placement error semantics when a comment source commit is missing", async () => {
    const repository = createGitRepository("rvw-single-placement-");
    const headOid = git(repository, "rev-parse", "HEAD");
    const gitClient = new GitClient();
    const repositoryContext = await gitClient.repositoryContext(repository);
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const pullRequest = database.upsertPullRequest(
      {
        host: "github.com",
        owner: "acme",
        repository: "review-repo",
        number: 7,
        url: "https://github.com/acme/review-repo/pull/7",
        authorLogin: "reviewer",
        headRepositoryOwner: "acme",
        headRepositoryName: "review-repo",
        title: "Review",
        body: "Body",
        baseRefName: "main",
        baseOid: headOid,
        headRefName: "feature",
        headOid,
        createdAt: "2026-08-20T00:00:00.000Z",
        updatedAt: "2026-08-21T00:00:00.000Z",
        state: "OPEN",
        isDraft: false,
        approvalCount: 2,
      },
      {
        localRepositoryPath: repositoryContext.worktreePath,
        gitCommonDir: repositoryContext.gitCommonDir,
      },
      headOid,
    );
    const comment = database.createComment({
      pullRequestId: pullRequest.id,
      createdHeadOid: headOid,
      target: {
        kind: "document",
        documentKind: "repository-file",
        sourceOid: "f".repeat(40),
        path: "README.md",
        startLine: 1,
        endLine: 1,
      },
      body: "Unavailable source",
    });
    const app = createApp(new RvwService(database, gitClient, github), {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });

    const response = await app.request(
      `http://127.0.0.1:4321/api/comments/${comment.id}/placement?pullRequestId=${pullRequest.id}&kind=commit&oid=${headOid}`,
      { headers: { host: "127.0.0.1:4321" } },
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "COMMIT_NOT_FOUND" } });
    database.close();
  });

  it("returns a bounded SQLite-only Pull Request summary page", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const pullRequestId = registerPullRequest(database);
    const closedPullRequestId = registerPullRequest(database, {
      owner: "closed",
      number: 8,
      state: "CLOSED",
      updatedAt: "2026-08-22T00:00:00.000Z",
    });
    const app = createApp(new RvwService(database, new GitClient(), github), {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    const headers = { host: "127.0.0.1:4321" };

    const response = await app.request("http://127.0.0.1:4321/api/pull-requests?offset=0&limit=1", {
      headers,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      items: [
        {
          pullRequestId,
          owner: "acme",
          repository: "review-repo",
          number: 7,
          title: "Review",
          githubCreatedAt: "2026-08-20T00:00:00.000Z",
          githubUpdatedAt: "2026-08-21T00:00:00.000Z",
          unresolvedCommentCount: 0,
          resolvedCommentCount: 0,
          walkthroughCount: 0,
        },
      ],
      pagination: {
        offset: 0,
        limit: 1,
        returned: 1,
        total: 1,
        hasMore: false,
        nextOffset: null,
      },
    });

    const allResponse = await app.request(
      "http://127.0.0.1:4321/api/pull-requests?offset=0&limit=2&hideClosedOrMerged=false",
      { headers },
    );
    expect(allResponse.status).toBe(200);
    expect(await allResponse.json()).toMatchObject({
      items: [
        { pullRequestId: closedPullRequestId, githubState: "CLOSED" },
        { pullRequestId, githubState: "OPEN" },
      ],
      pagination: { returned: 2, total: 2, hasMore: false },
    });

    const invalid = await app.request(
      "http://127.0.0.1:4321/api/pull-requests?offset=-1&limit=101",
      { headers },
    );
    expect(invalid.status).toBe(400);
    const invalidFilter = await app.request(
      "http://127.0.0.1:4321/api/pull-requests?hideClosedOrMerged=maybe",
      { headers },
    );
    expect(invalidFilter.status).toBe(400);
    database.close();
  });

  it("refreshes saved Pull Request statuses through an explicit write request", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const pullRequestId = registerPullRequest(database);
    const statusGithub: GitHubPort = {
      ...github,
      getPullRequestStatuses(references) {
        return Promise.resolve(
          references.map(() => ({
            status: "fulfilled" as const,
            value: { state: "MERGED" as const, isDraft: false, approvalCount: 3 },
          })),
        );
      },
    };
    const app = createApp(new RvwService(database, new GitClient(), statusGithub), {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    const response = await app.request("http://127.0.0.1:4321/api/pull-requests/refresh-statuses", {
      method: "POST",
      headers: {
        host: "127.0.0.1:4321",
        origin: "http://127.0.0.1:4321",
        "content-type": "application/json",
      },
      body: "{}",
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      attempted: 1,
      updated: 1,
      failures: [],
    });
    expect(database.getPullRequest(pullRequestId)).toMatchObject({
      githubState: "MERGED",
      githubIsDraft: false,
      githubApprovalCount: 3,
      latestTitle: "Review",
    });
    database.close();
  });

  it("marks viewer comment writes as human", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const pullRequestId = registerPullRequest(database);
    const app = createApp(new RvwService(database, new GitClient(), github), {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    const headers = {
      host: "127.0.0.1:4321",
      origin: "http://127.0.0.1:4321",
      "content-type": "application/json",
    };

    const createdResponse = await app.request("http://127.0.0.1:4321/api/comments", {
      method: "POST",
      headers,
      body: JSON.stringify({
        pullRequestId,
        target: { kind: "pull-request" },
        body: "Human root",
        authorLabel: "You",
      }),
    });
    expect(createdResponse.status).toBe(201);
    const created = (await createdResponse.json()) as {
      comment: { id: string; posts: Array<{ lastModifiedBy: string | null }> };
    };
    expect(created.comment.posts[0]?.lastModifiedBy).toBe("human");

    const replyResponse = await app.request(
      `http://127.0.0.1:4321/api/comments/${created.comment.id}/posts`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({ body: "Human reply", authorLabel: "You" }),
      },
    );
    expect(replyResponse.status).toBe(201);
    const reply = (await replyResponse.json()) as {
      post: { id: string; lastModifiedBy: string | null };
    };
    expect(reply.post.lastModifiedBy).toBe("human");

    const editResponse = await app.request(
      `http://127.0.0.1:4321/api/comments/${created.comment.id}/posts/${reply.post.id}`,
      { method: "PATCH", headers, body: JSON.stringify({ body: "Human edit" }) },
    );
    expect(editResponse.status).toBe(200);
    expect(await editResponse.json()).toMatchObject({ post: { lastModifiedBy: "human" } });
    database.close();
  });

  it("reads and writes a validated user-wide theme preference", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const app = createApp(new RvwService(database, new GitClient(), github), {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    const requestHeaders = {
      host: "127.0.0.1:4321",
      origin: "http://127.0.0.1:4321",
      "content-type": "application/json",
    };

    const initial = await app.request("http://127.0.0.1:4321/api/preferences/theme", {
      headers: { host: "127.0.0.1:4321" },
    });
    expect(initial.status).toBe(200);
    expect(await initial.json()).toMatchObject({ ok: true, themePreference: "system" });

    const updated = await app.request("http://127.0.0.1:4321/api/preferences/theme", {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify({ themePreference: "dark" }),
    });
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ ok: true, themePreference: "dark" });
    expect(database.getThemePreference()).toBe("dark");
    expect(database.getChangeSequence()).toBe(0);

    const invalid = await app.request("http://127.0.0.1:4321/api/preferences/theme", {
      method: "POST",
      headers: requestHeaders,
      body: JSON.stringify({ themePreference: "sepia" }),
    });
    expect(invalid.status).toBe(400);
    expect(database.getThemePreference()).toBe("dark");
    database.close();
  });

  it("rejects unexpected Host, cross-origin writes, and non-JSON writes without CORS", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const app = createApp(new RvwService(database, new GitClient(), github), {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });

    const badHost = await app.request("http://127.0.0.1:4321/api/meta/change-sequence", {
      headers: { host: "evil.example" },
    });
    expect(badHost.status).toBe(403);

    const wrongType = await app.request("http://127.0.0.1:4321/api/pull-requests/id/refresh", {
      method: "POST",
      headers: { host: "127.0.0.1:4321", "content-type": "text/plain" },
      body: "{}",
    });
    expect(wrongType.status).toBe(415);

    const wrongOrigin = await app.request("http://127.0.0.1:4321/api/pull-requests/id/refresh", {
      method: "POST",
      headers: {
        host: "127.0.0.1:4321",
        origin: "https://evil.example",
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(wrongOrigin.status).toBe(403);

    const allowed = await app.request("http://127.0.0.1:4321/api/meta/change-sequence", {
      headers: { host: "127.0.0.1:4321" },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get("access-control-allow-origin")).toBeNull();

    const invalidSearchOption = await app.request(
      `http://127.0.0.1:4321/api/pull-requests/id/search?oid=${"a".repeat(40)}&q=test&matchCase=maybe`,
      { headers: { host: "127.0.0.1:4321" } },
    );
    expect(invalidSearchOption.status).toBe(400);

    const initializing = createApp(new RvwService(database, new GitClient(), github), {
      security: { expectedHost: null, expectedOrigin: null },
    });
    const beforeBinding = await initializing.request("http://127.0.0.1/api/meta/change-sequence", {
      headers: { host: "127.0.0.1" },
    });
    expect(beforeBinding.status).toBe(403);
    database.close();
  });

  it("sandboxes same-origin SVG Markdown assets", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const service = new RvwService(database, new GitClient(), github);
    const content = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>window.parent.pwned = true</script></svg>',
    );
    vi.spyOn(service, "getRepositoryAsset").mockResolvedValue({
      content,
      oid: "b".repeat(40),
      byteLength: content.byteLength,
    });
    const app = createApp(service, {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });

    const response = await app.request(
      `http://127.0.0.1:4321/api/pull-requests/id/markdown-asset?sourceOid=${"a".repeat(40)}&path=diagram.svg`,
      { headers: { host: "127.0.0.1:4321" } },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox",
    );
    database.close();
  });

  it("proxies only validated same-origin GitHub attachment requests", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const pullRequestId = registerPullRequest(database);
    const requestedUrls: string[] = [];
    let attachmentContent = png;
    let attachmentError: RvwError | null = null;
    const attachmentGithub: GitHubPort = {
      ...github,
      getAttachment(url) {
        requestedUrls.push(url);
        if (attachmentError) return Promise.reject(attachmentError);
        return Promise.resolve({
          content: attachmentContent,
          byteLength: attachmentContent.byteLength,
        });
      },
    };
    const app = createApp(new RvwService(database, new GitClient(), attachmentGithub), {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    const headers = { host: "127.0.0.1:4321", "sec-fetch-site": "same-origin" };
    const endpoint = `http://127.0.0.1:4321/api/pull-requests/${pullRequestId}/github-attachment?url=${encodeURIComponent(attachmentUrl)}`;

    const response = await app.request(endpoint, { headers });
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-disposition")).toBe("inline");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(requestedUrls).toEqual([attachmentUrl]);

    for (const fetchSite of ["same-site", "cross-site"]) {
      const blocked = await app.request(endpoint, {
        headers: { host: "127.0.0.1:4321", "sec-fetch-site": fetchSite },
      });
      expect(blocked.status).toBe(403);
    }
    const badOrigin = await app.request(endpoint, {
      headers: { host: "127.0.0.1:4321", origin: "https://evil.example" },
    });
    expect(badOrigin.status).toBe(403);
    expect(requestedUrls).toHaveLength(1);

    const invalid = await app.request(
      `http://127.0.0.1:4321/api/pull-requests/${pullRequestId}/github-attachment?url=${encodeURIComponent("https://github.com.evil.example/user-attachments/assets/37948111-1227-4cdb-a76d-dc8eb469ae5c")}`,
      { headers },
    );
    expect(invalid.status).toBe(400);
    expect(requestedUrls).toHaveLength(1);

    attachmentContent = Buffer.from(
      '<?xml version="1.0"?><!-- generated --><svg xmlns="http://www.w3.org/2000/svg"></svg>',
    );
    const svg = await app.request(endpoint, { headers });
    expect(svg.status).toBe(200);
    expect(svg.headers.get("content-type")).toBe("image/svg+xml; charset=utf-8");
    expect(svg.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(svg.headers.get("content-security-policy")).toContain("sandbox");

    attachmentContent = Buffer.from('{"message":"Not Found"}');
    const unknown = await app.request(endpoint, { headers });
    expect(unknown.status).toBe(415);
    expect((await unknown.json()) as object).toMatchObject({
      error: { code: "UNSUPPORTED_IMAGE" },
    });

    attachmentError = new RvwError(
      "FILE_TOO_LARGE",
      "GitHub attachmentは10 MiB以下にしてください。",
      { status: 413 },
    );
    const tooLarge = await app.request(endpoint, { headers });
    expect(tooLarge.status).toBe(413);

    const missing = await app.request(
      `http://127.0.0.1:4321/api/pull-requests/missing/github-attachment?url=${encodeURIComponent(attachmentUrl)}`,
      { headers },
    );
    expect(missing.status).toBe(404);
    expect(requestedUrls).toHaveLength(4);
    database.close();
  });

  it("rejects non-image repository assets and supports metadata HEAD checks", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const service = new RvwService(database, new GitClient(), github);
    const asset = { content: png, oid: "b".repeat(40), byteLength: png.byteLength };
    const repositoryAssetMock = vi.spyOn(service, "getRepositoryAsset").mockResolvedValue(asset);
    const app = createApp(service, {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    const url = `http://127.0.0.1:4321/api/pull-requests/id/markdown-asset?sourceOid=${"a".repeat(40)}&path=asset.png`;

    const head = await app.request(url, { method: "HEAD", headers: { host: "127.0.0.1:4321" } });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("image/png");
    expect(head.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(await head.text()).toBe("");

    repositoryAssetMock.mockResolvedValue({
      content: Buffer.from("<html>not an image</html>"),
      oid: "b".repeat(40),
      byteLength: 25,
    });
    const invalid = await app.request(url, { headers: { host: "127.0.0.1:4321" } });
    expect(invalid.status).toBe(415);
    database.close();
  });

  it("returns the revision snapshot without viewer registration or lease headers", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const app = createApp(new RvwService(database, new GitClient(), github), {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    try {
      const expected = { ok: true, ...database.getRevisionSnapshot() };
      const response = await app.request("http://127.0.0.1:4321/api/meta/change-sequence", {
        headers: { host: "127.0.0.1:4321" },
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(expected);

      const legacyHeaders = await app.request("http://127.0.0.1:4321/api/meta/change-sequence", {
        headers: {
          host: "127.0.0.1:4321",
          "x-rvw-viewer-id": "ignored",
          "x-rvw-viewer-open-lease": "ignored",
        },
      });
      expect(legacyHeaders.status).toBe(200);
      expect(await legacyHeaders.json()).toEqual(expected);
    } finally {
      database.close();
    }
  });

  it("returns JSON 404s for removed API routes while preserving viewer navigation", async () => {
    const staticDirectory = mkdtempSync(path.join(os.tmpdir(), "rvw-static-"));
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    try {
      writeFileSync(path.join(staticDirectory, "index.html"), "<main>Viewer</main>");
      const id = registerPullRequest(database);
      const host = "127.0.0.1:4321";
      const origin = `http://${host}`;
      const app = createApp(new RvwService(database, new GitClient(), github), {
        security: { expectedHost: host, expectedOrigin: origin },
        staticDirectory,
      });
      const get = (route: string) => app.request(`${origin}${route}`, { headers: { host } });
      const api = `/api/pull-requests/${id}`;
      for (const route of [
        "structures",
        "structures/example",
        "structures/example/anchors/resolve",
        "structure-reference-index",
        "structure-references",
      ]) {
        const response = await get(`${api}/${route}`);
        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
      }
      const removal = await app.request(`${origin}${api}/structures/example`, {
        method: "DELETE",
        headers: { host, "content-type": "application/json" },
        body: "{}",
      });
      expect(removal.status).toBe(404);
      expect(await removal.json()).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

      expect(await (await get(`${api}/walkthroughs`)).json()).toEqual({
        ok: true,
        walkthroughs: [],
      });
      expect(await (await get(`/pull-requests/${id}`)).text()).toBe("<main>Viewer</main>");
    } finally {
      database.close();
      rmSync(staticDirectory, { recursive: true, force: true });
    }
  });

  it("does not expose viewer release or runtime stop over HTTP", async () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const running = await startServer(new RvwService(database, new GitClient(), github));
    try {
      for (const route of [
        "/api/meta/viewers/release",
        "/api/runtime/stop",
        "/api/meta/runtime/stop",
      ]) {
        const response = await fetch(`${running.origin}${route}`, {
          method: "POST",
          headers: { origin: running.origin, "content-type": "application/json" },
          body: JSON.stringify({ viewerId: "44444444-4444-4444-8444-444444444444" }),
        });
        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });

        const poll = await fetch(`${running.origin}/api/meta/change-sequence`);
        expect(poll.status).toBe(200);
        expect(await poll.json()).toEqual({ ok: true, ...database.getRevisionSnapshot() });
      }
    } finally {
      await running.close();
      database.close();
    }
  });
});

describe("Pull Request archive API", () => {
  it("validates writes and exposes persistent archive filtering without GitHub or Git access", async () => {
    const database = new RvwDatabase({ filePath: ":memory:" });
    const id = registerPullRequest(database);
    const app = createApp(new RvwService(database, new GitClient(), github), {
      security: { expectedHost: "127.0.0.1:4321", expectedOrigin: "http://127.0.0.1:4321" },
    });
    const base = "http://127.0.0.1:4321";
    const headers = { host: "127.0.0.1:4321", origin: base, "content-type": "application/json" };
    const write = (body: unknown, target = id, origin = base) =>
      app.request(`${base}/api/pull-requests/${target}/archive`, {
        method: "PATCH",
        headers: { ...headers, origin },
        body: JSON.stringify(body),
      });
    expect((await write({ archived: true }, id, "https://evil.example")).status).toBe(403);
    expect((await write({ archived: "true" })).status).toBe(400);
    expect((await write({ archived: true }, "missing")).status).toBe(404);
    expect((await write({ archived: true })).status).toBe(200);
    const sequence = database.getChangeSequence();
    expect((await write({ archived: true })).status).toBe(200);
    expect(database.getChangeSequence()).toBe(sequence);
    expect(
      await (await app.request(`${base}/api/pull-requests`, { headers })).json(),
    ).toMatchObject({ items: [], pagination: { total: 0 } });
    expect(
      await (await app.request(`${base}/api/pull-requests?hideArchived=false`, { headers })).json(),
    ).toMatchObject({ items: [{ pullRequestId: id, archivedAt: expect.any(String) as unknown }] });
    expect(
      (await app.request(`${base}/api/pull-requests?hideArchived=invalid`, { headers })).status,
    ).toBe(400);
    expect((await write({ archived: false })).status).toBe(200);
    expect(database.getPullRequest(id)?.archivedAt).toBeNull();
    database.close();
  });
});
