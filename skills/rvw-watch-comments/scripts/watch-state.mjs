#!/usr/bin/env node

import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runRvw, successfulJson } from "./rvw-command.mjs";

function fail(message, domain) {
  const error = new Error(message);
  if (typeof domain === "string") error.domain = domain;
  throw error;
}

function parseOptions(values) {
  const result = {};
  const flags = new Set(["follow", "no-author-label"]);
  for (let index = 0; index < values.length; index += 1) {
    const key = values[index];
    if (!key?.startsWith("--")) fail(`Unexpected argument: ${key ?? ""}`);
    const name = key.slice(2);
    const value = values[index + 1];
    if (value === undefined || value.startsWith("--")) {
      if (!flags.has(name)) fail(`${key} requires a value`);
      result[name] = true;
    } else {
      result[name] = value;
      index += 1;
    }
  }
  return result;
}

function required(options, key) {
  const value = options[key];
  if (typeof value !== "string" || value.length === 0) fail(`--${key} is required`);
  return value;
}

function positiveIntegerOption(options, key, defaultValue) {
  const raw = options[key];
  if (raw === undefined) return defaultValue;
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) {
    fail(`--${key} must be a positive integer`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) fail(`--${key} must be a positive integer`);
  return value;
}

async function readInput() {
  let value = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) value += chunk;
  if (!value.trim()) fail("stdin JSON is required");
  return JSON.parse(value);
}

function write(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function waitFor(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function openState(statePath, create) {
  const absolute = path.resolve(statePath);
  if (create) {
    mkdirSync(path.dirname(absolute), { recursive: true, mode: 0o700 });
  } else if (!existsSync(absolute)) {
    fail(`State database does not exist: ${absolute}`);
  }
  const database = new DatabaseSync(absolute);
  database.exec("PRAGMA busy_timeout = 5000;");
  database.exec("PRAGMA journal_mode = WAL;");
  database.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT
    );
    CREATE TABLE IF NOT EXISTS events (
      sequence INTEGER PRIMARY KEY,
      cursor TEXT NOT NULL,
      post_id TEXT NOT NULL,
      comment_ref TEXT NOT NULL,
      pull_request_url TEXT NOT NULL,
      deleted INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'completed')),
      batch_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS batches (
      id TEXT PRIMARY KEY,
      pull_request_url TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'in_flight', 'completed', 'quarantined')),
      attempts INTEGER NOT NULL,
      next_attempt_at TEXT,
      lease_id TEXT,
      write_key TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS operations (
      batch_id TEXT NOT NULL,
      comment_ref TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      post_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending', 'acknowledged', 'skipped')),
      skip_reason TEXT,
      PRIMARY KEY(batch_id, comment_ref)
    );
    CREATE TABLE IF NOT EXISTS suppressed_posts (
      post_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS batches_active_write_key
      ON batches(write_key)
      WHERE status = 'in_flight' AND write_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS events_pending_pr
      ON events(status, pull_request_url, sequence);
    CREATE INDEX IF NOT EXISTS batches_pending_pr
      ON batches(status, pull_request_url, next_attempt_at, created_at);
  `);
  migrateStateSchema(database);
  if (create) chmodSync(absolute, 0o600);
  return { database, absolute };
}

function transaction(database, callback) {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = callback();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      database.exec("ROLLBACK");
    } catch {
      // Preserve the operation error.
    }
    throw error;
  }
}

function getMeta(database, key) {
  const row = database.prepare("SELECT value FROM meta WHERE key = ?").get(key);
  return typeof row?.value === "string" ? row.value : null;
}

function setMeta(database, key, value) {
  database
    .prepare(
      "INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(key, value);
}

function taskAuthorLabel(database) {
  const stored = getMeta(database, "author_label");
  return stored === null || stored === "" ? null : stored;
}

function bindTaskAuthorLabel(database, authorLabel) {
  if (
    authorLabel !== null &&
    (typeof authorLabel !== "string" || authorLabel.length === 0 || authorLabel.length > 100)
  ) {
    fail("authorLabel must contain 1 through 100 characters or be null");
  }
  const encoded = authorLabel ?? "";
  const stored = getMeta(database, "author_label");
  if (stored === null) {
    setMeta(database, "author_label", encoded);
    return authorLabel;
  }
  if (stored !== encoded) {
    fail(
      `Existing task author label ${stored || "(unlabeled)"} does not match ${encoded || "(unlabeled)"}`,
    );
  }
  return taskAuthorLabel(database);
}

function tableExists(database, tableName) {
  return Boolean(
    database
      .prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?")
      .get(tableName),
  );
}

function migrateStateSchema(database) {
  transaction(database, () => {
    for (const table of ["events", "batches"]) {
      if (
        !database
          .prepare(`PRAGMA table_info(${table})`)
          .all()
          .some((column) => column.name === "lane")
      ) {
        database.exec(`ALTER TABLE ${table} ADD COLUMN lane TEXT NOT NULL DEFAULT 'investigate'`);
      }
    }
  });
  transaction(database, () => {
    if (
      !database
        .prepare("PRAGMA table_info(events)")
        .all()
        .some((column) => column.name === "event_kind")
    ) {
      database.exec("ALTER TABLE events ADD COLUMN event_kind TEXT NOT NULL DEFAULT 'posted'");
    }
  });
  const operationColumns = database.prepare("PRAGMA table_info(operations)").all();
  if (
    operationColumns.some((column) => column.name === "post_id") &&
    operationColumns.some((column) => column.name === "status") &&
    operationColumns.some((column) => column.name === "skip_reason") &&
    getMeta(database, "batch_scoped_status_posts") === "1"
  ) {
    return;
  }
  transaction(database, () => {
    const currentOperationColumns = database.prepare("PRAGMA table_info(operations)").all();
    if (!currentOperationColumns.some((column) => column.name === "post_id")) {
      database.exec("ALTER TABLE operations ADD COLUMN post_id TEXT;");
    }
    if (!currentOperationColumns.some((column) => column.name === "status")) {
      database.exec(
        "ALTER TABLE operations ADD COLUMN status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'acknowledged', 'skipped'));",
      );
      database.exec("UPDATE operations SET status = 'acknowledged' WHERE post_id IS NOT NULL;");
    }
    if (!currentOperationColumns.some((column) => column.name === "skip_reason")) {
      database.exec("ALTER TABLE operations ADD COLUMN skip_reason TEXT;");
    }
    if (getMeta(database, "batch_scoped_status_posts") === "1") return;
    if (tableExists(database, "comment_statuses")) {
      const rows = database
        .prepare(
          `SELECT b.id AS batch_id, e.comment_ref,
            b.created_at AS batch_created_at,
            o.idempotency_key AS operation_key, o.post_id AS operation_post_id,
            s.idempotency_key AS legacy_key, s.post_id AS legacy_post_id,
            s.updated_at AS legacy_updated_at
          FROM batches b
          JOIN (
            SELECT DISTINCT batch_id, comment_ref FROM events WHERE batch_id IS NOT NULL
          ) e ON e.batch_id = b.id
          LEFT JOIN operations o ON o.batch_id = b.id AND o.comment_ref = e.comment_ref
          LEFT JOIN comment_statuses s ON s.comment_ref = e.comment_ref
          WHERE b.status != 'completed' AND b.attempts > 0
          ORDER BY e.comment_ref,
            CASE b.status WHEN 'in_flight' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
            b.created_at DESC`,
        )
        .all();
      const migratedCommentRefs = new Set();
      for (const row of rows) {
        const useLegacyStatus =
          !migratedCommentRefs.has(row.comment_ref) &&
          row.legacy_key &&
          row.legacy_updated_at >= row.batch_created_at;
        if (useLegacyStatus) migratedCommentRefs.add(row.comment_ref);
        if (row.operation_key) {
          if (useLegacyStatus && row.operation_post_id === null && row.legacy_post_id !== null) {
            database
              .prepare("UPDATE operations SET post_id = ? WHERE batch_id = ? AND comment_ref = ?")
              .run(row.legacy_post_id, row.batch_id, row.comment_ref);
          }
          continue;
        }
        database
          .prepare(
            `INSERT INTO operations(
              batch_id, comment_ref, idempotency_key, post_id, status, skip_reason
            ) VALUES (?, ?, ?, ?, ?, NULL)`,
          )
          .run(
            row.batch_id,
            row.comment_ref,
            useLegacyStatus
              ? row.legacy_key
              : `${getMeta(database, "task_id") ?? "task"}:${row.batch_id}:${randomUUID()}`,
            useLegacyStatus ? row.legacy_post_id : null,
            useLegacyStatus && row.legacy_post_id !== null ? "acknowledged" : "pending",
          );
      }
    }
    setMeta(database, "batch_scoped_status_posts", "1");
  });
}

function ensureBatchOperations(database, batchId) {
  const commentRefs = database
    .prepare("SELECT DISTINCT comment_ref FROM events WHERE batch_id = ? ORDER BY comment_ref")
    .all(batchId)
    .map((operation) => operation.comment_ref);
  for (let index = 0; index < commentRefs.length; index += 1) {
    database
      .prepare(
        `INSERT OR IGNORE INTO operations(
          batch_id, comment_ref, idempotency_key, post_id, status, skip_reason
        ) VALUES (?, ?, ?, NULL, 'pending', NULL)`,
      )
      .run(batchId, commentRefs[index], `${getMeta(database, "task_id")}:${batchId}:${index + 1}`);
  }
}

function batchStatusOperations(database, batchId) {
  return database
    .prepare(
      `SELECT comment_ref, post_id, status, skip_reason FROM operations
      WHERE batch_id = ? ORDER BY comment_ref`,
    )
    .all(batchId)
    .map((operation) => ({
      commentRef: operation.comment_ref,
      statusPostId: operation.post_id ?? null,
      status: operation.status,
      skipReason: operation.skip_reason ?? null,
    }));
}

function quarantinedBatches(database) {
  return database
    .prepare(
      `SELECT id, pull_request_url, attempts, last_error
      FROM batches WHERE status = 'quarantined' ORDER BY created_at`,
    )
    .all()
    .map((batch) => ({
      batchId: batch.id,
      pullRequest: batch.pull_request_url,
      attempts: Number(batch.attempts),
      error: batch.last_error,
      operations: batchStatusOperations(database, batch.id),
    }));
}

function initialize(database, options) {
  if (options["own-mode"] !== undefined)
    fail("Task modes were removed; use each post's change permission");
  const ownMode = "per-comment";
  const expectedLogin = options["expected-login"] ?? "";
  return transaction(database, () => {
    const existingTaskId = getMeta(database, "task_id");
    if (existingTaskId) {
      if (
        getMeta(database, "own_mode") !== ownMode ||
        getMeta(database, "expected_login") !== expectedLogin
      ) {
        fail("Existing task policy does not match the requested immutable policy");
      }
      return existingTaskId;
    }
    const taskId = randomUUID();
    setMeta(database, "task_id", taskId);
    setMeta(database, "own_mode", ownMode);
    setMeta(database, "expected_login", expectedLogin);
    setMeta(database, "last_sequence", "0");
    setMeta(database, "watch_ownership_schema", "1");
    setMeta(database, "watch_ownership_status", "pending");
    return taskId;
  });
}

function localAuthority(database) {
  const taskId = getMeta(database, "task_id");
  if (!taskId) fail("State database is not initialized");
  if (getMeta(database, "watch_ownership_schema") !== "1") {
    fail("Legacy watch state cannot be resumed safely; initialize a new watch task");
  }
  const generationRaw = getMeta(database, "watch_generation");
  const databaseId = getMeta(database, "database_id");
  if (!generationRaw || !databaseId || getMeta(database, "watch_ownership_status") !== "active") {
    fail("Watch task is not activated; run watch-state activate for this new task");
  }
  const generation = Number(generationRaw);
  if (!Number.isSafeInteger(generation) || generation < 1)
    fail("Stored watch generation is invalid");
  return { taskId, generation, databaseId };
}

function rvwCommandFailure(command, result) {
  return JSON.stringify({
    command,
    exitCode: result.code,
    signal: result.signal,
    output: result.json,
    stderr: result.stderr.trim() || null,
    stdout: result.json ? null : result.stdout.trim() || null,
  });
}

async function activateOwnership(database) {
  assertPermissionPolicy(database);
  const taskId = getMeta(database, "task_id");
  if (!taskId) fail("State database is not initialized");
  if (getMeta(database, "watch_ownership_schema") !== "1") {
    fail("Legacy watch state cannot be activated safely; initialize a new watch task");
  }
  const result = await runRvw(["comment", "watch-task", "activate", "--task-id", taskId, "--json"]);
  if (!successfulJson(result)) {
    fail(
      `rvw watch task activation failed: ${rvwCommandFailure("comment watch-task activate", result)}`,
    );
  }
  const authority = result.json;
  if (
    authority.taskId !== taskId ||
    typeof authority.databaseId !== "string" ||
    !/^[0-9a-f]{32}$/.test(authority.databaseId) ||
    !Number.isSafeInteger(authority.generation) ||
    authority.generation < 1
  ) {
    fail("rvw watch task activation returned an invalid authority");
  }
  transaction(database, () => {
    const existingDatabaseId = getMeta(database, "database_id");
    const existingGeneration = getMeta(database, "watch_generation");
    if (existingDatabaseId && existingDatabaseId !== authority.databaseId) {
      fail("State belongs to another rvw database");
    }
    if (existingGeneration && Number(existingGeneration) !== authority.generation) {
      fail("State is bound to another watch generation");
    }
    setMeta(database, "database_id", authority.databaseId);
    setMeta(database, "watch_generation", String(authority.generation));
    setMeta(database, "watch_ownership_status", "active");
  });
  return localAuthority(database);
}

async function verifyOwnership(database) {
  const authority = localAuthority(database);
  assertPermissionPolicy(database);
  const result = await runRvw([
    "comment",
    "watch-task",
    "verify",
    "--task-id",
    authority.taskId,
    "--generation",
    String(authority.generation),
    "--json",
  ]);
  if (!successfulJson(result)) {
    fail(
      `rvw watch task verification failed: ${rvwCommandFailure("comment watch-task verify", result)}`,
      result.json?.error?.code === "WATCH_TASK_SUPERSEDED" ? "authority" : undefined,
    );
  }
  if (
    result.json.taskId !== authority.taskId ||
    result.json.generation !== authority.generation ||
    result.json.databaseId !== authority.databaseId ||
    result.json.status !== "active"
  ) {
    fail("rvw watch task verification returned a different authority", "authority");
  }
  return authority;
}

async function acquireSharedWriteReservation(database, leaseId, writeKey) {
  const authority = localAuthority(database);
  const canonicalWriteKey = normalizeWriteKey(writeKey);
  const result = await runRvw([
    "comment",
    "watch-task",
    "reserve-write",
    "--task-id",
    authority.taskId,
    "--generation",
    String(authority.generation),
    "--lease-id",
    leaseId,
    "--write-key",
    canonicalWriteKey,
    "--json",
  ]);
  if (!successfulJson(result)) {
    fail(
      `rvw writer reservation failed: ${rvwCommandFailure("comment watch-task reserve-write", result)}`,
      result.json?.error?.code === "WATCH_TASK_SUPERSEDED" ? "authority" : undefined,
    );
  }
  if (
    result.json.taskId !== authority.taskId ||
    result.json.generation !== authority.generation ||
    result.json.databaseId !== authority.databaseId ||
    result.json.leaseId !== leaseId ||
    result.json.writeKey !== canonicalWriteKey ||
    (result.json.status !== "reserved" && result.json.status !== "existing")
  ) {
    fail("rvw writer reservation returned a different reservation");
  }
  return result.json;
}

async function releaseSharedWriteReservation(database, leaseId) {
  const authority = localAuthority(database);
  const result = await runRvw([
    "comment",
    "watch-task",
    "release-write",
    "--task-id",
    authority.taskId,
    "--generation",
    String(authority.generation),
    "--lease-id",
    leaseId,
    "--json",
  ]);
  if (!successfulJson(result)) {
    fail(
      `rvw writer release failed: ${rvwCommandFailure("comment watch-task release-write", result)}`,
    );
  }
  if (
    result.json.taskId !== authority.taskId ||
    result.json.generation !== authority.generation ||
    result.json.databaseId !== authority.databaseId ||
    result.json.leaseId !== leaseId ||
    (result.json.status !== "released" && result.json.status !== "absent")
  ) {
    fail("rvw writer release returned a different reservation");
  }
  return result.json;
}

function ingestReady(database, frame) {
  if (
    typeof frame.databaseId !== "string" ||
    !/^[0-9a-f]{32}$/.test(frame.databaseId) ||
    typeof frame.cursor !== "string" ||
    frame.cursor.length === 0
  ) {
    fail("Invalid ready frame");
  }
  return transaction(database, () => {
    const databaseId = getMeta(database, "database_id");
    if (databaseId && databaseId !== frame.databaseId)
      fail("State belongs to another rvw database");
    const cursor = getMeta(database, "cursor");
    if (cursor && cursor !== frame.cursor) fail("Ready cursor does not match durable task cursor");
    setMeta(database, "database_id", frame.databaseId);
    if (!cursor) setMeta(database, "cursor", frame.cursor);
    return { status: "ready", cursor: frame.cursor };
  });
}

function ingestEvent(database, frame) {
  const event = frame.event;
  if (
    typeof frame.cursor !== "string" ||
    !event ||
    !Number.isSafeInteger(event.sequence) ||
    event.sequence < 1 ||
    typeof event.postId !== "string" ||
    typeof event.commentRef !== "string" ||
    typeof event.pullRequestUrl !== "string" ||
    typeof event.deleted !== "boolean" ||
    (event.allowChanges !== undefined && typeof event.allowChanges !== "boolean") ||
    (event.kind !== undefined && !["posted", "permission-changed"].includes(event.kind))
  ) {
    fail("Invalid comment-posted frame");
  }
  return transaction(database, () => {
    if (!getMeta(database, "database_id")) fail("Ingest a ready frame before events");
    const existing = database
      .prepare("SELECT * FROM events WHERE sequence = ?")
      .get(event.sequence);
    if (existing) {
      if (existing.cursor !== frame.cursor || existing.post_id !== event.postId) {
        fail("Event sequence was reused with different content");
      }
      return { status: "duplicate", sequence: event.sequence, cursor: getMeta(database, "cursor") };
    }
    const lastSequence = Number(getMeta(database, "last_sequence") ?? "0");
    if (event.sequence <= lastSequence) fail("Out-of-order event was not previously stored");
    const suppressed =
      event.kind !== "permission-changed" &&
      database
        .prepare("SELECT 1 AS present FROM suppressed_posts WHERE post_id = ?")
        .get(event.postId);
    // Re-evaluate the original request under its new permission, without duplicating queued work.
    if (event.kind === "permission-changed") {
      database
        .prepare("UPDATE events SET status = 'completed' WHERE post_id = ? AND batch_id IS NULL")
        .run(event.postId);
    }
    const status = event.deleted || suppressed ? "completed" : "pending";
    const lane = event.allowChanges === true ? "change" : "investigate";
    const now = new Date().toISOString();
    database
      .prepare(
        `INSERT INTO events(
          sequence, cursor, post_id, comment_ref, pull_request_url, deleted,
          status, batch_id, created_at, updated_at, lane, event_kind
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
      )
      .run(
        event.sequence,
        frame.cursor,
        event.postId,
        event.commentRef,
        event.pullRequestUrl,
        event.deleted ? 1 : 0,
        status,
        now,
        now,
        lane,
        event.kind ?? "posted",
      );
    // Keep the original status post ID even on a deleted replay. A retry must
    // recognize a removed reply and skip it instead of creating a replacement.
    setMeta(database, "last_sequence", String(event.sequence));
    setMeta(database, "cursor", frame.cursor);
    return {
      status: event.deleted ? "deleted" : suppressed ? "suppressed" : "queued",
      sequence: event.sequence,
      cursor: frame.cursor,
    };
  });
}

function listPermissionPending(database) {
  const now = new Date().toISOString();
  const rows = database
    .prepare(
      `
    SELECT b.pull_request_url, b.id AS batch_id, b.lane, count(*) AS event_count, min(e.sequence) AS first_sequence
    FROM batches b JOIN events e ON e.batch_id = b.id AND e.status = 'pending'
    WHERE b.status = 'pending' AND (b.next_attempt_at IS NULL OR b.next_attempt_at <= ?)
    GROUP BY b.id
    UNION ALL
    SELECT pull_request_url, NULL AS batch_id, lane, count(*) AS event_count, min(sequence) AS first_sequence
    FROM events WHERE status = 'pending' AND batch_id IS NULL GROUP BY pull_request_url, lane
    ORDER BY first_sequence`,
    )
    .all(now);
  const active = new Set(
    database
      .prepare(
        "SELECT pull_request_url FROM batches WHERE status = 'in_flight' AND lane = 'change'",
      )
      .all()
      .map((row) => row.pull_request_url),
  );
  const seen = new Set();
  return rows
    .filter((row) => {
      const key = `${row.pull_request_url}:${row.lane}`;
      if ((row.lane === "change" && active.has(row.pull_request_url)) || seen.has(key))
        return false;
      // A retry backoff must preserve write order for this PR.
      if (
        row.lane === "change" &&
        database
          .prepare(
            `SELECT 1 FROM batches WHERE pull_request_url = ? AND lane = 'change' AND status = 'pending' AND next_attempt_at > ?`,
          )
          .get(row.pull_request_url, now)
      )
        return false;
      seen.add(key);
      return true;
    })
    .map((row) => ({
      pullRequest: row.pull_request_url,
      batchId: row.batch_id,
      lane: row.lane,
      eventCount: Number(row.event_count),
      firstSequence: Number(row.first_sequence),
      commentRefs: database
        .prepare(
          `SELECT DISTINCT comment_ref FROM events WHERE status = 'pending' AND
      ((? IS NOT NULL AND batch_id = ?) OR (? IS NULL AND batch_id IS NULL AND pull_request_url = ? AND lane = ?))`,
        )
        .all(row.batch_id, row.batch_id, row.batch_id, row.pull_request_url, row.lane)
        .map((event) => event.comment_ref),
    }));
}

function listPending(database) {
  return listPermissionPending(database);
}

function listWork(database) {
  const inFlight = database
    .prepare("SELECT count(*) AS count FROM batches WHERE status = 'in_flight'")
    .get();
  return {
    inFlight: Number(inFlight.count),
    activeLeases: inFlightLeaseIds(database),
    changeInFlight: Number(
      database
        .prepare(
          "SELECT count(*) AS count FROM batches WHERE status = 'in_flight' AND lane = 'change'",
        )
        .get().count,
    ),
    pending: listPending(database),
  };
}

async function waitForPending(database, options) {
  const intervalMs = positiveIntegerOption(options, "interval-ms", 250);
  const follow = options.follow === true;
  let wasNonEmpty = false;
  do {
    const pending = listPending(database);
    const isNonEmpty = pending.length > 0;
    if (isNonEmpty && !wasNonEmpty) {
      write({
        ok: true,
        type: "pending",
        pullRequests: pending.map((batch) => batch.pullRequest),
        pending,
      });
      if (!follow) return;
    }
    wasNonEmpty = isNonEmpty;
    await waitFor(intervalMs);
  } while (follow || !wasNonEmpty);
}

function normalizeWriteKey(writeKey) {
  if (typeof writeKey !== "string" || !/^[^/#\s]+\/[^/#\s]+(?:#[^/#\s]+)?$/.test(writeKey)) {
    fail("--write-key must be owner/repository or owner/repository#percent-encoded-branch");
  }
  const [repositoryKey, branchKey] = writeKey.split("#");
  if (!branchKey) return repositoryKey.toLowerCase();
  let decoded;
  try {
    decoded = decodeURIComponent(branchKey);
  } catch (error) {
    if (!(error instanceof URIError)) throw error;
    fail("--write-key must be owner/repository or owner/repository#percent-encoded-branch");
  }
  return repositoryKey.toLowerCase() + `#${encodeURIComponent(decoded)}`;
}

function createBatch(database, pullRequestUrl, now, lane) {
  const batchId = randomUUID();
  const events = database
    .prepare(
      `SELECT sequence, comment_ref FROM events
      WHERE pull_request_url = ? AND status = 'pending' AND batch_id IS NULL AND (? IS NULL OR lane = ?)
      ORDER BY sequence`,
    )
    .all(pullRequestUrl, lane, lane);
  if (events.length === 0) fail("No pending events for Pull Request");
  database
    .prepare(
      `INSERT INTO batches(
        id, pull_request_url, status, attempts, next_attempt_at, lease_id,
        write_key, last_error, created_at, updated_at, lane
      ) VALUES (?, ?, 'pending', 0, NULL, NULL, NULL, NULL, ?, ?, ?)`,
    )
    .run(batchId, pullRequestUrl, now, now, lane ?? "investigate");
  database
    .prepare(
      "UPDATE events SET batch_id = ?, updated_at = ? WHERE pull_request_url = ? AND status = 'pending' AND batch_id IS NULL AND (? IS NULL OR lane = ?)",
    )
    .run(batchId, now, pullRequestUrl, lane, lane);
  ensureBatchOperations(database, batchId);
  return batchId;
}

function claim(database, pullRequestUrl, requestedAuthorLabel, requestedLane) {
  return transaction(database, () => {
    const authorLabel =
      requestedAuthorLabel === undefined
        ? taskAuthorLabel(database)
        : bindTaskAuthorLabel(database, requestedAuthorLabel);
    const now = new Date().toISOString();
    const lane = requestedLane ?? "investigate";
    if (!["investigate", "change"].includes(lane)) fail("Invalid work lane");
    if (
      lane === "change" &&
      database
        .prepare(
          "SELECT 1 FROM batches WHERE pull_request_url = ? AND status = 'in_flight' AND lane = 'change'",
        )
        .get(pullRequestUrl)
    )
      fail("Pull Request already has a change worker");
    let batch = database
      .prepare(
        `SELECT * FROM batches
        WHERE pull_request_url = ? AND status = 'pending' AND lane = ?
          AND (lane = 'change' OR next_attempt_at IS NULL OR next_attempt_at <= ?)
        ORDER BY created_at LIMIT 1`,
      )
      .get(pullRequestUrl, lane, now);
    if (batch?.next_attempt_at && batch.next_attempt_at > now) fail("Batch retry is not due yet");
    const batchId = batch?.id ?? createBatch(database, pullRequestUrl, now, lane);
    batch = database.prepare("SELECT * FROM batches WHERE id = ?").get(batchId);
    const leaseId = randomUUID();
    database
      .prepare(
        `UPDATE batches SET status = 'in_flight', attempts = attempts + 1,
          lease_id = ?, write_key = NULL, updated_at = ? WHERE id = ?`,
      )
      .run(leaseId, now, batchId);
    const events = database
      .prepare(
        `SELECT sequence, post_id, comment_ref, pull_request_url, lane
        FROM events WHERE batch_id = ? AND status = 'pending' ORDER BY sequence`,
      )
      .all(batchId)
      .map((event) => ({
        sequence: Number(event.sequence),
        postId: event.post_id,
        commentRef: event.comment_ref,
        pullRequestUrl: event.pull_request_url,
        allowChanges: event.lane === "change",
      }));
    ensureBatchOperations(database, batchId);
    const operations = database
      .prepare(
        `SELECT comment_ref, idempotency_key, post_id, status FROM operations
        WHERE batch_id = ? AND status != 'skipped' ORDER BY comment_ref`,
      )
      .all(batchId)
      .map((operation) => ({
        commentRef: operation.comment_ref,
        idempotencyKey: operation.idempotency_key,
        statusPostId: operation.post_id,
        status: operation.status,
      }));
    return {
      leaseId,
      batchId,
      pullRequest: pullRequestUrl,
      attempts: Number(batch.attempts) + 1,
      writeKey: null,
      lane: batch.lane,
      authorLabel,
      events,
      operations,
    };
  });
}

function recordWriteReservation(database, leaseId, writeKey) {
  const canonicalWriteKey = normalizeWriteKey(writeKey);
  return transaction(database, () => {
    if (getMeta(database, "own_mode") !== "per-comment") {
      fail(
        "Legacy task modes cannot claim new work; recover existing leases and initialize a new task",
      );
    }
    const batch = database
      .prepare("SELECT * FROM batches WHERE lease_id = ? AND status = 'in_flight'")
      .get(leaseId);
    if (!batch) fail("Active lease was not found");
    if (batch.write_key !== null && batch.write_key !== canonicalWriteKey) {
      fail(`Active lease already owns repository ${batch.write_key}`);
    }
    try {
      database
        .prepare("UPDATE batches SET write_key = ?, updated_at = ? WHERE id = ?")
        .run(canonicalWriteKey, new Date().toISOString(), batch.id);
    } catch (error) {
      if (String(error).includes("UNIQUE constraint failed")) {
        fail(`Another write-capable batch owns repository ${canonicalWriteKey}`);
      }
      throw error;
    }
    return {
      leaseId,
      batchId: batch.id,
      pullRequest: batch.pull_request_url,
      writeKey: canonicalWriteKey,
      status: batch.write_key === canonicalWriteKey ? "existing" : "reserved",
    };
  });
}

function abandonClaim(database, leaseId) {
  return transaction(database, () => {
    const batch = database
      .prepare("SELECT * FROM batches WHERE lease_id = ? AND status = 'in_flight'")
      .get(leaseId);
    if (!batch) return;
    database
      .prepare(
        `UPDATE batches SET status = 'pending', attempts = MAX(attempts - 1, 0),
          lease_id = NULL, write_key = NULL, next_attempt_at = NULL, updated_at = ?
        WHERE id = ?`,
      )
      .run(new Date().toISOString(), batch.id);
  });
}

async function reserveWrite(database, leaseId, writeKey, purpose = "code") {
  if (!["code", "artifact"].includes(purpose)) fail("purpose must be code or artifact");
  normalizeWriteKey(writeKey);
  assertPermissionPolicy(database);
  if (getMeta(database, "own_mode") === "per-comment") {
    const batch = database
      .prepare("SELECT * FROM batches WHERE lease_id = ? AND status = 'in_flight'")
      .get(leaseId);
    if (!batch) fail("Active lease was not found");
    if (purpose === "code" && batch.lane !== "change") fail("This lease has no change permission");
    const events = database
      .prepare("SELECT post_id, comment_ref FROM events WHERE batch_id = ? AND status = 'pending'")
      .all(batch.id);
    let allowed = false;
    for (const event of events) {
      const result = await runRvw(["comment", "get", event.comment_ref, "--json"]);
      if (!successfulJson(result)) fail("Cannot verify current comment permission");
      if (
        !result.json.comment.resolved &&
        result.json.comment.posts.some(
          (post) =>
            post.id === event.post_id && (purpose === "artifact" || post.allowChanges === true),
        )
      )
        allowed = true;
    }
    if (!allowed)
      fail(
        purpose === "artifact"
          ? "Artifact request is no longer actionable"
          : "Change permission was revoked or the request is no longer actionable",
      );
  }
  const reservation = await acquireSharedWriteReservation(database, leaseId, writeKey);
  try {
    return {
      ...recordWriteReservation(database, leaseId, reservation.writeKey),
      status: reservation.status,
      purpose,
    };
  } catch (error) {
    await releaseSharedWriteReservation(database, leaseId);
    throw error;
  }
}

function assertPermissionPolicy(database) {
  if (getMeta(database, "own_mode") !== "per-comment") {
    fail(
      "Legacy task modes cannot claim new work; recover existing leases and initialize a new task",
    );
  }
}

function assertActiveLease(database, leaseId) {
  const batch = database
    .prepare("SELECT id, write_key FROM batches WHERE lease_id = ? AND status = 'in_flight'")
    .get(leaseId);
  if (!batch) fail("Active lease was not found");
  return batch;
}

function acknowledge(database, leaseId, input) {
  if (typeof input.commentRef !== "string" || input.commentRef.length === 0) {
    fail("commentRef is required");
  }
  if (typeof input.postId !== "string" || input.postId.length === 0) fail("postId is required");
  const withdrawn = input.withdrawnPostIds ?? [];
  if (!Array.isArray(withdrawn) || withdrawn.some((id) => typeof id !== "string" || !id)) {
    fail("withdrawnPostIds must contain post IDs");
  }
  return transaction(database, () => {
    const batch = database
      .prepare("SELECT * FROM batches WHERE lease_id = ? AND status = 'in_flight'")
      .get(leaseId);
    if (!batch) fail("Active lease was not found");
    const operation = database
      .prepare("SELECT post_id, status FROM operations WHERE batch_id = ? AND comment_ref = ?")
      .get(batch.id, input.commentRef);
    if (!operation) fail("Comment is not part of the active lease");
    if (operation.status === "skipped") fail("Batch operation was already skipped");
    const now = new Date().toISOString();
    if (operation.post_id !== null && operation.post_id !== input.postId) {
      fail("Batch operation already has another status post");
    }
    // Keep the pending triggers used by guarded delivery identical to the
    // surviving requests dispatched for this thread.
    for (const postId of withdrawn) {
      database
        .prepare(
          `UPDATE events SET status = 'completed', updated_at = ?
          WHERE batch_id = ? AND comment_ref = ? AND post_id = ? AND status = 'pending'`,
        )
        .run(now, batch.id, input.commentRef, postId);
    }
    database
      .prepare(
        `UPDATE operations SET post_id = ?, status = 'acknowledged', skip_reason = NULL
        WHERE batch_id = ? AND comment_ref = ?`,
      )
      .run(input.postId, batch.id, input.commentRef);
    database
      .prepare("INSERT OR IGNORE INTO suppressed_posts(post_id, created_at) VALUES (?, ?)")
      .run(input.postId, now);
    database
      .prepare(
        "UPDATE events SET status = 'completed', updated_at = ? WHERE post_id = ? AND status = 'pending' AND event_kind = 'posted'",
      )
      .run(now, input.postId);
    return {
      batchId: batch.id,
      commentRef: input.commentRef,
      statusPostId: input.postId,
      status: operation.post_id === null ? "recorded" : "existing",
    };
  });
}

function skipOperation(database, leaseId, input) {
  if (typeof input.commentRef !== "string" || input.commentRef.length === 0) {
    fail("commentRef is required");
  }
  if (!["resolved", "gone", "permission-revoked", "status-changed"].includes(input.reason)) {
    fail("reason must be resolved, gone, permission-revoked, or status-changed");
  }
  return transaction(database, () => {
    const batch = database
      .prepare("SELECT * FROM batches WHERE lease_id = ? AND status = 'in_flight'")
      .get(leaseId);
    if (!batch) fail("Active lease was not found");
    const operation = database
      .prepare(
        `SELECT status, skip_reason FROM operations
        WHERE batch_id = ? AND comment_ref = ?`,
      )
      .get(batch.id, input.commentRef);
    if (!operation) fail("Comment is not part of the active lease");
    if (operation.status === "skipped" && operation.skip_reason !== input.reason) {
      fail("Batch operation was already skipped for another reason");
    }
    const now = new Date().toISOString();
    database
      .prepare(
        `UPDATE operations SET status = 'skipped', skip_reason = ?
        WHERE batch_id = ? AND comment_ref = ?`,
      )
      .run(input.reason, batch.id, input.commentRef);
    database
      .prepare(
        `UPDATE events SET status = 'completed', updated_at = ?
        WHERE batch_id = ? AND comment_ref = ? AND status = 'pending'`,
      )
      .run(now, batch.id, input.commentRef);
    const remaining = database
      .prepare(
        `SELECT count(*) AS count FROM operations
        WHERE batch_id = ? AND status != 'skipped'`,
      )
      .get(batch.id);
    const batchCompleted = Number(remaining.count) === 0;
    return {
      batchId: batch.id,
      commentRef: input.commentRef,
      status: "skipped",
      reason: input.reason,
      batchCompleted,
    };
  });
}

function completePostIds(input) {
  const postIds = Array.isArray(input.postIds) ? [...new Set(input.postIds)] : [];
  if (postIds.some((postId) => typeof postId !== "string" || postId.length === 0)) {
    fail("postIds must contain strings");
  }
  return postIds;
}

function complete(database, leaseId, input) {
  const postIds = completePostIds(input);
  return transaction(database, () => {
    const batch = assertActiveLease(database, leaseId);
    return markCompleted(database, batch.id, postIds);
  });
}

function markCompleted(database, batchId, postIds) {
  const now = new Date().toISOString();
  for (const postId of postIds) {
    database
      .prepare("INSERT OR IGNORE INTO suppressed_posts(post_id, created_at) VALUES (?, ?)")
      .run(postId, now);
    database
      .prepare(
        "UPDATE events SET status = 'completed', updated_at = ? WHERE post_id = ? AND status = 'pending' AND event_kind = 'posted'",
      )
      .run(now, postId);
  }
  database
    .prepare(
      "UPDATE events SET status = 'completed', updated_at = ? WHERE batch_id = ? AND status = 'pending'",
    )
    .run(now, batchId);
  database
    .prepare(
      `UPDATE batches SET status = 'completed', lease_id = NULL, write_key = NULL,
          next_attempt_at = NULL, updated_at = ? WHERE id = ?`,
    )
    .run(now, batchId);
  return { batchId, status: "completed", suppressedPostIds: postIds };
}

// The local lease must not be failed, recovered or upgraded to an Artifact writer between
// validation and delivery. Only the short guarded edit runs under the state lock. The CLI
// separately checks the shared watcher generation and source versions in the rvw DB.
async function finishInvestigation(database, leaseId, input) {
  const { commentRef, statusPostId, expectedInvestigation, body, relatedCommitOid, references } =
    input;
  const { taskId, generation } = localAuthority(database);
  database.exec("BEGIN IMMEDIATE");
  try {
    const batch = database
      .prepare("SELECT * FROM batches WHERE lease_id = ? AND status = 'in_flight'")
      .get(leaseId);
    if (
      !batch ||
      batch.lane !== "investigate" ||
      batch.write_key !== null ||
      batch.pull_request_url !== input.pullRequest
    )
      fail("Not a live read-only investigation");
    const operations = batchStatusOperations(database, batch.id).filter(
      (op) => op.status !== "skipped",
    );
    const [op] = operations;
    if (
      operations.length !== 1 ||
      op.status !== "acknowledged" ||
      op.commentRef !== commentRef ||
      op.statusPostId !== statusPostId
    )
      fail("Investigation status post mismatch");
    const events = database
      .prepare(
        "SELECT post_id FROM events WHERE batch_id = ? AND status = 'pending' ORDER BY sequence",
      )
      .all(batch.id);
    if (
      !events.length ||
      events.length !== expectedInvestigation?.triggers?.length ||
      events.some((event, index) => event.post_id !== expectedInvestigation.triggers[index].postId)
    )
      fail("Investigation trigger mismatch");
    // Leave headroom under the 5 s task DB busy timeout. Expire at the server too:
    // terminating a CLI cannot cancel a request already accepted by the socket.
    const timeoutMs = 3500;
    const edit = await runRvw(
      ["comment", "edit", commentRef, "--post", statusPostId, "--stdin", "--json"],
      {
        timeoutMs,
        input: {
          body,
          relatedCommitOid,
          references,
          expectedInvestigation: { ...expectedInvestigation, expiresAtMs: Date.now() + timeoutMs },
          watchTask: { taskId, generation },
        },
      },
    );
    if (!successfulJson(edit) || edit.json.post?.id !== statusPostId) {
      const code = edit.json?.error?.code;
      fail(
        "Guarded investigation edit failed: " + (code ?? "no confirmation"),
        code === "WATCH_TASK_SUPERSEDED" ? "authority" : undefined,
      );
    }
    const result = markCompleted(database, batch.id, []);
    database.exec("COMMIT");
    return { ...result, updatedAt: edit.json.post.updatedAt };
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

function validateFailureInput(input) {
  if (typeof input.error !== "string" || input.error.length === 0) fail("error is required");
}

function failLease(database, leaseId, input) {
  validateFailureInput(input);
  return transaction(database, () => {
    const batch = database
      .prepare("SELECT * FROM batches WHERE lease_id = ? AND status = 'in_flight'")
      .get(leaseId);
    if (!batch) fail("Active lease was not found");
    const attempts = Number(batch.attempts);
    const retryable = input.retryable !== false;
    const quarantine = !retryable || attempts >= 3;
    const delaySeconds = attempts === 1 ? 10 : 60;
    const now = new Date();
    const nextAttemptAt = quarantine
      ? null
      : new Date(now.getTime() + delaySeconds * 1_000).toISOString();
    database
      .prepare(
        `UPDATE batches SET status = ?, next_attempt_at = ?, lease_id = NULL,
          write_key = NULL, last_error = ?, updated_at = ? WHERE id = ?`,
      )
      .run(
        quarantine ? "quarantined" : "pending",
        nextAttemptAt,
        input.error,
        now.toISOString(),
        batch.id,
      );
    return {
      batchId: batch.id,
      status: quarantine ? "quarantined" : "pending",
      attempts,
      nextAttemptAt,
      ...(quarantine ? { operations: batchStatusOperations(database, batch.id) } : {}),
    };
  });
}

function recover(database) {
  return transaction(database, () => {
    const batches = database.prepare("SELECT * FROM batches WHERE status = 'in_flight'").all();
    const now = new Date().toISOString();
    let pending = 0;
    let quarantined = 0;
    for (const batch of batches) {
      // A crash after the last skip but before complete leaves no pending
      // events, so this batch can never be picked up by the pending queue.
      const operations = batchStatusOperations(database, batch.id);
      if (operations.length && operations.every((operation) => operation.status === "skipped")) {
        markCompleted(database, batch.id, []);
        continue;
      }
      const quarantine = Number(batch.attempts) >= 3;
      database
        .prepare(
          `UPDATE batches SET status = ?, next_attempt_at = ?, lease_id = NULL,
            write_key = NULL, last_error = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          quarantine ? "quarantined" : "pending",
          quarantine ? null : now,
          "Worker was interrupted before reporting a final result",
          now,
          batch.id,
        );
      if (quarantine) quarantined += 1;
      else pending += 1;
    }
    return {
      recovered: batches.length,
      pending,
      quarantined,
      quarantinedBatches: quarantinedBatches(database),
    };
  });
}

function inFlightLeaseIds(database) {
  return database
    .prepare("SELECT lease_id FROM batches WHERE status = 'in_flight' AND lease_id IS NOT NULL")
    .all()
    .map((batch) => batch.lease_id);
}

function status(database) {
  const batchCounts = Object.fromEntries(
    database
      .prepare("SELECT status, count(*) AS count FROM batches GROUP BY status")
      .all()
      .map((row) => [row.status, Number(row.count)]),
  );
  const unbatched = database
    .prepare("SELECT count(*) AS count FROM events WHERE status = 'pending' AND batch_id IS NULL")
    .get();
  const inFlightBatches = database
    .prepare(
      `SELECT id, pull_request_url, attempts, lease_id, write_key, updated_at, lane
      FROM batches WHERE status = 'in_flight' ORDER BY created_at`,
    )
    .all()
    .map((batch) => ({
      batchId: batch.id,
      leaseId: batch.lease_id,
      pullRequest: batch.pull_request_url,
      attempts: Number(batch.attempts),
      writeKey: batch.write_key,
      lane: batch.lane,
      updatedAt: batch.updated_at,
      operations: batchStatusOperations(database, batch.id),
    }));
  const ownershipSchema = getMeta(database, "watch_ownership_schema");
  const watchGeneration = getMeta(database, "watch_generation");
  const ownership =
    ownershipSchema !== "1"
      ? "legacy"
      : getMeta(database, "watch_ownership_status") === "active" && watchGeneration !== null
        ? "active"
        : "pending";
  return {
    taskId: getMeta(database, "task_id"),
    databaseId: getMeta(database, "database_id"),
    watchGeneration: watchGeneration === null ? null : Number(watchGeneration),
    watchOwnership: ownership,
    cursor: getMeta(database, "cursor"),
    authorLabel: taskAuthorLabel(database),
    authorLabelBound: getMeta(database, "author_label") !== null,
    expectedGitHubLogin: getMeta(database, "expected_login") || null,
    ownPullRequests: getMeta(database, "own_mode"),
    otherPullRequests: "investigate-reply-and-local-artifacts",
    batches: {
      pending: batchCounts.pending ?? 0,
      inFlight: batchCounts.in_flight ?? 0,
      completed: batchCounts.completed ?? 0,
      quarantined: batchCounts.quarantined ?? 0,
      unbatchedEvents: Number(unbatched.count),
    },
    inFlightBatches,
    quarantinedBatches: quarantinedBatches(database),
  };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command) fail("A command is required");
  const options = parseOptions(rest);
  const statePath = required(options, "state");
  const { database, absolute } = openState(statePath, command === "init");
  try {
    if (command === "init") {
      const taskId = initialize(database, options);
      write({ ok: true, state: absolute, taskId, ...status(database) });
      return;
    }
    if (!getMeta(database, "task_id")) fail("State database is not initialized");
    if (command === "activate") {
      write({ ok: true, ...(await activateOwnership(database)) });
      return;
    }
    if (command === "verify") {
      write({ ok: true, status: "active", ...(await verifyOwnership(database)) });
      return;
    }
    if (command === "ingest") {
      const frame = await readInput();
      const result =
        frame.type === "ready"
          ? ingestReady(database, frame)
          : frame.type === "comment-posted"
            ? ingestEvent(database, frame)
            : frame.type === "stopped"
              ? { status: "stopped", cursor: getMeta(database, "cursor") }
              : fail("Unsupported watch frame");
      write({ ok: true, ...result });
      return;
    }
    if (command === "list") {
      write({ ok: true, ...listWork(database) });
      return;
    }
    if (command === "wait") {
      await waitForPending(database, options);
      return;
    }
    if (command === "claim") {
      const { taskId, generation } = await verifyOwnership(database);
      const watchTask = { taskId, generation };
      if (options["author-label"] !== undefined && options["no-author-label"] === true) {
        fail("Pass either --author-label or --no-author-label, not both");
      }
      const requestedAuthorLabel =
        options["author-label"] !== undefined
          ? options["author-label"]
          : options["no-author-label"] === true
            ? null
            : undefined;
      if (options["write-key"] !== undefined) {
        assertPermissionPolicy(database);
        normalizeWriteKey(options["write-key"]);
      }
      const claimed = claim(
        database,
        required(options, "pull-request"),
        requestedAuthorLabel,
        options.lane,
      );
      if (options["write-key"] === undefined) {
        write({ ok: true, ...claimed, watchTask });
        return;
      }
      try {
        const reservation = await reserveWrite(database, claimed.leaseId, options["write-key"]);
        write({ ok: true, ...claimed, watchTask, writeKey: reservation.writeKey });
      } catch (error) {
        abandonClaim(database, claimed.leaseId);
        throw error;
      }
      return;
    }
    if (command === "reserve-write") {
      write({
        ok: true,
        ...(await reserveWrite(
          database,
          required(options, "lease"),
          required(options, "write-key"),
          options.purpose,
        )),
      });
      return;
    }
    if (command === "finish-investigation") {
      const input = await readInput();
      write({
        ok: true,
        ...(await finishInvestigation(database, required(options, "lease"), input)),
      });
      return;
    }
    if (command === "complete") {
      const leaseId = required(options, "lease");
      const input = await readInput();
      completePostIds(input);
      const batch = assertActiveLease(database, leaseId);
      if (batch.write_key !== null) await releaseSharedWriteReservation(database, leaseId);
      write({ ok: true, ...complete(database, leaseId, input) });
      return;
    }
    if (command === "ack") {
      write({ ok: true, ...acknowledge(database, required(options, "lease"), await readInput()) });
      return;
    }
    if (command === "skip") {
      write({
        ok: true,
        ...skipOperation(database, required(options, "lease"), await readInput()),
      });
      return;
    }
    if (command === "fail") {
      const leaseId = required(options, "lease");
      const input = await readInput();
      validateFailureInput(input);
      const batch = assertActiveLease(database, leaseId);
      if (batch.write_key !== null) await releaseSharedWriteReservation(database, leaseId);
      write({ ok: true, ...failLease(database, leaseId, input) });
      return;
    }
    if (command === "recover") {
      for (const leaseId of inFlightLeaseIds(database)) {
        await releaseSharedWriteReservation(database, leaseId);
      }
      write({ ok: true, ...recover(database) });
      return;
    }
    if (command === "status") {
      write({ ok: true, state: absolute, ...status(database) });
      return;
    }
    fail(`Unknown command: ${command}`);
  } finally {
    database.close();
  }
}

try {
  await main();
} catch (error) {
  const body = { ok: false, error: String(error) };
  if (typeof error?.domain === "string") body.domain = error.domain;
  process.stderr.write(`${JSON.stringify(body)}\n`);
  process.exitCode = 1;
}
