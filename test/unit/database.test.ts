import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { githubArtifactDetail } from "../../src/domain/github-artifact.js";
import { RvwDatabase } from "../../src/infrastructure/db/database.js";

function openDatabaseInChildProcess(
  filePath: string,
  migrationsDirectory: string,
  startAt: number,
): Promise<void> {
  const databaseModuleUrl = pathToFileURL(path.resolve("src/infrastructure/db/database.ts")).href;
  const script = `
    import { RvwDatabase } from ${JSON.stringify(databaseModuleUrl)};
    const [filePath, migrationsDirectory, rawStartAt] = process.argv.slice(1);
    const delay = Math.max(0, Number(rawStartAt) - Date.now());
    await new Promise((resolve) => setTimeout(resolve, delay));
    const database = new RvwDatabase({ filePath, migrationsDirectory });
    database.close();
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "--eval",
        script,
        filePath,
        migrationsDirectory,
        String(startAt),
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`child database open failed (${String(code)}): ${stderr}`));
    });
  });
}

const github = {
  host: "github.com" as const,
  owner: "acme",
  repository: "review-repo",
  number: 7,
  url: "https://github.com/acme/review-repo/pull/7",
  authorLogin: "review-author",
  headRepositoryOwner: "acme",
  headRepositoryName: "review-repo",
  title: "Review me",
  body: "Body",
  baseRefName: "main",
  baseOid: "a".repeat(40),
  headRefName: "feature",
  headOid: "b".repeat(40),
  createdAt: "2026-08-07T00:00:00.000Z",
  updatedAt: "2026-08-08T00:00:00.000Z",
  state: "OPEN" as const,
  isDraft: false,
  approvalCount: 2,
};

// Build pre-permission rows with the historical schema, not today's create API.
function legacyComment(
  filePath: string,
  input: {
    pullRequestId: string;
    createdHeadOid: string;
    body: string;
    target: { kind: string; walkthroughId?: string; [key: string]: unknown };
  },
) {
  const raw = new DatabaseSync(filePath);
  const id = randomUUID();
  const now = new Date().toISOString();
  raw
    .prepare(
      "INSERT INTO comments(id, pull_request_id, created_head_oid, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    )
    .run(id, input.pullRequestId, input.createdHeadOid, now, now);
  raw
    .prepare(
      "INSERT INTO comment_targets(comment_id, target_kind, walkthrough_id) VALUES (?, ?, ?)",
    )
    .run(
      id,
      input.target.kind === "walkthrough" ? "walkthrough" : "pull_request",
      input.target.walkthroughId ?? null,
    );
  raw
    .prepare(
      "INSERT INTO comment_posts(id, comment_id, body, is_root, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
    )
    .run(randomUUID(), id, input.body, now, now);
  raw.close();
  return { id };
}

describe("RvwDatabase", () => {
  it("refuses to apply migrations when two files share a version", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-duplicate-migration-"));
    const migrationsDirectory = path.join(directory, "migrations");
    mkdirSync(migrationsDirectory);
    const sql = `CREATE TABLE schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO app_meta(key, value) VALUES ('change_sequence', '0');
    `;
    writeFileSync(path.join(migrationsDirectory, "001_first.sql"), sql);
    writeFileSync(
      path.join(migrationsDirectory, "001_second.sql"),
      "CREATE TABLE skipped_by_duplicate(id INTEGER);",
    );

    expect(() => new RvwDatabase({ filePath: ":memory:", migrationsDirectory })).toThrow(
      expect.objectContaining({
        code: "DATABASE_ERROR",
        message: "DB migration version 1 が重複しています。",
      }),
    );
  });

  it("migrates old posts without granting permission and preserves durable event positions", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-permission-migration-"));
    const filePath = path.join(directory, "rvw.db");
    const migrationsDirectory = path.join(directory, "migrations");
    mkdirSync(migrationsDirectory);
    for (const file of readdirSync("migrations").filter(
      (name) => name.endsWith(".sql") && name < "027",
    )) {
      writeFileSync(
        path.join(migrationsDirectory, file),
        readFileSync(path.join("migrations", file)),
      );
    }
    const old = new RvwDatabase({ filePath, migrationsDirectory });
    const pr = old.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
    );
    const comment = legacyComment(filePath, {
      pullRequestId: pr.id,
      createdHeadOid: github.headOid,
      target: { kind: "pull-request" },
      body: "Existing request",
    });
    old.close();
    const raw = new DatabaseSync(filePath);
    const post = raw
      .prepare("SELECT id FROM comment_posts WHERE comment_id = ?")
      .get(comment.id) as { id: string };
    raw
      .prepare(
        "INSERT INTO comment_post_events(sequence, post_id, comment_ref, pull_request_url, created_at) VALUES (42, ?, ?, ?, ?)",
      )
      .run(post.id, `rvw://comment/${comment.id}`, pr.url, new Date().toISOString());
    raw.close();
    const upgraded = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    expect(upgraded.getComment(comment.id)?.posts[0]?.allowChanges).toBe(false);
    expect(upgraded.getLatestCommentPostEventSequence()).toBe(42);
    expect(upgraded.listCommentPostEvents(41, 100)).toMatchObject([
      { sequence: 42, allowChanges: false, kind: "posted" },
    ]);
    upgraded.setCommentPostPermission(comment.id, post.id, true);
    expect(upgraded.listCommentPostEvents(42, 100)).toMatchObject([
      { sequence: 43, postId: post.id, kind: "permission-changed", allowChanges: true },
    ]);
    upgraded.close();
  });

  it("preserves Walkthrough HTML anchors and granted permissions when adding artifact targets", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-artifact-migration-"));
    const filePath = path.join(directory, "rvw.db");
    const migrationsDirectory = path.join(directory, "migrations");
    mkdirSync(migrationsDirectory);
    for (const file of readdirSync("migrations").filter(
      (name) => name.endsWith(".sql") && name < "029",
    )) {
      writeFileSync(
        path.join(migrationsDirectory, file),
        readFileSync(path.join("migrations", file)),
      );
    }
    const old = new RvwDatabase({ filePath, migrationsDirectory });
    const pr = old.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
    );
    const walkthrough = old.createWalkthrough({
      pullRequestId: pr.id,
      sourceOid: github.headOid,
      title: "Previous review",
      body: "```html-preview\n<h2>Dashboard</h2>\n```",
      diagramBindings: {},
      references: [],
    });
    const thread = old.createComment({
      pullRequestId: pr.id,
      createdHeadOid: github.headOid,
      target: {
        kind: "walkthrough",
        walkthroughId: walkthrough.id,
        walkthroughTitle: walkthrough.title,
        sourceDocumentHash: "a".repeat(64),
        quotedText: "<h2>Dashboard</h2>",
        htmlAnchor: { fenceStartLine: 1, path: [0] },
        startLine: 2,
        endLine: 2,
      },
      allowChanges: true,
      body: "Update the title.",
    });
    old.close();
    const current = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    expect(current.getComment(thread.id)).toEqual(thread);
    expect(current.getDomainRevisions().githubArtifacts).toBe(0);
    current.close();
  });

  it("persists per-post permission changes as cursor events without changing resolution", () => {
    const db = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const pr = db.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
    );
    const comment = db.createComment({
      pullRequestId: pr.id,
      createdHeadOid: github.headOid,
      target: { kind: "pull-request" },
      body: "Why is this needed?",
      allowChanges: true,
    });
    const root = comment.posts[0]!;
    expect(root.allowChanges).toBe(true);
    const reply = db.insertReply(comment.id, { body: "Explain this too" });
    expect(reply.allowChanges).toBe(false);
    const cursor = db.getLatestCommentPostEventSequence();
    db.setCommentPostPermission(comment.id, root.id, false);
    db.setCommentPostPermission(comment.id, root.id, false);
    db.setCommentPostPermission(comment.id, reply.id, true);
    expect(db.listCommentPostEvents(cursor, 100)).toMatchObject([
      { postId: root.id, kind: "permission-changed", allowChanges: false },
      { postId: reply.id, kind: "permission-changed", allowChanges: true },
    ]);
    expect(db.getComment(comment.id)).toMatchObject({
      resolvedAt: null,
      posts: [{ allowChanges: false, body: "Why is this needed?" }, { allowChanges: true }],
    });
    db.close();
  });

  it("allows independent head branches while fencing shared branches and legacy repository leases", () => {
    const db = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const task = randomUUID();
    db.activateCommentWatchTask(task);
    const first = randomUUID();
    db.reserveCommentWatchWriter(task, 1, first, "Acme/Repo#Feature%2FA");
    db.reserveCommentWatchWriter(task, 1, randomUUID(), "acme/repo#feature%2Fa");
    expect(() =>
      db.reserveCommentWatchWriter(task, 1, randomUUID(), "acme/repo#Feature%2fA"),
    ).toThrow("別のwatch worker");
    expect(() => db.reserveCommentWatchWriter(task, 1, randomUUID(), "acme/repo")).toThrow(
      "別のwatch worker",
    );
    db.reserveCommentWatchWriter(task, 1, randomUUID(), "acme/other");
    expect(() => db.reserveCommentWatchWriter(task, 1, randomUUID(), "acme/other#feature")).toThrow(
      "別のwatch worker",
    );
    db.close();
  });

  it("rejects a writer key whose branch percent-encoding is malformed", () => {
    const db = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const task = randomUUID();
    db.activateCommentWatchTask(task);
    expect(() => db.reserveCommentWatchWriter(task, 1, randomUUID(), "acme/repo#%")).toThrow(
      expect.objectContaining({ code: "INVALID_INPUT" }),
    );
    db.close();
  });

  it("removes only Structure storage when upgrading an existing review", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-remove-structures-"));
    const filePath = path.join(directory, "rvw.db");
    const migrationsDirectory = path.join(directory, "migrations");
    mkdirSync(migrationsDirectory);
    for (const file of readdirSync("migrations").filter(
      (name) => name.endsWith(".sql") && name < "031",
    )) {
      writeFileSync(
        path.join(migrationsDirectory, file),
        readFileSync(path.join("migrations", file)),
      );
    }
    const old = new RvwDatabase({ filePath, migrationsDirectory });
    const pr = old.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      github.baseOid,
    );
    const fixture = "test/fixtures/static-artifact";
    const html = readFileSync(path.join(fixture, "editorial.html"), "utf8");
    const assets = [
      { path: "assets/editorial.woff2", mediaType: "font/woff2" as const },
      { path: "assets/pixel.png", mediaType: "image/png" as const },
    ].map((asset) => ({
      ...asset,
      bytes: readFileSync(path.join(fixture, asset.path)),
    }));
    const walkthrough = old.createWalkthrough({
      pullRequestId: pr.id,
      sourceOid: github.headOid,
      title: "Entry point",
      body: `~~~html-preview\n${html}\n~~~`,
      assets: assets.map(({ bytes, ...asset }) => ({ ...asset, base64: bytes.toString("base64") })),
      diagramBindings: {},
      references: [
        {
          id: "handler",
          label: "Handler",
          path: "app.ts",
          startLine: 1,
          endLine: 2,
          description: null,
        },
      ],
    });
    expect(walkthrough.assets).toHaveLength(assets.length);
    const expectBundledAssets = (database: RvwDatabase) => {
      for (const asset of assets) {
        const stored = database.getWalkthroughAsset(walkthrough.id, asset.path);
        expect(stored?.mediaType).toBe(asset.mediaType);
        expect(stored?.content).toEqual(new Uint8Array(asset.bytes));
      }
    };
    expectBundledAssets(old);
    const thread = old.createComment({
      pullRequestId: pr.id,
      createdHeadOid: github.headOid,
      target: {
        kind: "walkthrough",
        walkthroughId: walkthrough.id,
        walkthroughTitle: walkthrough.title,
        sourceDocumentHash: "a".repeat(64),
        quotedText: null,
        startLine: null,
        endLine: null,
      },
      body: "Keep this feedback",
      allowChanges: true,
    });
    const artifact = githubArtifactDetail({
      number: 1,
      name: "Report",
      type: "markdown",
      body: "Result",
      commitOid: github.headOid,
      creator: "author",
      updatedAt: github.updatedAt,
    });
    old.replaceGitHubArtifacts(pr.id, [], [artifact]);
    const whole = old.createComment({
      pullRequestId: pr.id,
      createdHeadOid: github.headOid,
      target: { kind: "pull-request" },
      body: "Check the report",
    });
    const revisions = old.getRevisionSnapshot();
    old.close();

    const raw = new DatabaseSync(filePath);
    // The historical artifact target has no selection column.
    raw
      .prepare(
        `UPDATE comment_targets SET target_kind = 'github_artifact',
          artifact_id = ?, artifact_name = ?, source_document_hash = ?
          WHERE comment_id = ?`,
      )
      .run(artifact.id, artifact.name, artifact.hash, whole.id);
    raw
      .prepare("INSERT INTO structures VALUES ('map', ?, ?, 'Title', 'Scope', '{}', ?, ?)")
      .run(pr.id, github.headOid, github.createdAt, github.updatedAt);
    raw.exec(`
      INSERT INTO structure_retired_node_ids VALUES ('map', 'node', '2026-01-01');
      INSERT INTO structure_retired_edge_ids VALUES ('map', 'edge', '2026-01-01');
      INSERT INTO structure_publish_idempotency VALUES ('key', 'hash', 'map', '2026-01-01');
      UPDATE app_meta SET value = '1' WHERE key = 'revision_structures';
    `);
    raw.close();

    const upgraded = new RvwDatabase({ filePath });
    expect(upgraded.getPullRequest(pr.id)).toEqual(pr);
    expect(upgraded.getWalkthrough(walkthrough.id)).toEqual(walkthrough);
    expectBundledAssets(upgraded);
    expect(upgraded.getComment(thread.id)).toEqual(thread);
    expect(upgraded.getComment(whole.id)?.target).toStrictEqual({
      kind: "github-artifact",
      artifactId: artifact.id,
      artifactName: artifact.name,
      sourceDocumentHash: artifact.hash,
    });
    expect(upgraded.getGitHubArtifact(pr.id, artifact.id)).toEqual(artifact);
    expect(upgraded.getRevisionSnapshot()).toEqual(revisions);
    upgraded.close();

    const verified = new DatabaseSync(filePath);
    expect(
      verified.prepare("SELECT name FROM sqlite_master WHERE name LIKE 'structure%'").all(),
    ).toEqual([]);
    expect(
      verified.prepare("SELECT value FROM app_meta WHERE key = 'revision_structures'").get(),
    ).toBeUndefined();
    expect(verified.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    verified.close();
  });

  it("serializes the same pending migration across concurrent processes", async () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-concurrent-migration-"));
    const migrationsDirectory = path.join(directory, "migrations");
    const filePath = path.join(directory, "rvw.db");
    mkdirSync(migrationsDirectory);
    writeFileSync(
      path.join(migrationsDirectory, "001_initial.sql"),
      `CREATE TABLE schema_migrations (
          version INTEGER PRIMARY KEY,
          applied_at TEXT NOT NULL
        );`,
    );
    const initial = new RvwDatabase({ filePath, migrationsDirectory });
    initial.close();
    writeFileSync(
      path.join(migrationsDirectory, "002_concurrent.sql"),
      `CREATE TABLE migration_payload (value INTEGER PRIMARY KEY);
        WITH RECURSIVE sequence(value) AS (
          VALUES(1)
          UNION ALL
          SELECT value + 1 FROM sequence WHERE value < 100000
        )
        INSERT INTO migration_payload(value) SELECT value FROM sequence;`,
    );

    const startAt = Date.now() + 500;
    await Promise.all([
      openDatabaseInChildProcess(filePath, migrationsDirectory, startAt),
      openDatabaseInChildProcess(filePath, migrationsDirectory, startAt),
    ]);

    const verified = new DatabaseSync(filePath);
    expect(
      verified.prepare("SELECT count(*) AS count FROM schema_migrations WHERE version = 2").get(),
    ).toEqual({ count: 1 });
    expect(verified.prepare("SELECT count(*) AS count FROM migration_payload").get()).toEqual({
      count: 100000,
    });
    verified.close();
  }, 10_000);

  it("persists one theme preference across database instances", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-theme-db-"));
    const filePath = path.join(directory, "rvw.db");
    const first = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });

    expect(first.getThemePreference()).toBe("system");
    expect(first.setThemePreference("dark")).toBe("dark");
    first.close();

    const second = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    expect(second.getThemePreference()).toBe("dark");
    expect(second.getChangeSequence()).toBe(0);
    second.close();
  });

  it("backfills existing Walkthrough update times from their creation times", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-walkthrough-updated-at-"));
    const filePath = path.join(directory, "rvw.db");
    const legacy = new DatabaseSync(filePath);
    legacy.exec("PRAGMA foreign_keys = OFF");
    const legacyMigrationFiles = readdirSync("migrations")
      .filter((name) => /^\d+_.*\.sql$/.test(name) && Number(name.split("_")[0]) <= 20)
      .sort();
    for (const filename of legacyMigrationFiles) {
      const version = Number(filename.split("_")[0]);
      legacy.exec(readFileSync(path.join("migrations", filename), "utf8"));
      legacy
        .prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)")
        .run(version, "2026-09-12T00:00:00.000Z");
    }
    const walkthroughId = "70000000-0000-4000-8000-000000000021";
    const createdAt = "2026-09-12T01:23:45.000Z";
    legacy
      .prepare(
        `INSERT INTO walkthroughs(
          id, pull_request_id, source_oid, title, body, author_label,
          diagram_bindings_json, created_at
        ) VALUES (?, ?, ?, ?, ?, NULL, '{}', ?)`,
      )
      .run(
        walkthroughId,
        "11111111-1111-4111-8111-111111111111",
        "a".repeat(40),
        "Existing walkthrough",
        "Existing body",
        createdAt,
      );
    legacy.close();

    const migrated = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    expect(migrated.getWalkthrough(walkthroughId)).toMatchObject({
      createdAt,
      updatedAt: createdAt,
    });
    migrated.close();
  });

  it("fences superseded watch tasks and serializes writers across generations", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-watch-generation-"));
    const filePath = path.join(directory, "rvw.db");
    const taskA = "11111111-1111-4111-8111-111111111111";
    const taskB = "22222222-2222-4222-8222-222222222222";
    const first = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });

    const activatedA = first.activateCommentWatchTask(taskA);
    expect(activatedA).toMatchObject({ taskId: taskA, generation: 1, status: "activated" });
    expect(first.activateCommentWatchTask(taskA)).toEqual({
      ...activatedA,
      status: "existing",
    });
    expect(first.assertCommentWatchTaskAuthority(taskA, 1)).toMatchObject({
      taskId: taskA,
      generation: 1,
    });
    const leaseA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const leaseB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    expect(first.reserveCommentWatchWriter(taskA, 1, leaseA, "Acme/Repo")).toMatchObject({
      taskId: taskA,
      generation: 1,
      leaseId: leaseA,
      writeKey: "acme/repo",
      status: "reserved",
    });
    expect(first.reserveCommentWatchWriter(taskA, 1, leaseA, "acme/repo")).toMatchObject({
      status: "existing",
    });

    expect(first.activateCommentWatchTask(taskB)).toMatchObject({
      taskId: taskB,
      generation: 2,
      status: "activated",
    });
    expect(() => first.assertCommentWatchTaskAuthority(taskA, 1)).toThrow(
      "active generationではありません",
    );
    expect(() => first.activateCommentWatchTask(taskA)).toThrow("既に別のtaskへ引き継がれています");
    expect(() => first.reserveCommentWatchWriter(taskA, 1, leaseB, "acme/other")).toThrow(
      "active generationではありません",
    );
    expect(() => first.reserveCommentWatchWriter(taskB, 2, leaseB, "acme/repo")).toThrow(
      "別のwatch workerが使用中",
    );
    expect(first.releaseCommentWatchWriter(taskA, 1, leaseA)).toMatchObject({
      taskId: taskA,
      generation: 1,
      leaseId: leaseA,
      writeKey: "acme/repo",
      status: "released",
    });
    expect(first.reserveCommentWatchWriter(taskB, 2, leaseB, "acme/repo")).toMatchObject({
      taskId: taskB,
      generation: 2,
      leaseId: leaseB,
      writeKey: "acme/repo",
      status: "reserved",
    });

    const pullRequest = first.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
    );
    const comment = first.createComment({
      pullRequestId: pullRequest.id,
      createdHeadOid: github.headOid,
      target: { kind: "pull-request" },
      body: "Please investigate.",
    });
    expect(() =>
      first.insertReply(comment.id, {
        body: "🔎 確認中です…",
        idempotencyKey: "superseded-watch-ack",
        watchTask: activatedA,
      }),
    ).toThrow("active generationではありません");
    expect(first.getComment(comment.id)?.posts).toHaveLength(1);
    first.close();

    const resumed = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    expect(resumed.assertCommentWatchTaskAuthority(taskB, 2)).toMatchObject({
      taskId: taskB,
      generation: 2,
    });
    expect(resumed.activateCommentWatchTask(taskB)).toMatchObject({
      taskId: taskB,
      generation: 2,
      status: "existing",
    });
    resumed.close();
  });

  it("atomically rejects watch acknowledgements for resolved comments", () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const taskId = "33333333-3333-4333-8333-333333333333";
    const authority = database.activateCommentWatchTask(taskId);
    const pullRequest = database.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
    );
    const comment = database.createComment({
      pullRequestId: pullRequest.id,
      createdHeadOid: github.headOid,
      target: { kind: "pull-request" },
      body: "Please investigate.",
    });
    const acknowledgement = database.insertReply(comment.id, {
      body: "🔎 確認中です…",
      idempotencyKey: "initial-watch-ack",
      watchTask: authority,
    });
    database.setCommentResolved(comment.id, true);

    expect(() =>
      database.insertReply(comment.id, {
        body: "🔎 確認中です…",
        idempotencyKey: "resolved-watch-ack",
        watchTask: authority,
      }),
    ).toThrow("解決済みcomment");
    expect(() =>
      database.updateCommentPost(
        comment.id,
        acknowledgement.id,
        "🔎 確認中です…",
        null,
        [],
        "agent",
        authority,
      ),
    ).toThrow("解決済みcomment");
    expect(database.getComment(comment.id)?.posts).toHaveLength(2);
    database.close();
  });

  it("guards the exact status reply and every unchecked trigger even within one millisecond", () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const task = database.activateCommentWatchTask(randomUUID());
      const pr = database.upsertPullRequest(
        github,
        { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
        github.baseOid,
      );
      const thread = database.createComment({
        pullRequestId: pr.id,
        createdHeadOid: github.headOid,
        target: { kind: "pull-request" },
        body: "🔎 確認中です…",
      });
      const root = thread.posts[0]!;
      const reply = database.insertReply(thread.id, { body: "Please investigate too." });
      const status = database.insertReply(thread.id, { body: "🔎 確認中です…", watchTask: task });
      const expected = {
        headOid: github.headOid,
        contextHash: database.getInvestigationSource(pr, thread.target).investigationContext,
        history: {
          count: 2,
          hash: createHash("sha256")
            .update(
              JSON.stringify([
                [root.id, root.updatedAt],
                [reply.id, reply.updatedAt],
              ]),
            )
            .digest("hex"),
        },
        statusUpdatedAt: status.updatedAt,
        triggers: [root, reply].map(({ id, updatedAt }) => ({ postId: id, updatedAt })),
      };
      const finish = (snapshot = expected, id = status.id) =>
        database.updateCommentPost(thread.id, id, "Result", null, [], "agent", task, snapshot);
      const expectStale = (operation: () => unknown) =>
        expect(operation).toThrow(expect.objectContaining({ code: "STALE_CONTENT" }));
      const expired = { ...expected, expiresAtMs: Date.now() };
      expectStale(() => finish(expired));
      const rootOnly = { ...expected, triggers: expected.triggers.slice(0, 1) };
      expectStale(() => finish({ ...expected, triggers: expected.triggers.slice(1) }, root.id));
      expectStale(() => finish(rootOnly, reply.id));
      expectStale(() => finish({ ...expected, statusUpdatedAt: "stale" }));
      expectStale(() =>
        finish({ ...expected, triggers: [{ postId: status.id, updatedAt: status.updatedAt }] }),
      );

      const checked = database.setCommentPostPermission(thread.id, reply.id, true);
      const checkedReply = checked.posts.find((post) => post.id === reply.id)!;
      expectStale(() =>
        finish({
          ...expected,
          triggers: [{ postId: reply.id, updatedAt: checkedReply.updatedAt }],
        }),
      );
      database.setCommentPostPermission(thread.id, reply.id, false);
      expectStale(() => finish());

      const edited = database.updateCommentPost(
        thread.id,
        reply.id,
        "New question",
        null,
        [],
        "human",
      );
      const current = {
        ...expected,
        triggers: [{ postId: edited.id, updatedAt: edited.updatedAt }],
      };
      database.updateCommentPost(thread.id, reply.id, "Revised again", null, [], "human");
      expectStale(() => finish(current));
      database.deleteReply(thread.id, reply.id);
      expectStale(() => finish(current));
      database.setCommentResolved(thread.id, true);
      expect(() => finish(rootOnly)).toThrow(
        expect.objectContaining({ code: "COMMENT_NOT_ACTIONABLE" }),
      );
      database.setCommentResolved(thread.id, false);
      database.activateCommentWatchTask(randomUUID());
      expect(() => finish(rootOnly)).toThrow(
        expect.objectContaining({ code: "WATCH_TASK_SUPERSEDED" }),
      );
      expect(database.listCommentPosts(thread.id)).toEqual([root, status]);
    } finally {
      vi.useRealTimers();
      database.close();
    }
  });

  it("never overwrites an edited or already delivered acknowledgement on a watcher retry", () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    try {
      const task = database.activateCommentWatchTask(randomUUID());
      const pr = database.upsertPullRequest(
        github,
        { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
        github.baseOid,
      );
      const thread = database.createComment({
        pullRequestId: pr.id,
        createdHeadOid: pr.latestHeadOid,
        target: { kind: "pull-request" },
        body: "Question",
      });
      const ack = () =>
        database.insertReply(thread.id, {
          body: "🔎 確認中です…",
          watchTask: task,
          lastModifiedBy: "agent",
        });
      const finish = (post: { id: string; updatedAt: string }) =>
        database.updateCommentPost(
          thread.id,
          post.id,
          "Stopped",
          null,
          [],
          "agent",
          task,
          undefined,
          post.updatedAt,
        );
      const first = ack();
      const done = finish(first);
      expect(done.body).toBe("Stopped");
      expect(() => finish(done)).toThrow(expect.objectContaining({ code: "STALE_CONTENT" }));
      const second = ack();
      const human = database.updateCommentPost(
        thread.id,
        second.id,
        second.body,
        null,
        [],
        "human",
      );
      expect(() => finish(second)).toThrow(expect.objectContaining({ code: "STALE_CONTENT" }));
      expect(() => finish(human)).toThrow(expect.objectContaining({ code: "STALE_CONTENT" }));
      expect(database.listCommentPosts(thread.id)).toEqual(
        expect.arrayContaining([thread.posts[0], done, human]),
      );
    } finally {
      database.close();
    }
  });

  it("lists Pull Request summaries by GitHub update time with aggregate counts and pagination", () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const older = database.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
    );
    const newerGithub = {
      ...github,
      owner: "other",
      number: 8,
      url: "https://github.com/other/review-repo/pull/8",
      title: "Newest review",
      createdAt: "2026-08-08T12:00:00.000Z",
      updatedAt: "2026-08-10T00:00:00.000Z",
      isDraft: true,
    };
    const newer = database.upsertPullRequest(
      newerGithub,
      { localRepositoryPath: "/other", gitCommonDir: "/other/.git" },
      "d".repeat(40),
    );
    const closedGithub = {
      ...github,
      owner: "closed",
      number: 9,
      url: "https://github.com/closed/review-repo/pull/9",
      title: "Closed review",
      updatedAt: "2026-08-11T00:00:00.000Z",
      state: "CLOSED" as const,
    };
    const closed = database.upsertPullRequest(
      closedGithub,
      { localRepositoryPath: "/closed", gitCommonDir: "/closed/.git" },
      "e".repeat(40),
    );
    const unresolved = database.createComment({
      pullRequestId: newer.id,
      createdHeadOid: newerGithub.headOid,
      target: { kind: "pull-request" },
      body: "Open feedback",
    });
    const resolved = database.createComment({
      pullRequestId: newer.id,
      createdHeadOid: newerGithub.headOid,
      target: { kind: "pull-request" },
      body: "Resolved feedback",
    });
    database.setCommentResolved(resolved.id, true);
    database.createWalkthrough({
      pullRequestId: newer.id,
      sourceOid: newerGithub.headOid,
      title: "Architecture tour",
      body: "Read the implementation.",
      diagramBindings: {},
      references: [],
    });

    expect(unresolved.resolvedAt).toBeNull();
    expect(database.listPullRequestSummaries(0, 1)).toEqual({
      items: [
        {
          pullRequestId: newer.id,
          owner: "other",
          repository: "review-repo",
          number: 8,
          title: "Newest review",
          archivedAt: null,
          githubCreatedAt: "2026-08-08T12:00:00.000Z",
          githubUpdatedAt: "2026-08-10T00:00:00.000Z",
          githubState: "OPEN",
          githubIsDraft: true,
          githubApprovalCount: 2,
          unresolvedCommentCount: 1,
          resolvedCommentCount: 1,
          walkthroughCount: 1,
        },
      ],
      total: 2,
    });
    expect(database.listPullRequestSummaries(1, 1)).toMatchObject({
      items: [
        {
          pullRequestId: older.id,
          unresolvedCommentCount: 0,
          resolvedCommentCount: 0,
          walkthroughCount: 0,
        },
      ],
      total: 2,
    });
    expect(database.listPullRequestSummaries(0, 1, false)).toMatchObject({
      items: [{ pullRequestId: closed.id, githubState: "CLOSED" }],
      total: 3,
    });
    database.close();
  });

  it("lists only Open, Draft, and unknown Pull Requests needing a status refresh", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-status-refresh-db-"));
    const filePath = path.join(directory, "rvw.db");
    const database = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    const savePullRequest = (
      owner: string,
      number: number,
      state: "OPEN" | "CLOSED" | "MERGED",
      isDraft = false,
    ) =>
      database.upsertPullRequest(
        {
          ...github,
          owner,
          number,
          url: `https://github.com/${owner}/review-repo/pull/${number}`,
          state,
          isDraft,
        },
        { localRepositoryPath: `/${owner}`, gitCommonDir: `/${owner}/.git` },
        "c".repeat(40),
      );
    const open = savePullRequest("open", 1, "OPEN");
    const draft = savePullRequest("draft", 2, "OPEN", true);
    const unknown = savePullRequest("unknown", 3, "OPEN");
    const closed = savePullRequest("closed", 4, "CLOSED");
    const merged = savePullRequest("merged", 5, "MERGED");
    database.close();

    const raw = new DatabaseSync(filePath);
    raw
      .prepare(
        "UPDATE pull_requests SET github_state = NULL, github_is_draft = NULL, github_approval_count = NULL WHERE id = ?",
      )
      .run(unknown.id);
    raw.close();

    const reopened = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    const candidates = reopened.listPullRequestsNeedingStatusRefresh();

    expect(candidates.map(({ id }) => id).sort()).toEqual([open.id, draft.id, unknown.id].sort());
    expect(candidates.find(({ id }) => id === open.id)).toMatchObject({
      githubState: "OPEN",
      githubIsDraft: false,
    });
    expect(candidates.find(({ id }) => id === draft.id)).toMatchObject({
      githubState: "OPEN",
      githubIsDraft: true,
    });
    expect(candidates.find(({ id }) => id === unknown.id)).toMatchObject({
      githubState: null,
      githubIsDraft: null,
      githubApprovalCount: null,
    });
    expect(candidates.map(({ id }) => id)).not.toContain(closed.id);
    expect(candidates.map(({ id }) => id)).not.toContain(merged.id);
    reopened.close();
  });

  it("migrates existing walkthrough ranges and persists file-level references", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-walkthrough-reference-db-"));
    const filePath = path.join(directory, "rvw.db");
    const legacyMigrationsDirectory = path.join(directory, "legacy-migrations");
    mkdirSync(legacyMigrationsDirectory);
    for (const migration of [
      "001_initial.sql",
      "002_commit_model.sql",
      "003_editable_comment_posts.sql",
      "004_walkthroughs.sql",
      "005_walkthrough_comments.sql",
      "006_theme_preference.sql",
      "009_comment_watch.sql",
      "010_comment_post_references.sql",
      "011_comment_post_modifier.sql",
      "012_pull_request_list.sql",
      "013_pull_request_github_status.sql",
      "021_walkthrough_updated_at.sql",
      "022_pull_request_approval_count.sql",
      "024_pull_request_archive.sql",
    ]) {
      writeFileSync(
        path.join(legacyMigrationsDirectory, migration),
        readFileSync(path.join("migrations", migration)),
      );
    }

    const legacy = new RvwDatabase({
      filePath,
      migrationsDirectory: legacyMigrationsDirectory,
    });
    const pullRequest = legacy.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
    );
    const ranged = legacy.createWalkthrough({
      pullRequestId: pullRequest.id,
      sourceOid: github.headOid,
      title: "Ranged reference",
      body: "Open the range.",
      diagramBindings: {},
      references: [
        {
          id: "handler",
          label: "Request handler",
          path: "src/handler.ts",
          startLine: 10,
          endLine: 24,
          description: null,
        },
      ],
    });
    const wholeComment = legacyComment(filePath, {
      pullRequestId: pullRequest.id,
      createdHeadOid: github.headOid,
      target: {
        kind: "walkthrough",
        walkthroughId: ranged.id,
        walkthroughTitle: ranged.title,
        sourceDocumentHash: null,
        quotedText: null,
        startLine: null,
        endLine: null,
      },
      body: "Keep this whole-Walkthrough comment.",
    });
    legacy.close();

    const migrated = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    expect(migrated.getWalkthrough(ranged.id)?.references).toEqual([
      {
        id: "handler",
        label: "Request handler",
        path: "src/handler.ts",
        startLine: 10,
        endLine: 24,
        description: null,
      },
    ]);
    expect(migrated.getComment(wholeComment.id)).toMatchObject({
      target: {
        kind: "walkthrough",
        walkthroughId: ranged.id,
        sourceDocumentHash: null,
        quotedText: null,
        startLine: null,
        endLine: null,
      },
      posts: [{ body: "Keep this whole-Walkthrough comment.", lastModifiedBy: null }],
    });
    const fileLevel = migrated.createWalkthrough({
      pullRequestId: pullRequest.id,
      sourceOid: github.headOid,
      title: "File reference",
      body: "Open the file.",
      diagramBindings: {},
      references: [
        {
          id: "composition",
          label: "Composition root",
          path: "src/application.ts",
          startLine: null,
          endLine: null,
          description: "File-wide wiring",
        },
      ],
    });
    expect(fileLevel.references).toMatchObject([
      { id: "composition", startLine: null, endLine: null },
    ]);
    migrated.close();
  });

  it("applies migrations and increments change sequence per write transaction", () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    expect(database.getChangeSequence()).toBe(0);
    expect(database.getDomainRevisions()).toEqual({
      pullRequests: 0,
      pullRequestContent: 0,
      comments: 0,
      walkthroughs: 0,
      githubArtifacts: 0,
    });
    expect(database.writeProbe()).toEqual({ ok: true, error: null });
    expect(database.getChangeSequence()).toBe(0);
    const pullRequest = database.upsertPullRequest(
      github,
      {
        localRepositoryPath: "/repo",
        gitCommonDir: "/repo/.git",
      },
      "c".repeat(40),
    );
    expect(database.getChangeSequence()).toBe(1);
    expect(database.getDomainRevisions()).toEqual({
      pullRequests: 1,
      pullRequestContent: 1,
      comments: 0,
      walkthroughs: 0,
      githubArtifacts: 0,
    });
    expect(database.getPullRequest(pullRequest.id)?.latestHeadOid).toBe(github.headOid);
    expect(database.getPullRequest(pullRequest.id)?.latestComparisonBaseOid).toBe("c".repeat(40));
    expect(database.getPullRequest(pullRequest.id)).toMatchObject({
      githubState: "OPEN",
      githubIsDraft: false,
    });
    database.close();
  });

  it("keeps one pull request when GitHub changes the owner or repository spelling", () => {
    const filePath = path.join(
      mkdtempSync(path.join(os.tmpdir(), "rvw-pr-identity-")),
      "rvw.sqlite",
    );
    const database = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    const repository = { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" };
    const saved = database.upsertPullRequest(github, repository, "c".repeat(40));
    const comment = database.createComment({
      pullRequestId: saved.id,
      createdHeadOid: github.headOid,
      target: { kind: "pull-request" },
      body: "Still on this pull request.",
    });

    const renamed = database.upsertPullRequest(
      {
        ...github,
        owner: "Acme",
        repository: "Review-Repo",
        url: "https://github.com/Acme/Review-Repo/pull/7",
      },
      repository,
      "c".repeat(40),
    );

    expect(renamed.id).toBe(saved.id);
    expect(renamed).toMatchObject({ owner: "Acme", repository: "Review-Repo" });
    expect(database.getComment(comment.id)?.pullRequestId).toBe(saved.id);
    expect(database.findPullRequestByIdentity("ACME", "review-repo", 7)?.id).toBe(saved.id);
    expect(database.listPullRequests().filter((item) => item.number === 7)).toHaveLength(1);
    expect(
      database.listCommentFeed({
        status: "all",
        hideClosedOrMerged: false,
        repository: "acme/REVIEW-REPO",
        pullRequestId: "",
        search: "",
        limit: 20,
      }).totalComments,
    ).toBe(1);
    database.close();

    const raw = new DatabaseSync(filePath);
    expect(() => {
      raw
        .prepare(
          `INSERT INTO pull_requests(
            id, host, owner, repository, number, github_url, local_repository_path, git_common_dir,
            latest_title, latest_body, latest_base_ref_name, latest_head_ref_name,
            latest_base_oid, latest_head_oid, github_updated_at, fetched_at, created_at, updated_at,
            latest_comparison_base_oid
          )
          SELECT
            'second-id', host, 'ACME', 'REVIEW-REPO', number, github_url, local_repository_path,
            git_common_dir, latest_title, latest_body, latest_base_ref_name, latest_head_ref_name,
            latest_base_oid, latest_head_oid, github_updated_at, fetched_at, created_at, updated_at,
            latest_comparison_base_oid
          FROM pull_requests`,
        )
        .run();
    }).toThrow(/UNIQUE constraint failed/);
    raw.close();
  });

  it("advances Pull Request revisions only for semantic metadata and content changes", () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const repository = { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" };
    const comparisonBaseOid = "c".repeat(40);
    const pullRequest = database.upsertPullRequest(github, repository, comparisonBaseOid);

    database.upsertPullRequest(github, repository, comparisonBaseOid);
    database.updatePullRequestGitHubStatuses([
      { pullRequestId: pullRequest.id, state: "OPEN", isDraft: false, approvalCount: 2 },
    ]);
    expect(database.getChangeSequence()).toBe(1);
    expect(database.getDomainRevisions()).toEqual({
      pullRequests: 1,
      pullRequestContent: 1,
      comments: 0,
      walkthroughs: 0,
      githubArtifacts: 0,
    });

    const changedGithub = {
      ...github,
      body: "Updated Pull Request body.",
      updatedAt: "2026-08-09T00:00:00.000Z",
    };
    database.upsertPullRequest(changedGithub, repository, comparisonBaseOid);
    expect(database.getDomainRevisions()).toMatchObject({
      pullRequests: 2,
      pullRequestContent: 2,
    });

    database.updatePullRequestGitHubStatuses([
      { pullRequestId: pullRequest.id, state: "CLOSED", isDraft: false, approvalCount: 3 },
    ]);
    expect(database.getDomainRevisions()).toMatchObject({
      pullRequests: 3,
      pullRequestContent: 2,
    });

    const comment = database.createComment({
      pullRequestId: pullRequest.id,
      createdHeadOid: github.headOid,
      target: { kind: "pull-request" },
      body: "Please update this.",
    });
    const beforeSync = database.getDomainRevisions();
    database.syncPullRequestAndComments(
      { ...changedGithub, state: "CLOSED", approvalCount: 3 },
      repository,
      comparisonBaseOid,
      [
        {
          commentId: comment.id,
          reply: "Updated.",
          resolve: true,
          authorLabel: "Agent",
          idempotencyKey: "semantic-sync-retry",
        },
      ],
    );
    expect(database.getDomainRevisions()).toEqual({
      ...beforeSync,
      comments: beforeSync.comments + 1,
    });
    const afterFirstSync = database.getDomainRevisions();
    database.syncPullRequestAndComments(
      { ...changedGithub, state: "CLOSED", approvalCount: 3 },
      repository,
      comparisonBaseOid,
      [
        {
          commentId: comment.id,
          reply: "Updated.",
          resolve: true,
          authorLabel: "Agent",
          idempotencyKey: "semantic-sync-retry",
        },
      ],
    );
    expect(database.getDomainRevisions()).toEqual(afterFirstSync);
    const synchronizedComment = database.getComment(comment.id);
    expect(synchronizedComment?.resolvedAt).not.toBeNull();
    expect(synchronizedComment?.posts).toMatchObject([{ isRoot: true }, { body: "Updated." }]);
    database.close();
  });

  it("never loads migrations from the directory being reviewed", () => {
    const untrustedDirectory = mkdtempSync(path.join(os.tmpdir(), "rvw-untrusted-cwd-"));
    const migrations = path.join(untrustedDirectory, "migrations");
    mkdirSync(migrations);
    writeFileSync(path.join(migrations, "999_untrusted.sql"), "THIS IS NOT VALID SQL;");
    const originalCwd = process.cwd();
    let database: RvwDatabase | null = null;
    try {
      process.chdir(untrustedDirectory);
      database = new RvwDatabase({ filePath: ":memory:" });
      expect(database.getChangeSequence()).toBe(0);
    } finally {
      database?.close();
      process.chdir(originalCwd);
    }
  });

  it("migrates existing review-version comments to commit-backed comments", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-legacy-db-"));
    const filePath = path.join(directory, "rvw.db");
    const legacy = new DatabaseSync(filePath);
    legacy.exec("PRAGMA foreign_keys = ON");
    legacy.exec(readFileSync("migrations/001_initial.sql", "utf8"));
    legacy
      .prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (1, ?)")
      .run("2026-08-08T00:00:00.000Z");
    const pullRequestId = "11111111-1111-4111-8111-111111111111";
    const versionId = "22222222-2222-4222-8222-222222222222";
    const commentId = "33333333-3333-4333-8333-333333333333";
    const postId = "44444444-4444-4444-8444-444444444444";
    const now = "2026-08-08T00:00:00.000Z";
    legacy
      .prepare(
        `INSERT INTO pull_requests(
          id, host, owner, repository, number, github_url, local_repository_path, git_common_dir,
          latest_title, latest_body, latest_base_ref_name, latest_head_ref_name, latest_base_oid,
          latest_head_oid, github_updated_at, fetched_at, created_at, updated_at
        ) VALUES (?, 'github.com', 'acme', 'review-repo', 7, ?, '/repo', '/repo/.git',
          'Review me', 'Body', 'main', 'feature', ?, ?, ?, ?, ?, ?)`,
      )
      .run(pullRequestId, github.url, github.baseOid, github.headOid, now, now, now, now);
    legacy
      .prepare(
        `INSERT INTO review_versions(
          id, pull_request_id, sequence, previous_review_version_id, base_tip_oid,
          comparison_base_oid, head_oid, comparison_base_git_ref, head_git_ref,
          pr_title, pr_body, pr_markdown, summary, captured_at
        ) VALUES (?, ?, 1, NULL, ?, ?, ?, 'refs/legacy/base', 'refs/legacy/head',
          'Review me', 'Body', '# Review me\n\nBody', NULL, ?)`,
      )
      .run(versionId, pullRequestId, github.baseOid, "c".repeat(40), github.headOid, now);
    legacy
      .prepare(
        `INSERT INTO comments(
          id, pull_request_id, created_review_version_id, resolved_at, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?)`,
      )
      .run(commentId, pullRequestId, versionId, now, now);
    legacy
      .prepare(
        `INSERT INTO comment_targets(
          comment_id, target_kind, document_kind, document_review_version_id,
          source_oid, file_path, start_line, end_line
        ) VALUES (?, 'document', 'pull_request_markdown', ?, NULL, NULL, 1, 1)`,
      )
      .run(commentId, versionId);
    legacy
      .prepare(
        `INSERT INTO comment_posts(
          id, comment_id, body, related_review_version_id, author_label, created_at
        ) VALUES (?, ?, 'Legacy comment', ?, 'You', ?)`,
      )
      .run(postId, commentId, versionId, now);
    legacy.close();

    const database = new RvwDatabase({ filePath, migrationsDirectory: "./migrations" });
    expect(database.getPullRequest(pullRequestId)).toMatchObject({
      latestComparisonBaseOid: "c".repeat(40),
      githubCreatedAt: null,
      githubState: null,
      githubIsDraft: null,
    });
    expect(database.listPullRequestSummaries(0, 50, true)).toMatchObject({
      items: [
        {
          pullRequestId,
          githubState: null,
          githubIsDraft: null,
        },
      ],
      total: 1,
    });
    expect(database.getComment(commentId)).toMatchObject({
      createdHeadOid: github.headOid,
      target: {
        documentKind: "pull-request-markdown",
        sourceDocumentHash: `legacy:${versionId}`,
        quotedText: null,
      },
      posts: [
        {
          relatedCommitOid: github.headOid,
          lastModifiedBy: null,
          createdAt: now,
          updatedAt: now,
        },
      ],
    });
    database.close();
  });

  it("records only newly created posts and deduplicates replies by idempotency key", () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const pullRequest = database.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
    );
    expect(database.getLatestCommentPostEventSequence()).toBe(0);

    const comment = database.createComment({
      pullRequestId: pullRequest.id,
      createdHeadOid: github.headOid,
      target: { kind: "pull-request" },
      body: "Please investigate.",
    });
    const firstCursor = database.getLatestCommentPostEventSequence();
    expect(database.listCommentPostEvents(0, 100)).toMatchObject([
      {
        sequence: firstCursor,
        commentRef: comment.ref,
        pullRequestUrl: pullRequest.url,
        deleted: false,
      },
    ]);

    const firstReply = database.insertReply(comment.id, {
      body: "Investigation complete.",
      authorLabel: "Codex",
      idempotencyKey: "watch-task:batch-1:comment-1",
    });
    const repeatedReply = database.insertReply(comment.id, {
      body: "Investigation complete.",
      authorLabel: "Codex",
      idempotencyKey: "watch-task:batch-1:comment-1",
    });
    expect(repeatedReply.id).toBe(firstReply.id);
    expect(database.listCommentPostEvents(firstCursor, 100)).toHaveLength(1);
    expect(() =>
      database.insertReply(comment.id, {
        body: "Different payload.",
        authorLabel: "Codex",
        idempotencyKey: "watch-task:batch-1:comment-1",
      }),
    ).toThrow("同じidempotencyKey");
    database.close();
  });

  it("persists post-level code references and removes them with their posts", () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const pullRequest = database.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
    );
    const rootReference = {
      id: "root",
      label: "Root source",
      path: "src/root.ts",
      startLine: 1,
      endLine: 3,
      description: null,
    };
    const comment = database.createComment({
      pullRequestId: pullRequest.id,
      createdHeadOid: github.headOid,
      target: { kind: "pull-request" },
      body: "Open [the root](rvw-ref:root).",
      relatedCommitOid: github.headOid,
      references: [rootReference],
    });
    const reply = database.insertReply(comment.id, {
      body: "Open [the reply source](rvw-ref:reply).",
      relatedCommitOid: github.headOid,
      references: [
        {
          id: "reply",
          label: "Reply source",
          path: "src/reply.ts",
          startLine: null,
          endLine: null,
          description: "File-level context",
        },
      ],
    });

    expect(database.getComment(comment.id)?.posts).toMatchObject([
      { references: [rootReference] },
      { references: [{ id: "reply", startLine: null, endLine: null }] },
    ]);
    expect(database.getResetCounts(pullRequest.id, 0).commentReferences).toBe(2);

    database.updateCommentPost(
      comment.id,
      reply.id,
      "Reference removed.",
      reply.relatedCommitOid,
      [],
      reply.lastModifiedBy,
    );
    expect(database.getResetCounts(pullRequest.id, 0).commentReferences).toBe(1);
    database.deleteComment(comment.id);
    expect(database.getResetCounts(pullRequest.id, 0).commentReferences).toBe(0);
    database.close();
  });

  it("reuses a synchronized reply when the derived GitHub head advances", () => {
    const database = new RvwDatabase({ filePath: ":memory:", migrationsDirectory: "./migrations" });
    const pullRequest = database.upsertPullRequest(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
    );
    const comment = database.createComment({
      pullRequestId: pullRequest.id,
      createdHeadOid: github.headOid,
      target: { kind: "pull-request" },
      body: "Please update this.",
    });
    const update = {
      commentId: comment.id,
      reply: "Updated.",
      resolve: false,
      authorLabel: "Agent",
      idempotencyKey: "sync-retry-key",
      idempotencyRequestHash: "d".repeat(64),
    };

    database.syncPullRequestAndComments(
      github,
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "c".repeat(40),
      [update],
    );
    const commentsRevisionAfterFirstSync = database.getDomainRevisions().comments;
    database.syncPullRequestAndComments(
      { ...github, headOid: "e".repeat(40), updatedAt: "2026-08-09T00:00:00.000Z" },
      { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
      "f".repeat(40),
      [update],
    );

    expect(database.getDomainRevisions().comments).toBe(commentsRevisionAfterFirstSync);
    expect(database.listCommentPosts(comment.id)).toMatchObject([
      { isRoot: true },
      { body: "Updated.", relatedCommitOid: github.headOid },
    ]);
    expect(database.listCommentPostEvents(0, 100)).toHaveLength(2);
    database.close();
  });
});

describe("Pull Request archives", () => {
  it("migrates existing rows and preserves archive state across sync, reset and reopen", () => {
    const directory = mkdtempSync(path.join(os.tmpdir(), "rvw-archive-migration-"));
    const filePath = path.join(directory, "rvw.db");
    const old = new DatabaseSync(filePath);
    for (const name of readdirSync("migrations")
      .filter((name) => name.endsWith(".sql") && name < "024")
      .sort()) {
      old.exec(readFileSync(path.join("migrations", name), "utf8"));
      old
        .prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)")
        .run(Number(name.slice(0, 3)), new Date().toISOString());
    }
    old.exec(`INSERT INTO pull_requests (id, host, owner, repository, number, github_url, local_repository_path, git_common_dir, latest_title, latest_body, latest_base_ref_name, latest_head_ref_name, latest_base_oid, latest_head_oid, github_updated_at, fetched_at, created_at, updated_at, latest_comparison_base_oid)
      VALUES ('legacy', 'github.com', 'legacy', 'repo', 1, 'https://github.com/legacy/repo/pull/1', '/repo', '/repo/.git', 'Legacy', '', 'main', 'feature', '${github.baseOid}', '${github.headOid}', '2026-01-01', '2026-01-01', '2026-01-01', '2026-01-01', '${github.baseOid}')`);
    old.close();
    const database = new RvwDatabase({ filePath });
    expect(database.getPullRequest("legacy")?.archivedAt).toBeNull();
    const repository = { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" };
    const saved = database.upsertPullRequest(github, repository, github.baseOid);
    const before = database.getRevisionSnapshot();
    const archived = database.setPullRequestArchived(saved.id, true);
    expect(archived.archivedAt).toEqual(expect.any(String));
    const after = database.getRevisionSnapshot();
    expect(after.changeSequence).toBe(before.changeSequence + 1);
    expect(database.setPullRequestArchived(saved.id, true)).toEqual(archived);
    expect(database.getRevisionSnapshot()).toEqual(after);
    expect(
      database.upsertPullRequest({ ...github, title: "Synced" }, repository, github.baseOid)
        .archivedAt,
    ).toBe(archived.archivedAt);
    expect(
      database.resetPullRequest(github, repository, github.baseOid, 0).pullRequest.archivedAt,
    ).toBe(archived.archivedAt);
    expect(
      database.listPullRequestsNeedingStatusRefresh().some((item) => item.id === saved.id),
    ).toBe(true);
    database.close();
    const reopened = new RvwDatabase({ filePath });
    expect(reopened.getPullRequest(saved.id)?.archivedAt).toBe(archived.archivedAt);
    expect(reopened.setPullRequestArchived(saved.id, false).archivedAt).toBeNull();
    expect(() => reopened.setPullRequestArchived("missing", true)).toThrowError(
      expect.objectContaining({ code: "PR_NOT_FOUND" }),
    );
    reopened.close();
  });

  it("combines archive and GitHub state filters before pagination and counts", () => {
    const database = new RvwDatabase({ filePath: ":memory:" });
    for (let number = 1; number <= 4; number++) {
      const saved = database.upsertPullRequest(
        { ...github, number, state: number > 2 ? "CLOSED" : "OPEN" },
        { localRepositoryPath: "/repo", gitCommonDir: "/repo/.git" },
        github.baseOid,
      );
      if (number % 2 === 0) database.setPullRequestArchived(saved.id, true);
    }
    for (const [hideClosed, hideArchived, total] of [
      [true, true, 1],
      [true, false, 2],
      [false, true, 2],
      [false, false, 4],
    ] as const) {
      const page = database.listPullRequestSummaries(0, 1, hideClosed, hideArchived);
      expect(page.total).toBe(total);
      expect(page.items).toHaveLength(1);
      expect(database.listPullRequestSummaries(total, 1, hideClosed, hideArchived).items).toEqual(
        [],
      );
    }
    database.close();
  });
});
