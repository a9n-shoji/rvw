import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { RvwService } from "../../src/application/rvw-service.js";
import type { GitHubArtifact, GitHubArtifactSummary } from "../../src/domain/models.js";
import { RvwDatabase } from "../../src/infrastructure/db/database.js";
import { GitClient } from "../../src/infrastructure/git/git-client.js";
import { GitHubClient, type GitHubPort } from "../../src/infrastructure/github/github-client.js";
import { createApp } from "../../src/server/app.js";
import {
  MAX_GITHUB_ATTACHMENT_BYTES,
  MAX_REPOSITORY_PDF_BYTES,
} from "../../src/shared/constants.js";
import { RvwError } from "../../src/shared/errors.js";
import { fetchArtifactAttachment } from "../../src/web/api.js";
import { createGitRepository, git } from "../fixtures/git-repository.js";

const host = "127.0.0.1:4321";
const origin = `http://${host}`;
const asset = "https://github.com/user-attachments/assets/37948111-1227-4cdb-a76d-dc8eb469ae5c";
const file = "https://github.com/user-attachments/files/123/test%20plan.pdf";
const report: GitHubArtifact = {
  number: 7,
  name: "Report",
  type: "generic",
  body: `# Results\n\n![Evidence](${asset})`,
  creator: "reviewer",
  commitOid: "b".repeat(40),
  updatedAt: "2026-12-18T00:00:00Z",
};

function setup(body = "", repositoryPath = "/repo") {
  const db = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
  onTestFinished(() => db.close());
  const pr = db.upsertPullRequest(
    {
      host: "github.com",
      owner: "acme",
      repository: "review-repo",
      number: 1,
      url: "https://github.com/acme/review-repo/pull/1",
      authorLogin: "reviewer",
      headRepositoryOwner: "acme",
      headRepositoryName: "review-repo",
      title: "Review",
      body,
      baseRefName: "main",
      baseOid: "a".repeat(40),
      headRefName: "feature",
      headOid: "b".repeat(40),
      createdAt: "2026-12-17T00:00:00Z",
      updatedAt: "2026-12-18T00:00:00Z",
      state: "OPEN",
      isDraft: false,
      approvalCount: 0,
    },
    { localRepositoryPath: repositoryPath, gitCommonDir: path.join(repositoryPath, ".git") },
    "a".repeat(40),
  );
  const github = {
    doctor: vi.fn(),
    getPullRequestStatuses: vi.fn(),
    getPullRequest: vi.fn(),
    getAttachment: vi.fn(),
    listPullRequestArtifacts: vi
      .fn<NonNullable<GitHubPort["listPullRequestArtifacts"]>>()
      .mockResolvedValue([report]),
    getArtifactAttachment: vi.fn<NonNullable<GitHubPort["getArtifactAttachment"]>>(),
  };
  const app = createApp(new RvwService(db, new GitClient(), github), {
    security: { expectedHost: host, expectedOrigin: origin },
  });
  const prBase = `${origin}/api/pull-requests/${pr.id}`;
  const base = `${prBase}/artifacts`;
  const pdf = (sourceOid: string, filePath: string, requestOrigin = origin) =>
    app.request(`${prBase}/repository-pdf?${new URLSearchParams({ sourceOid, path: filePath })}`, {
      headers: { host, origin: requestOrigin },
    });
  const get = (path = "") => app.request(base + path, { headers: { host } });
  const post = (path: string, payload = {}, headers: Record<string, string> = {}) =>
    app.request(base + path, {
      method: "POST",
      headers: { host, origin, "content-type": "application/json", ...headers },
      body: JSON.stringify(payload),
    });
  const list = async () => {
    const response = await get();
    expect(response.status).toBe(200);
    const result = (await response.json()) as { artifacts: GitHubArtifactSummary[] };
    for (const item of result.artifacts) expect(item).not.toHaveProperty("body");
    return result.artifacts;
  };
  return { app, db, pr, github, get, post, list, pdf };
}

describe("repository PDF preview", () => {
  it("reads exact Git blobs across commits without consulting the worktree or GitHub", async () => {
    const repository = createGitRepository("rvw-pdf-");
    const { pdf, github } = setup("", repository);
    const name = "資料 [1] #2.PDF";
    const first = Buffer.from("%PDF-1.7\r\n%\x00\xff\r\n", "latin1");
    writeFileSync(path.join(repository, name), first);
    git(repository, "add", "-A");
    git(repository, "commit", "-m", "first");
    const base = git(repository, "rev-parse", "HEAD");
    const second = Buffer.alloc(MAX_REPOSITORY_PDF_BYTES);
    second.write("%PDF-2.0\n");
    writeFileSync(path.join(repository, name), second);
    git(repository, "add", "-A");
    git(repository, "commit", "-m", "second");
    const head = git(repository, "rev-parse", "HEAD");
    writeFileSync(path.join(repository, name), "local edits");

    const response = await pdf(base, name);
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "application/octet-stream",
      "x-content-type-options": "nosniff",
      "x-rvw-preview-type": "application/pdf",
      "cross-origin-resource-policy": "same-origin",
      "content-disposition": "attachment",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, no-store",
    });
    expect(Buffer.from(await response.arrayBuffer())).toEqual(first);
    const current = await pdf(head, name);
    expect(current.status).toBe(200);
    expect(Buffer.from(await current.arrayBuffer()).equals(second)).toBe(true);
    expect(github.getArtifactAttachment).not.toHaveBeenCalled();
    expect(github.getAttachment).not.toHaveBeenCalled();
  });

  it("rejects cross-origin requests, non-commits, invalid paths, links and invalid or oversized PDFs", async () => {
    const repository = createGitRepository("rvw-pdf-validation-");
    const { pdf } = setup("", repository);
    writeFileSync(path.join(repository, "valid.pdf"), "%PDF-1.6\n");
    writeFileSync(path.join(repository, "invalid.pdf"), "<html>not a PDF</html>");
    writeFileSync(path.join(repository, "large.pdf"), Buffer.alloc(MAX_REPOSITORY_PDF_BYTES + 1));
    symlinkSync("valid.pdf", path.join(repository, "link.pdf"));
    mkdirSync(path.join(repository, "folder.pdf"));
    writeFileSync(path.join(repository, "folder.pdf", "file.pdf"), "%PDF-1.6");
    git(repository, "add", "-A");
    git(repository, "commit", "-m", "invalid targets");
    const head = git(repository, "rev-parse", "HEAD");
    expect((await pdf(head, "valid.pdf", "https://evil.test")).status).toBe(403);
    expect((await pdf("HEAD", "valid.pdf")).status).toBe(400);
    expect((await pdf(git(repository, "rev-parse", "HEAD^{tree}"), "valid.pdf")).status).toBe(404);
    for (const invalid of ["../valid.pdf", "/valid.pdf", "README.md"]) {
      expect((await pdf(head, invalid)).status).toBe(400);
    }
    for (const missing of ["missing.pdf", "link.pdf", "folder.pdf", "*.pdf"]) {
      expect((await pdf(head, missing)).status).toBe(404);
    }
    expect((await pdf(head, "invalid.pdf")).status).toBe(415);
    expect((await pdf(head, "large.pdf")).status).toBe(413);
  });
});

describe("GitHub PR artifacts API", () => {
  it("saves a quoted upload selection locally without downloading the attachment again", async () => {
    const { app, db, pr, github, list } = setup(
      "[Log](https://github.com/user-attachments/files/123/build.html)",
    );
    const [upload] = await list();
    const selection = { view: "source", start: 13, quotedText: "  Failed 🧪\n" };
    const target = {
      kind: "github-artifact",
      artifactId: upload!.id,
      sourceDocumentHash: upload!.hash,
      selection,
    };
    const create = (fields: object) =>
      app.request(`${origin}/api/comments`, {
        method: "POST",
        headers: { host, origin, "content-type": "application/json" },
        body: JSON.stringify({
          pullRequestId: pr.id,
          target: { ...target, ...fields },
          body: "What failed?",
        }),
      });
    expect((await create({ selection: { ...selection, start: -1 } })).status).toBe(400);
    expect((await create({ sourceDocumentHash: "f".repeat(64) })).status).toBe(409);
    expect(db.listComments(pr.id)).toEqual([]);
    const created = await create({});
    expect(created.status).toBe(201);
    const stored = { ...target, artifactName: "build.html" };
    expect(await created.json()).toMatchObject({ comment: { target: stored } });
    const fetched = await app.request(`${origin}/api/pull-requests/${pr.id}/comments`, {
      headers: { host },
    });
    expect(await fetched.json()).toMatchObject({ comments: [{ target: stored }] });
    expect(github.getArtifactAttachment).not.toHaveBeenCalled();
  });

  it("limits the viewer to packaged PDF workers and local media blobs", async () => {
    const { get } = setup();
    const response = await get();
    const directives = response.headers.get("content-security-policy")?.split("; ");
    expect(directives).toEqual(
      expect.arrayContaining([
        "worker-src 'self'",
        "media-src blob:",
        "script-src 'self'",
        "connect-src 'self'",
        "frame-ancestors 'none'",
      ]),
    );
  });

  it("serves cached summaries and per-artifact bodies independently of PR sync", async () => {
    const { db, pr, github, get, post, list } = setup();
    const html = {
      ...report,
      number: 8,
      type: "embedded_html",
      body: "<h1>Report</h1>",
      commitOid: null,
    };
    github.listPullRequestArtifacts.mockResolvedValue([report, html]);
    const before = db.getRevisionSnapshot();
    expect(await list()).toEqual([]);
    expect(github.listPullRequestArtifacts).not.toHaveBeenCalled();
    expect((await post("/refresh")).status).toBe(200);
    expect(github.listPullRequestArtifacts).toHaveBeenCalledExactlyOnceWith(pr);
    expect(github.getPullRequest).not.toHaveBeenCalled();
    expect(db.getPullRequest(pr.id)).toEqual(pr);
    const refreshed = db.getRevisionSnapshot();
    expect(refreshed.revisions).toEqual({
      ...before.revisions,
      githubArtifacts: before.revisions.githubArtifacts + 1,
    });
    expect(await list()).toMatchObject([
      { id: "pr-8", name: "Report", type: "embedded_html", commitOid: null },
      {
        id: "pr-7",
        name: "Report",
        type: "generic",
        creator: report.creator,
        commitOid: report.commitOid,
      },
    ]);
    expect(await (await get("/pr-8")).json()).toMatchObject({ artifact: html });

    github.listPullRequestArtifacts.mockResolvedValueOnce([html, report]);
    expect((await post("/refresh")).status).toBe(200);
    expect(db.getRevisionSnapshot()).toEqual(refreshed);

    github.listPullRequestArtifacts.mockRejectedValueOnce(new RvwError("GITHUB_ERROR", "offline"));
    expect(await (await post("/refresh")).json()).toMatchObject({
      ok: false,
      error: { code: "GITHUB_ERROR" },
    });
    expect(db.getRevisionSnapshot()).toEqual(refreshed);
    expect(await (await get("/pr-7")).json()).toMatchObject({ artifact: report });
    expect(await list()).toHaveLength(2);

    github.listPullRequestArtifacts.mockResolvedValueOnce([{ ...report, body: "Corrected" }]);
    expect((await post("/refresh")).status).toBe(200);
    expect(await list()).toHaveLength(1);
    expect((await get("/pr-8")).status).toBe(404);
    expect(await (await get("/pr-7")).json()).toMatchObject({ artifact: { body: "Corrected" } });
    expect(db.getDomainRevisions().githubArtifacts).toBe(refreshed.revisions.githubArtifacts + 1);
    expect((await post("/pr-7/attachment", { url: asset })).status).toBe(400);
    expect(github.getArtifactAttachment).not.toHaveBeenCalled();
  });

  it("prevents a delayed response from overwriting a newer refresh", async () => {
    const { github, get, post } = setup();
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<GitHubArtifact[]>();
    github.listPullRequestArtifacts.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    const first = post("/refresh");
    await started.promise;
    expect((await post("/refresh")).status).toBe(200);
    pending.resolve([]);
    expect((await first).status).toBe(409);
    expect(await (await get("/pr-7")).json()).toMatchObject({ artifact: report });
  });

  it("deduplicates PR body links, skips code samples and serves PDF bytes before artifact refresh", async () => {
    const { list, get, post, github } = setup(
      [
        `[plan](${file})`,
        file,
        `\`${asset}\``,
        `[invalid](${file}?key=ignored)`,
        `[external](https://example.org/redirect/${asset})`,
        `<img src="https://example.org/?next=${asset}">`,
        '<a href="https://github.com.example.org/user-attachments/files/123/test.pdf">external</a>',
        "[invalid](https://github.com/user-attachments/files/123/%2e%2e%2fsecret)",
      ].join("\n\n"),
    );
    const items = await list();
    expect(items).toMatchObject([{ type: "attachment", number: null, name: "test plan.pdf" }]);
    const path = `/${items[0]!.id}`;
    expect(await (await get(path)).json()).toMatchObject({ artifact: { body: file } });
    const content = Buffer.from("%PDF-1.7\n%\xff\xfe", "latin1");
    github.getArtifactAttachment.mockResolvedValue({ content, byteLength: content.length });
    const response = await post(`${path}/attachment`, { url: file });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-rvw-preview-type")).toBe("application/pdf");
    expect(Buffer.from(await response.arrayBuffer())).toEqual(content);
    expect(github.getArtifactAttachment).toHaveBeenCalledExactlyOnceWith(
      file,
      expect.any(AbortSignal),
    );
    expect(github.listPullRequestArtifacts).not.toHaveBeenCalled();

    const oversized = Buffer.alloc(MAX_GITHUB_ATTACHMENT_BYTES + 1);
    content.copy(oversized);
    github.getArtifactAttachment.mockResolvedValueOnce({
      content: oversized,
      byteLength: oversized.byteLength,
    });
    expect((await post(`${path}/attachment`, { url: file })).status).toBe(413);
  });

  it("cancels the running gh download when the viewer aborts an attachment request", async () => {
    const { app, pr, github, post } = setup();
    await post("/refresh");
    const started = Promise.withResolvers<AbortSignal | undefined>();
    const client = new GitHubClient((_command, _args, options) => {
      const signal = options?.signal;
      started.resolve(signal);
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("gh aborted")), { once: true });
      });
    });
    github.getArtifactAttachment.mockImplementation(client.getArtifactAttachment.bind(client));
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set("host", host);
      headers.set("origin", origin);
      return app.request(origin + url, { ...init, headers });
    });
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });

    const controller = new AbortController();
    const download = fetchArtifactAttachment(pr.id, "pr-7", asset, controller.signal);
    const signal = await started.promise;
    expect(signal?.aborted).toBe(false);
    controller.abort();
    expect(signal?.aborted).toBe(true);
    await expect(download).rejects.toThrow("添付ファイルの取得が中断されました。");
  });

  it("checks same-origin and exact membership in the requested artifact before fetching", async () => {
    const { github, post } = setup(`[plan](${file})`);
    github.listPullRequestArtifacts.mockResolvedValue([
      report,
      { ...report, number: 8, body: `[plan](${file})` },
    ]);
    expect((await post("/refresh")).status).toBe(200);
    const path = "/pr-7/attachment";
    for (const url of [
      file,
      asset + "?private",
      asset + "#fragment",
      asset.replace("github.com", "github.com.evil.test"),
      asset.replace("https:", "http:"),
      asset.replace("/assets/", "/other/../assets/"),
      file.replace("test%20plan.pdf", "%2e%2e%2fsecret"),
    ]) {
      expect((await post(path, { url })).status).toBe(400);
    }
    expect((await post("/pr-9/attachment", { url: asset })).status).toBe(404);
    expect((await post(path, { url: asset }, { origin: "https://evil.test" })).status).toBe(403);
    expect((await post(path, { url: asset }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect(github.getArtifactAttachment).not.toHaveBeenCalled();
  });

  it("recognizes GFM attachment boundaries and HTML media without treating code as uploads", async () => {
    const { list, github, post } = setup(
      `See ${file}.\n\n|Image|Result|\n|---|---|\n|${asset}|OK|\n\n<!-- ${file}.zip -->`,
    );
    expect((await list()).map((item) => item.name)).toEqual(["test plan.pdf", "添付ファイル 2"]);
    github.listPullRequestArtifacts.mockResolvedValue([
      { ...report, body: `<video src="${asset}"></video>` },
    ]);
    await post("/refresh");
    const content = Buffer.from("%PDF-1.6");
    github.getArtifactAttachment.mockResolvedValue({ content, byteLength: content.length });
    expect((await post("/pr-7/attachment", { url: asset })).status).toBe(200);
  });

  it("returns inert binary downloads with a separate detected preview type", async () => {
    const { github, post } = setup();
    expect((await post("/refresh")).status).toBe(200);
    for (const [type, content] of [
      ["text/html", Buffer.from("<!doctype html><script>alert(1)</script>")],
      ["image/svg+xml", Buffer.from("<svg onload='alert(1)'/>")],
      ["video/mp4", Buffer.from("\x00\x00\x00\x18ftypisom\x00\x00\x00\x01")],
    ] as const) {
      github.getArtifactAttachment.mockResolvedValueOnce({ content, byteLength: content.length });
      const response = await post("/pr-7/attachment", { url: asset });
      expect(response.status).toBe(200);
      expect(Object.fromEntries(response.headers)).toMatchObject({
        "content-type": "application/octet-stream",
        "x-content-type-options": "nosniff",
        "x-rvw-preview-type": type,
        "cross-origin-resource-policy": "same-origin",
        "content-disposition": "attachment",
        "content-security-policy": "default-src 'none'; sandbox",
        "cache-control": "private, no-store",
      });
      expect(Buffer.from(await response.arrayBuffer())).toEqual(content);
    }
    github.getArtifactAttachment.mockResolvedValueOnce({
      content: Buffer.from([0, 1, 2]),
      byteLength: 3,
    });
    expect((await post("/pr-7/attachment", { url: asset })).status).toBe(415);
  });
});
