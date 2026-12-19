#!/usr/bin/env node

import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

const prefix = ".rvw-investigation-";
const heading = "📝 調査結果\n\n";
const oid = /^[a-f0-9]{40,64}$/i;
const maxRequest = 64 * 1024 * 1024;
const maxResult = 8 * 1024 * 1024;
const privateFile = { flag: "wx", mode: 0o600 };

function check(condition) {
  if (!condition) throw new Error("Invalid investigation handoff");
}

function text(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function keys(value, required, optional = []) {
  check(value && typeof value === "object" && !Array.isArray(value));
  check(required.every((name) => Object.hasOwn(value, name)));
  check(Object.keys(value).every((name) => required.includes(name) || optional.includes(name)));
}

function singleInvestigation(batch) {
  check(batch?.lane === "investigate" && text(batch.leaseId) && text(batch.pullRequest));
  check(Array.isArray(batch.operations) && batch.operations.length === 1);
  const operation = batch.operations[0];
  check(text(operation?.commentRef) && operation.commentRef.startsWith("rvw://comment/"));
  return operation;
}

export function investigationKey(pullRequest, commentRef, thread) {
  check(text(thread?.latestHeadOid) && oid.test(thread.latestHeadOid));
  check(text(thread.comment?.target?.kind));
  const target = thread.comment.target;
  const identity = [
    pullRequest,
    commentRef,
    thread.latestHeadOid,
    thread.investigationContext,
    thread.exactSource?.sourceOid,
    thread.walkthrough?.sourceOid,
    thread.walkthrough?.updatedAt,
    thread.pullRequest?.githubUpdatedAt,
    thread.pullRequest?.title,
    target.kind,
    target.documentKind,
    target.path,
    target.sourceOid,
    target.sourceDocumentHash,
    target.artifactId,
    target.walkthroughId,
    target.startLine,
    target.endLine,
    target.htmlAnchor,
  ];
  return createHash("sha256").update(JSON.stringify(identity)).digest("hex");
}

export function createInvestigation(statePath, batch) {
  const { commentRef, thread } = singleInvestigation(batch);
  const key = investigationKey(batch.pullRequest, commentRef, thread);
  const data = JSON.stringify(batch);
  check(Buffer.byteLength(data) <= maxRequest);
  const directory = mkdtempSync(path.join(realpathSync(path.dirname(statePath)), prefix));
  const requestPath = path.join(directory, "request.json");
  const resultPath = path.join(directory, "result.json");
  try {
    writeFileSync(requestPath, data, privateFile);
    return { key, requestPath, resultPath };
  } catch (error) {
    discardInvestigation({ requestPath, resultPath });
    throw error;
  }
}

function directoryFor(requestPath) {
  const dir = path.dirname(requestPath);
  check(path.join(dir, "request.json") === requestPath && path.basename(dir).startsWith(prefix));
  check(realpathSync(dir) === dir);
  return dir;
}

// Check both before and after open. Never follow a replaced link or block the driver on a FIFO.
function readJson(file, limit, optional = false) {
  const before = lstatSync(file, { throwIfNoEntry: false });
  if (!before && optional) return undefined;
  check(before?.isFile() && before.size <= limit);
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    check(
      stat.isFile() && stat.dev === before.dev && stat.ino === before.ino && stat.size <= limit,
    );
    const data = Buffer.alloc(stat.size + 1);
    let bytes = 0;
    while (bytes < data.length) {
      const count = readSync(fd, data, bytes, data.length - bytes, null);
      if (!count) break;
      bytes += count;
    }
    check(bytes === stat.size);
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, bytes)));
  } catch {
    throw new Error("Unreadable investigation file");
  } finally {
    closeSync(fd);
  }
}

function validateReference(reference) {
  keys(reference, ["id", "label", "path"], ["description", "startLine", "endLine"]);
  const { id, label, path: file, startLine, endLine } = reference;
  check(text(id) && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(id));
  check(text(label) && label.length <= 200 && text(file) && file.length <= 4096);
  reference.description ??= null;
  check(
    reference.description === null ||
      (typeof reference.description === "string" && reference.description.length <= 1000),
  );
  if (startLine != null || endLine != null) {
    check(
      Number.isSafeInteger(startLine) &&
        Number.isSafeInteger(endLine) &&
        startLine > 0 &&
        endLine >= startLine,
    );
  }
}

const fields = ["body", "relatedCommitOid", "references"];

function validateResult(result) {
  keys(result, ["leaseId", "pullRequest", "outcomes"]);
  check(text(result.leaseId) && text(result.pullRequest));
  check(Array.isArray(result.outcomes) && result.outcomes.length === 1);
  const outcome = result.outcomes[0];
  keys(outcome, [...fields, "commentRef", "pushStatus", "pushedHeadOid", "synchronizedHeadOid"]);
  check(text(outcome.commentRef) && outcome.commentRef.startsWith("rvw://comment/"));
  check(
    outcome.pushStatus === "not-needed" &&
      outcome.pushedHeadOid === null &&
      outcome.synchronizedHeadOid === null,
  );
  const { body, relatedCommitOid, references } = outcome;
  check(text(body) && body.startsWith(heading) && text(body.slice(heading.length)));
  check(body.isWellFormed() && Buffer.byteLength(body) <= 64 * 1024);
  check(Array.isArray(references) && references.length <= 200);
  check(
    relatedCommitOid === null
      ? !references.length
      : text(relatedCommitOid) && oid.test(relatedCommitOid),
  );
  references.forEach(validateReference);
  check(new Set(references.map((ref) => ref.id)).size === references.length);
  return result;
}

export function readOutcome({ requestPath, resultPath }) {
  check(resultPath === path.join(directoryFor(requestPath), "result.json"));
  const result = readJson(resultPath, maxResult, true);
  return result === undefined ? null : validateResult(result);
}

export function discardInvestigation({ requestPath, resultPath }) {
  if (!lstatSync(path.dirname(requestPath), { throwIfNoEntry: false })) return;
  const directory = directoryFor(requestPath);
  check(resultPath === path.join(directory, "result.json"));
  for (const file of [requestPath, resultPath]) {
    try {
      unlinkSync(file);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  try {
    rmdirSync(directory);
  } catch (error) {
    if (error.code !== "ENOTEMPTY") throw error;
  }
}

async function answer(args) {
  if (args.length === 2 && args[0] === "--text")
    return { body: args[1], relatedCommitOid: null, references: [] };
  check(!args.length || (args.length === 1 && args[0] === "--json"));
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    check(size <= maxResult);
    chunks.push(chunk);
  }
  const input = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
  return args.length ? JSON.parse(input) : { body: input, relatedCommitOid: null, references: [] };
}

async function submit(requestPath, ...args) {
  const dir = directoryFor(requestPath);
  const batch = readJson(requestPath, maxRequest);
  const { commentRef } = singleInvestigation(batch);
  const input = await answer(args);
  keys(input, fields);
  check(text(input.body));
  const outcome = {
    ...input,
    body: heading + input.body.replace(/\r?\n$/, ""),
    commentRef,
    pushStatus: "not-needed",
    pushedHeadOid: null,
    synchronizedHeadOid: null,
  };
  const result = validateResult({
    leaseId: batch.leaseId,
    pullRequest: batch.pullRequest,
    outcomes: [outcome],
  });
  const temp = path.join(dir, randomUUID());
  writeFileSync(temp, JSON.stringify(result), privateFile);
  try {
    // Linking publishes the whole file atomically, and fails if another answer already won.
    linkSync(temp, path.join(dir, "result.json"));
  } finally {
    unlinkSync(temp);
  }
}

if (import.meta.main) {
  try {
    await submit(...process.argv.slice(2));
    process.stdout.write('{"ok":true}\n');
  } catch {
    process.stderr.write(
      "Cannot submit investigation. Check the request, answer format and existing result.\n",
    );
    process.exitCode = 1;
  }
}
