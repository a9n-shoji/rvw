#!/usr/bin/env node

import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import {
  chmodSync,
  linkSync,
  lstatSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { investigationQueue } from "./investigation-queue.mjs";
import { runRvw, spawnRvw, successfulJson } from "./rvw-command.mjs";

const EXIT_WATCH = 20;
const EXIT_SEQUENCE = 21;
const EXIT_INGEST = 22;
const EXIT_AUTO_ACK = 23;
const EXIT_ALREADY_RUNNING = 24;
const DEFAULT_MAX_IN_FLIGHT = 1;
const DEFAULT_AUTO_ACK_POLL_MS = 250;
const DEFAULT_AUTHORITY_POLL_MS = 1_000;
const MAX_AUTHOR_LABEL_CHARACTERS = 100;
const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const stateScript = path.join(scriptDirectory, "watch-state.mjs");
const autoAckScript = path.join(scriptDirectory, "auto-ack.mjs");
const DRIVER_LOCK_SUFFIX = ".watch-driver.lock";

class DriverError extends Error {
  constructor(message, exitCode, details = null) {
    super(message);
    this.exitCode = exitCode;
    this.details = details;
  }
}

function parseArguments(values) {
  let state = null;
  let autoAck = false;
  let autoFinish = false;
  let maxInFlight = DEFAULT_MAX_IN_FLIGHT;
  let maxInFlightProvided = false;
  let authorLabel = null;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === "--auto-finish") {
      autoFinish = true;
      continue;
    }
    if (value === "--auto-ack") {
      autoAck = true;
      continue;
    }
    if (value === "--max-in-flight") {
      const next = values[index + 1];
      if (!next || next.startsWith("--")) {
        throw new DriverError("--max-in-flight requires an integer", EXIT_WATCH);
      }
      maxInFlight = Number(next);
      maxInFlightProvided = true;
      if (!Number.isSafeInteger(maxInFlight) || maxInFlight < 1 || maxInFlight > 64) {
        throw new DriverError("--max-in-flight must be an integer from 1 through 64", EXIT_WATCH);
      }
      index += 1;
      continue;
    }
    if (value === "--author-label") {
      const next = values[index + 1];
      if (!next || next.startsWith("--") || next.length > MAX_AUTHOR_LABEL_CHARACTERS) {
        throw new DriverError(
          `--author-label must contain 1 through ${MAX_AUTHOR_LABEL_CHARACTERS} characters`,
          EXIT_WATCH,
        );
      }
      authorLabel = next;
      index += 1;
      continue;
    }
    if (value === "--state") {
      const next = values[index + 1];
      if (!next || next.startsWith("--")) {
        throw new DriverError("--state requires a path", EXIT_WATCH);
      }
      state = next;
      index += 1;
      continue;
    }
    if (!value.startsWith("--") && state === null) {
      state = value;
      continue;
    }
    throw new DriverError(`Unexpected argument: ${value}`, EXIT_WATCH);
  }
  if (!state) throw new DriverError("Pass the task state database path", EXIT_WATCH);
  if (!autoAck && maxInFlightProvided) {
    throw new DriverError("--max-in-flight requires --auto-ack", EXIT_WATCH);
  }
  if (!autoAck && authorLabel !== null) {
    throw new DriverError("--author-label requires --auto-ack", EXIT_WATCH);
  }
  if (autoFinish && !autoAck)
    throw new DriverError("--auto-finish requires --auto-ack", EXIT_WATCH);
  return { state: path.resolve(state), autoAck, autoFinish, maxInFlight, authorLabel };
}

async function runNodeScript(script, args, input) {
  const child = spawn(process.execPath, [script, ...args], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const stdout = [];
  const stderr = [];
  child.stdout.on("data", (chunk) => stdout.push(chunk));
  child.stderr.on("data", (chunk) => stderr.push(chunk));
  child.stdin.end(input === undefined ? undefined : JSON.stringify(input));
  const status = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  const stdoutText = Buffer.concat(stdout).toString("utf8");
  const stderrText = Buffer.concat(stderr).toString("utf8");
  let json = null;
  try {
    json = JSON.parse(stdoutText);
  } catch {
    // The caller selects the appropriate driver exit contract.
  }
  return { ...status, stdout: stdoutText, stderr: stderrText, json };
}

async function stateCommand(state, command, args = [], input) {
  const result = await runNodeScript(stateScript, [command, "--state", state, ...args], input);
  if (result.code !== 0 || !result.json?.ok) {
    throw new DriverError(`watch-state ${command} failed`, EXIT_INGEST, result);
  }
  return result.json;
}

function write(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function fileIdentity(filePath) {
  try {
    const stat = lstatSync(filePath);
    return { dev: stat.dev, ino: stat.ino };
  } catch {
    return null;
  }
}

function unlinkIfOwned(filePath, identity) {
  const current = fileIdentity(filePath);
  if (!identity || !current || current.dev !== identity.dev || current.ino !== identity.ino) return;
  try {
    unlinkSync(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== "ESRCH";
  }
}

function lockOwner(lockPath) {
  try {
    const value = JSON.parse(readFileSync(lockPath, "utf8"));
    return Number.isInteger(value?.pid) && value.pid > 0 ? value : null;
  } catch {
    return null;
  }
}

function acquireDriverLock(state) {
  const canonicalState = realpathSync(state);
  const lockPath = `${canonicalState}${DRIVER_LOCK_SUFFIX}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const stagingPath = `${lockPath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      writeFileSync(
        stagingPath,
        `${JSON.stringify({ pid: process.pid, state: canonicalState, startedAt: new Date().toISOString() })}\n`,
        { flag: "wx", mode: 0o600 },
      );
      chmodSync(stagingPath, 0o600);
      linkSync(stagingPath, lockPath);
    } catch (error) {
      try {
        unlinkSync(stagingPath);
      } catch (unlinkError) {
        if (unlinkError.code !== "ENOENT") throw unlinkError;
      }
      if (error.code !== "EEXIST") throw error;
      const observedIdentity = fileIdentity(lockPath);
      const owner = lockOwner(lockPath);
      // Preserve unreadable locks rather than risking two live drivers.
      if (!owner || processIsAlive(owner.pid)) {
        throw new DriverError(
          "Another watch-driver process already owns this task state",
          EXIT_ALREADY_RUNNING,
          {
            state: canonicalState,
            lockPath,
            ownerPid: owner?.pid ?? null,
          },
        );
      }
      unlinkIfOwned(lockPath, observedIdentity);
      continue;
    }
    try {
      const identity = fileIdentity(lockPath);
      if (!identity) throw new Error("Could not verify the watch-driver owner lock");
      unlinkSync(stagingPath);
      return { identity, path: lockPath };
    } catch (error) {
      const stagingIdentity = fileIdentity(stagingPath);
      unlinkIfOwned(lockPath, stagingIdentity);
      try {
        unlinkSync(stagingPath);
      } catch (unlinkError) {
        if (unlinkError.code !== "ENOENT") throw unlinkError;
      }
      throw error;
    }
  }
  throw new DriverError("Could not acquire the watch-driver owner lock", EXIT_ALREADY_RUNNING, {
    state: canonicalState,
    lockPath,
  });
}

function releaseDriverLock(lock) {
  unlinkIfOwned(lock.path, lock.identity);
}

async function dispatchAutoAck({ state, authorLabel, investigations }, pullRequest, lane) {
  const args = ["--state", state, "--pull-request", pullRequest];
  if (lane) args.push("--lane", lane);
  if (authorLabel !== null) args.push("--author-label", authorLabel);
  const result = await runNodeScript(autoAckScript, args);
  if (result.code !== 0 || !result.json?.ok) {
    // Authority loss is a state failure even when auto-ack observes it. DB fencing
    // already refuses the claim; the exit code must not depend on which process noticed.
    if (result.json?.domain === "authority") {
      throw new DriverError("watch-state verify failed", EXIT_INGEST, result);
    }
    throw new DriverError(`auto-ack failed for ${pullRequest}`, EXIT_AUTO_ACK, result);
  }
  if (result.json.type === "acknowledged") {
    const dispatch = investigations?.offer(result.json) ?? result.json;
    write({ ...dispatch, type: "batch-acknowledged" });
    return;
  }
  if (result.json.type === "skipped") {
    write({ ...result.json, type: "batch-skipped" });
    return;
  }
  throw new DriverError(
    `auto-ack returned an invalid result for ${pullRequest}`,
    EXIT_AUTO_ACK,
    result,
  );
}

async function dispatchPendingAutoAcks(config, stopping) {
  const { state, maxInFlight, investigations } = config;
  await stateCommand(state, "verify");
  const work = await stateCommand(state, "list");
  const inFlight = Number(work.inFlight);
  if (!Number.isSafeInteger(inFlight) || inFlight < 0 || !Array.isArray(work.pending)) {
    throw new DriverError("watch-state list returned invalid work capacity", EXIT_INGEST, work);
  }
  await investigations?.drain(work.activeLeases);
  let available = Math.max(0, maxInFlight - inFlight);
  let changes = Number(work.changeInFlight ?? 0);
  // Keep one guaranteed slot for investigation whenever there is parallel capacity.
  const changeLimit = Math.max(1, maxInFlight - 1);
  const pending = [...work.pending].sort(
    (a, b) => Number(a.lane === "change") - Number(b.lane === "change"),
  );
  for (const batch of pending) {
    if (stopping.requested || available === 0) break;
    if (batch.lane === "change" && changes >= changeLimit) continue;
    await dispatchAutoAck(config, batch.pullRequest, batch.lane);
    available -= 1;
    if (batch.lane === "change") changes += 1;
  }
}

async function assertTaskAuthorLabel(state, authorLabel) {
  const current = await stateCommand(state, "status");
  if (!current.authorLabelBound || current.authorLabel === authorLabel) return;
  throw new DriverError(
    `Existing task author label ${current.authorLabel ?? "(unlabeled)"} does not match ${authorLabel ?? "(unlabeled)"}`,
    EXIT_AUTO_ACK,
    {
      state,
      expectedAuthorLabel: current.authorLabel,
      receivedAuthorLabel: authorLabel,
    },
  );
}

async function processFrame(config, frame) {
  const { state, autoAck, maxInFlight, authorLabel, investigations, intervalMs } = config;
  if (!frame || typeof frame !== "object" || typeof frame.type !== "string") {
    throw new DriverError("Invalid RFC 7464 frame", EXIT_SEQUENCE, frame);
  }
  if (frame.type === "error") {
    throw new DriverError("rvw comment watch returned an error frame", EXIT_WATCH, frame);
  }
  const ingested = await stateCommand(state, "ingest", [], frame);
  if (frame.type === "ready") {
    write({
      ok: true,
      type: "watch-ready",
      cursor: ingested.cursor,
      databaseId: frame.databaseId,
      anchoredAtCurrent: frame.anchoredAtCurrent,
      autoAck,
      autoFinish: Boolean(investigations),
      intervalMs,
      maxInFlight: autoAck ? maxInFlight : null,
      authorLabel: autoAck ? authorLabel : null,
    });
  } else if (frame.type === "comment-posted" && ingested.status === "queued") {
    if (!autoAck) {
      write({
        ok: true,
        type: "pending",
        pullRequest: frame.event.pullRequestUrl,
        commentRef: frame.event.commentRef,
        cursor: ingested.cursor,
      });
    }
  }
}

function autoAckPollMilliseconds() {
  const configured = Number(
    process.env.RVW_WATCH_AUTO_ACK_POLL_MS ?? String(DEFAULT_AUTO_ACK_POLL_MS),
  );
  return Number.isSafeInteger(configured) && configured >= 10 && configured <= 60_000
    ? configured
    : DEFAULT_AUTO_ACK_POLL_MS;
}

function authorityPollMilliseconds() {
  const configured = Number(
    process.env.RVW_WATCH_AUTHORITY_POLL_MS ?? String(DEFAULT_AUTHORITY_POLL_MS),
  );
  return Number.isSafeInteger(configured) && configured >= 10 && configured <= 60_000
    ? configured
    : DEFAULT_AUTHORITY_POLL_MS;
}

async function runWatchOnce(config, stopping) {
  const { state, autoAck, intervalMs } = config;
  await stateCommand(state, "verify");
  const current = await stateCommand(state, "status");
  // A stop during recovery can arrive before we have a child to signal.
  if (stopping.requested) return;
  const args = ["comment", "watch"];
  if (current.cursor) args.push("--after", current.cursor);
  if (intervalMs < 1000) args.push("--interval-ms", String(intervalMs));
  else args.push("--interval", "1");
  args.push("--json-seq");
  const child = spawnRvw(args);
  stopping.child = child;
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
    process.stderr.write(chunk);
  });
  const statusPromise = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal }));
  });
  child.stdin.end();
  let autoAckPump = null;
  let autoAckError = null;
  let authorityCheck = null;
  let authorityError = null;
  const pumpAutoAcks = async () => {
    if (!autoAck || stopping.requested) return;
    if (autoAckPump) return autoAckPump;
    autoAckPump = dispatchPendingAutoAcks(config, stopping);
    try {
      await autoAckPump;
    } catch (error) {
      autoAckError ??= error;
      child.kill("SIGTERM");
      throw error;
    } finally {
      autoAckPump = null;
    }
  };
  const autoAckTimer = autoAck
    ? setInterval(() => void pumpAutoAcks().catch(() => undefined), autoAckPollMilliseconds())
    : null;
  const checkAuthority = async () => {
    if (autoAck || stopping.requested || authorityCheck) return authorityCheck;
    authorityCheck = stateCommand(state, "verify");
    try {
      await authorityCheck;
    } catch (error) {
      authorityError ??= error;
      child.kill("SIGTERM");
      throw error;
    } finally {
      authorityCheck = null;
    }
  };
  const authorityTimer = !autoAck
    ? setInterval(() => void checkAuthority().catch(() => undefined), authorityPollMilliseconds())
    : null;
  const decoder = new StringDecoder("utf8");
  let buffered = "";
  let readySeen = false;
  let stoppedSeen = false;
  try {
    for await (const chunk of child.stdout) {
      buffered += decoder.write(chunk);
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const rawLine of lines) {
        if (!rawLine) continue;
        if (!rawLine.startsWith("\u001e")) {
          throw new DriverError("RFC 7464 frame does not start with RS", EXIT_SEQUENCE, rawLine);
        }
        let frame;
        try {
          frame = JSON.parse(rawLine.slice(1));
        } catch (error) {
          throw new DriverError("RFC 7464 frame is not valid JSON", EXIT_SEQUENCE, String(error));
        }
        readySeen ||= frame.type === "ready";
        stoppedSeen ||= frame.type === "stopped";
        await processFrame(config, frame);
      }
      await pumpAutoAcks();
    }
    buffered += decoder.end();
    if (buffered.trim()) {
      throw new DriverError(
        "rvw comment watch ended with a truncated frame",
        EXIT_SEQUENCE,
        buffered,
      );
    }
    const status = await statusPromise;
    if (autoAckPump) await autoAckPump.catch(() => undefined);
    if (authorityCheck) await authorityCheck.catch(() => undefined);
    if (autoAckError) throw autoAckError;
    if (authorityError) throw authorityError;
    stopping.child = null;
    return { ...status, stderr, readySeen, stoppedSeen };
  } catch (error) {
    child.kill("SIGTERM");
    await statusPromise.catch(() => undefined);
    stopping.child = null;
    throw error;
  } finally {
    if (autoAckTimer) clearInterval(autoAckTimer);
    if (authorityTimer) clearInterval(authorityTimer);
  }
}

function retryDelay(attempt) {
  const base = Number(process.env.RVW_WATCH_DRIVER_RETRY_MS ?? "1000");
  const safeBase = Number.isFinite(base) && base >= 0 ? base : 1000;
  return Math.min(safeBase * 2 ** Math.max(0, attempt - 1), 30_000);
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  const { state, autoAck, autoFinish, authorLabel } = options;
  const driverLock = acquireDriverLock(state);
  try {
    await stateCommand(state, "verify");
    if (autoAck) await assertTaskAuthorLabel(state, authorLabel);
    const protocol = autoFinish ? await runRvw(["protocol", "--json"]) : null;
    if (protocol && !successfulJson(protocol))
      throw new DriverError("rvw protocol failed", EXIT_WATCH);
    const capabilities = protocol?.json?.capabilities ?? [];
    const config = {
      ...options,
      intervalMs: capabilities.includes("comment.watchIntervalMs") ? 100 : 1000,
      investigations: capabilities.includes("comment.investigationGuard")
        ? investigationQueue(state, options.maxInFlight, write, async (leaseId, input) => {
            const result = await runNodeScript(
              stateScript,
              ["finish-investigation", "--state", state, "--lease", leaseId],
              input,
            );
            if (result.code === 0 && result.json?.status === "completed") return result.json;
            let failure;
            try {
              failure = JSON.parse(result.stderr);
            } catch {
              /* Unknown edit outcome. */
            }
            if (failure?.domain === "authority") {
              const error = new DriverError("watch-state verify failed", EXIT_INGEST, failure);
              error.domain = "authority";
              throw error;
            }
            throw new Error("Investigation delivery failed");
          })
        : null,
    };
    const stopping = { requested: false, child: null };
    const stop = () => {
      if (stopping.requested) return;
      stopping.requested = true;
      config.investigations?.stopIntake();
      stopping.child?.kill("SIGTERM");
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    const maxRestarts = Number(process.env.RVW_WATCH_DRIVER_MAX_RESTARTS ?? "5");
    let restarts = 0;
    try {
      while (!stopping.requested) {
        const startedAt = Date.now();
        if (autoAck) await dispatchPendingAutoAcks(config, stopping);
        if (stopping.requested) break;
        const result = await runWatchOnce(config, stopping);
        if (stopping.requested) break;
        if (Date.now() - startedAt >= 30_000) restarts = 0;
        restarts += 1;
        if (restarts > maxRestarts) {
          throw new DriverError(
            "rvw comment watch exceeded its reconnect limit",
            EXIT_WATCH,
            result,
          );
        }
        const delayMs = retryDelay(restarts);
        write({
          ok: true,
          type: "reconnecting",
          attempt: restarts,
          delayMs,
          lastExitCode: result.code,
          lastSignal: result.signal,
          readySeen: result.readySeen,
        });
        await delay(delayMs);
      }
      if (config.investigations) {
        const work = await stateCommand(state, "list");
        await config.investigations.drain(work.activeLeases);
      }
    } finally {
      config.investigations?.close();
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    }
  } finally {
    releaseDriverLock(driverLock);
  }
}

try {
  await main();
} catch (error) {
  const exitCode = error instanceof DriverError ? error.exitCode : EXIT_WATCH;
  process.stderr.write(
    `${JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      details: error?.details ?? null,
      exitCode,
    })}\n`,
  );
  process.exitCode = exitCode;
}
