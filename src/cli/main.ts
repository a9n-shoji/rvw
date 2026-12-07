import { importWalkthroughFiles } from "./walkthrough-import.js";
import { fork } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Command, InvalidArgumentError } from "commander";
import openBrowser from "open";
import { z } from "zod";
import { createRuntime, type Runtime } from "../application/runtime.js";
import { databasePathConfiguration } from "../infrastructure/db/database.js";
import {
  projectTopologyStructure,
  structureAuthoringWarnings,
  type StructureGraphContent,
} from "../domain/structure-projection.js";
import { SkillInstaller, type SkillPlatform } from "../infrastructure/skills/skill-installer.js";
import {
  APP_VERSION,
  DEFAULT_COMMENT_LIST_LIMIT,
  DEFAULT_COMMENT_WATCH_INTERVAL_SECONDS,
  DEFAULT_COMMENT_WATCH_LIMIT,
  DEFAULT_WALKTHROUGH_LIST_LIMIT,
  DEFAULT_PULL_REQUEST_LIST_LIMIT,
  DEFAULT_VIEWER_PORT,
  MAX_PULL_REQUEST_LIST_LIMIT,
  PROTOCOL_VERSION,
} from "../shared/constants.js";
import { canonicalInteger } from "../shared/canonical-integer.js";
import { parseCanonicalInteger } from "../shared/parse-canonical-integer.js";
import {
  asRvwError,
  RvwError,
  type RvwErrorCode,
  type SerializedRvwError,
} from "../shared/errors.js";
import {
  RUNTIME_STOPPING_REASON,
  startServer,
  type RunningServer,
} from "../server/start-server.js";
import {
  type AgentSocketResult,
  inspectAgentTransport,
  MAX_CLI_STDIN_BYTES,
  startRuntimeAgentSocket,
  stopRuntime,
  tryRuntimeViewerOpen,
  tryAgentSocketRequest,
  type AgentTransportStatus,
  type RunningRuntimeAgentSocket,
  type RuntimeAgentSocketHandler,
  type RuntimeViewerOpenInput,
  type RuntimeViewerOpenResult,
} from "../server/agent-socket.js";
import {
  formatCommentGetOutput,
  formatCommentListOutput,
  formatCommentWatchEvent,
} from "./comment-protocol.js";
import {
  commentCreateInputSchema,
  commentListOptionsSchema,
  commentPostEditInputSchema,
  commentReplyInputSchema,
  commentWatchOptionsSchema,
  pullRequestSyncInputSchema,
  structureContentInputSchema,
  structurePublishInputSchema,
  structureUpdateInputSchema,
  walkthroughPublishInputSchema,
  walkthroughListOptionsSchema,
  walkthroughUpdateInputSchema,
} from "./schemas.js";
import { formatWalkthroughListOutput } from "./walkthrough-protocol.js";

const MAX_STDIN_BYTES = MAX_CLI_STDIN_BYTES;
const OPEN_WORKER_READY_TIMEOUT_MS = 120_000;
const RUNTIME_REUSE_RETRY_MS = 50;
declare const __RVW_CLI_BUNDLE__: boolean | undefined;

interface OutputOptions {
  json?: boolean;
}

interface ViewerLaunchOptions {
  open: boolean;
  foreground?: boolean;
  port?: number;
}

export function viewerLaunchOptions(command: Command): ViewerLaunchOptions {
  let options = { ...command.opts<ViewerLaunchOptions>() };
  const parent = command.parent;
  for (const key of ["open", "foreground", "port"] as const) {
    if (
      command.getOptionValueSource(key) !== "cli" &&
      parent?.getOptionValueSource(key) === "cli"
    ) {
      options = { ...options, [key]: parent.opts<ViewerLaunchOptions>()[key] };
    }
  }
  return options;
}

function writeJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function structureAuthoringFeedback(structure: StructureGraphContent) {
  const layout = projectTopologyStructure(structure).diagnostics;
  return { layout, warnings: structureAuthoringWarnings(layout) };
}

function writeJsonSequence(value: unknown): void {
  process.stdout.write(`\u001e${JSON.stringify(value)}\n`);
}

export function waitForCommentWatchInterval(
  milliseconds: number,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(finish, milliseconds);
    signal.addEventListener("abort", finish);
    function finish(): void {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
  });
}

function writeOutput(options: OutputOptions, value: unknown, human: string): void {
  if (options.json) writeJson(value);
  else process.stdout.write(`${human}\n`);
}

function formatAgentTransportStatus(status: AgentTransportStatus): string {
  const lines = [
    `socket: ${status.socketPath} (${status.socketPathSource})`,
    `connection: ${status.connectionResult}`,
    `database: expected=${status.expectedDatabasePath}, socket=${status.socketDatabasePath ?? "none"}, selected=${status.selectedDatabasePath}`,
    `transport: ${status.selectedTransport}`,
    `fallback: ${status.fallbackReason ?? "none"}`,
  ];
  if (status.connectionDetails !== null) {
    lines.push(`connection details: ${JSON.stringify(status.connectionDetails)}`);
  }
  return lines.join("\n");
}

async function readStdinJson(): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    bytes += buffer.length;
    if (bytes > MAX_STDIN_BYTES) {
      throw new RvwError(
        "INVALID_INPUT",
        `stdin JSONは${MAX_STDIN_BYTES} bytes以下にしてください。`,
      );
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (error) {
    throw new RvwError("INVALID_INPUT", "stdinのJSONを解析できません。", { cause: error });
  }
}

export function parseListenPort(value: string): number {
  const port = parseCanonicalInteger(value, { min: 0, max: 65_535 });
  if (port === undefined) throw new InvalidArgumentError("portは0〜65535の整数です。");
  return port;
}

function parsePlatform(value: string): SkillPlatform {
  if (value === "codex" || value === "claude") return value;
  throw new InvalidArgumentError("platformはcodexまたはclaudeです。");
}

export type ServerShutdownReason = "signal" | "stop-command";

interface OpenWorkerError extends SerializedRvwError {
  status: number;
}

type OpenWorkerMessage = { type: "ready"; url: string } | { type: "error"; error: OpenWorkerError };

export interface BackgroundOpenChild {
  connected: boolean;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  off(event: string, listener: (...args: unknown[]) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
  disconnect(): void;
  unref(): void;
}

interface BackgroundOpenOptions {
  readyTimeoutMs?: number;
  browserTimeoutMs?: number;
}

interface BackgroundOpenDependencies {
  forkWorker?: (
    reference: string | undefined,
    port: number,
    requestedPort: number,
    list: boolean,
  ) => BackgroundOpenChild;
  launchBrowser?: (url: string) => Promise<unknown>;
  tryRuntimeOpen?: (
    input: RuntimeViewerOpenInput,
  ) => Promise<AgentSocketResult<RuntimeViewerOpenResult>>;
}

interface RuntimeStartupHandoffDependencies {
  startSocket?: (databaseFilePath: string) => Promise<RunningRuntimeAgentSocket>;
  tryRuntimeOpen?: (
    input: RuntimeViewerOpenInput,
    databaseFilePath: string,
  ) => Promise<AgentSocketResult<RuntimeViewerOpenResult>>;
  wait?: (milliseconds: number) => Promise<void>;
  now?: () => number;
  signal?: AbortSignal;
}

export type RuntimeStartupHandoffResult =
  | { kind: "owned"; agentSocket: RunningRuntimeAgentSocket }
  | { kind: "reused"; result: RuntimeViewerOpenResult };

function isRvwErrorCode(value: unknown): value is RvwErrorCode {
  return typeof value === "string";
}

function openWorkerMessage(value: unknown): OpenWorkerMessage | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  if (candidate.type === "ready" && typeof candidate.url === "string") {
    return { type: "ready", url: candidate.url };
  }
  if (candidate.type !== "error" || !candidate.error || typeof candidate.error !== "object") {
    return null;
  }
  const error = candidate.error as Record<string, unknown>;
  if (
    !isRvwErrorCode(error.code) ||
    typeof error.message !== "string" ||
    !Array.isArray(error.suggestions) ||
    !error.suggestions.every((suggestion) => typeof suggestion === "string") ||
    typeof error.status !== "number"
  ) {
    return null;
  }
  return {
    type: "error",
    error: {
      code: error.code,
      message: error.message,
      suggestions: error.suggestions,
      status: error.status,
      ...(error.details === undefined ? {} : { details: error.details }),
    },
  };
}

function errorFromOpenWorker(error: OpenWorkerError): RvwError {
  return new RvwError(error.code, error.message, {
    status: error.status,
    suggestions: error.suggestions,
    ...(error.details === undefined ? {} : { details: error.details }),
  });
}

function isRuntimeStoppingError(error: unknown): boolean {
  if (!(error instanceof RvwError) || error.code !== "PROCESS_FAILED") return false;
  if (!error.details || typeof error.details !== "object") return false;
  return (error.details as Record<string, unknown>).reason === RUNTIME_STOPPING_REASON;
}

export async function completeBackgroundOpen(
  child: BackgroundOpenChild,
  launchBrowser: (url: string) => Promise<unknown>,
  options: BackgroundOpenOptions = {},
): Promise<string> {
  const readyTimeoutMs = options.readyTimeoutMs ?? OPEN_WORKER_READY_TIMEOUT_MS;
  const browserTimeoutMs = options.browserTimeoutMs ?? 30_000;
  return await new Promise<string>((resolve, reject) => {
    let settled = false;
    let exited = false;
    let readyUrl: string | null = null;
    let browserOpened = false;
    let timer: ReturnType<typeof setTimeout>;

    const cleanup = (): void => {
      clearTimeout(timer);
      child.off("message", onMessage);
      child.off("error", onError);
      child.off("exit", onExit);
    };
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      cleanup();
      if (!exited) child.kill("SIGTERM");
      reject(asRvwError(error));
    };
    const finishIfReady = (): void => {
      if (settled || !readyUrl || !browserOpened) return;
      settled = true;
      cleanup();
      if (child.connected) child.disconnect();
      child.unref();
      resolve(readyUrl);
    };
    const scheduleTimeout = (timeoutMs: number, message: string): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        fail(
          new RvwError("PROCESS_TIMEOUT", message, {
            details: { timeoutMs },
          }),
        );
      }, timeoutMs);
    };
    const onMessage = (...args: unknown[]): void => {
      const message = openWorkerMessage(args[0]);
      if (!message || settled) return;
      if (message.type === "error") {
        fail(errorFromOpenWorker(message.error));
        return;
      }
      if (readyUrl !== null) return;
      readyUrl = message.url;
      scheduleTimeout(browserTimeoutMs, "ブラウザの起動がタイムアウトしました。");
      void launchBrowser(readyUrl)
        .then(() => {
          browserOpened = true;
          finishIfReady();
        })
        .catch(fail);
    };
    const onError = (...args: unknown[]): void => {
      fail(args[0]);
    };
    const onExit = (...args: unknown[]): void => {
      exited = true;
      const code = args[0];
      fail(
        new RvwError("PROCESS_FAILED", "バックグラウンドviewerが起動前に終了しました。", {
          details: { exitCode: typeof code === "number" ? code : null },
        }),
      );
    };

    child.on("message", onMessage);
    child.on("error", onError);
    child.on("exit", onExit);
    scheduleTimeout(readyTimeoutMs, "バックグラウンドviewerの準備がタイムアウトしました。");
  });
}

export interface TerminationSignalSession {
  readonly stopped: Promise<ServerShutdownReason>;
  /** True once the first signal or `requestStop()` has been accepted. */
  readonly stopRequested: boolean;
  /** Aborts in-flight git and gh when shutdown is accepted. */
  readonly signal: AbortSignal;
  /** Keep this signal owner until the abandoned startup work has settled. */
  retainUntil(settled: Promise<unknown>): void;
  /** Wait for work registered with `retainUntil`. */
  finishRetained(): Promise<void>;
  requestStop(): void;
  release(): void;
}

/** One SIGINT/SIGTERM owner for the whole runtime, including startup and browser launch. */
export function captureTerminationSignals(): TerminationSignalSession {
  let reason: ServerShutdownReason | undefined;
  let resolveStopped: (reason: ServerShutdownReason) => void = () => undefined;
  const stopped = new Promise<ServerShutdownReason>((resolve) => {
    resolveStopped = resolve;
  });
  const abort = new AbortController();
  const retained: Promise<unknown>[] = [];
  const finish = (next: ServerShutdownReason): void => {
    if (reason !== undefined) return;
    reason = next;
    abort.abort();
    resolveStopped(next);
  };
  const onSignal = (): void => finish("signal");
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  let released = false;
  return {
    stopped,
    signal: abort.signal,
    get stopRequested() {
      return reason !== undefined;
    },
    retainUntil(settled: Promise<unknown>) {
      retained.push(settled);
    },
    requestStop: () => finish("stop-command"),
    release() {
      if (released) return;
      released = true;
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
    },
    async finishRetained() {
      await Promise.allSettled(retained);
    },
  };
}

export async function runWithTerminationSignals(
  work: (signals: TerminationSignalSession) => Promise<void>,
  cleanup: () => void | Promise<void>,
): Promise<void> {
  const signals = captureTerminationSignals();
  try {
    await work(signals);
  } finally {
    try {
      await cleanup();
    } finally {
      try {
        await signals.finishRetained();
      } finally {
        signals.release();
      }
    }
  }
}

export async function openBrowserUnlessStopped(
  signals: TerminationSignalSession,
  open: () => Promise<unknown>,
): Promise<void> {
  // Startup can already have accepted SIGINT/SIGTERM before this wait. Launching then
  // would open a tab onto a runtime that is about to close.
  if (signals.stopRequested) return;
  let browserFailure: unknown;
  const opening = open().then(
    () => "opened" as const,
    (error: unknown) => {
      browserFailure = error;
      return "failed" as const;
    },
  );
  const outcome = await Promise.race([opening, signals.stopped.then(() => "stopped" as const)]);
  if (outcome === "failed") throw browserFailure;
  if (outcome === "stopped") return;
  await signals.stopped;
}

/**
 * Waits for startup work unless shutdown was already accepted.
 * A stop does not wait for the operation. Its later rejection is retained.
 * When this returns `completed: false`, the caller still disposes anything
 * the operation may create after the stop.
 */
export async function continueStartupUnlessStopped<T>(
  signals: TerminationSignalSession,
  operation: Promise<T>,
): Promise<{ completed: true; value: T } | { completed: false }> {
  let rejection: unknown;
  let rejected = false;
  const guarded = operation.then(
    (value) => value,
    (error: unknown) => {
      rejected = true;
      rejection = error;
      return undefined as T;
    },
  );
  if (!signals.stopRequested) {
    const outcome = await Promise.race([
      guarded.then(() => "done" as const),
      signals.stopped.then(() => "stopped" as const),
    ]);
    if (outcome === "done" && !signals.stopRequested) {
      if (rejected) throw rejection;
      return { completed: true, value: await guarded };
    }
  }
  return { completed: false };
}

function releaseOwnedStartupWhenSettled(
  startup: Promise<RuntimeStartupHandoffResult>,
): Promise<void> {
  return startup.then(
    async (value) => {
      if (value.kind === "owned") await value.agentSocket.releaseOwnership();
    },
    () => undefined,
  );
}

function releaseSocketWhenSettled(starting: Promise<RunningRuntimeAgentSocket>): Promise<void> {
  return starting.then(
    (socket) =>
      socket.releaseOwnership().then(
        () => undefined,
        () => undefined,
      ),
    () => undefined,
  );
}

function closeServerWhenListening(starting: Promise<RunningServer>): Promise<void> {
  return starting.then(
    (server) =>
      server.close().then(
        () => undefined,
        () => undefined,
      ),
    () => undefined,
  );
}

function startupAborted(): RvwError {
  return new RvwError("PROCESS_FAILED", "rvw runtimeの起動が中断されました。", {
    details: { reason: "aborted" },
  });
}

function staticDirectory(): string {
  const executableDirectory = path.dirname(path.resolve(process.argv[1] ?? process.cwd()));
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(moduleDirectory, "web"),
    path.resolve(executableDirectory, "web"),
    path.resolve(executableDirectory, "../dist/web"),
    path.resolve(process.cwd(), "dist/web"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!;
}

function forkOpenWorker(
  reference: string | undefined,
  port: number,
  requestedPort: number,
  list: boolean,
): BackgroundOpenChild {
  const modulePath = process.argv[1];
  if (!modulePath) {
    throw new RvwError("PROCESS_FAILED", "rvw CLIの実行pathを解決できませんでした。");
  }
  const args = ["__open-worker", "--port", String(port), "--requested-port", String(requestedPort)];
  if (reference !== undefined) args.push("--reference", reference);
  if (list) args.push("--list");
  return fork(path.resolve(modulePath), args, {
    cwd: process.cwd(),
    env: process.env,
    detached: true,
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
}

export async function startBackgroundOpen(
  reference: string | undefined,
  port: number | undefined,
  dependencies: BackgroundOpenDependencies = {},
  list = false,
): Promise<string> {
  const startupPort = port ?? DEFAULT_VIEWER_PORT;
  const requestedPort = port ?? 0;
  const input: RuntimeViewerOpenInput = {
    ...(reference === undefined ? {} : { reference }),
    ...(list ? { list: true } : {}),
    cwd: process.cwd(),
    requestedPort,
  };
  const launchBrowser = dependencies.launchBrowser ?? (async (url) => await openBrowser(url));
  let existing: AgentSocketResult<RuntimeViewerOpenResult> | null = null;
  try {
    existing = await (dependencies.tryRuntimeOpen ?? tryRuntimeViewerOpen)(input);
  } catch (error) {
    if (!isRuntimeStoppingError(error)) throw error;
  }
  if (existing?.available) {
    await launchBrowser(existing.result.url);
    return existing.result.url;
  }
  if (existing?.reason === "database-mismatch") {
    throw new RvwError(
      "AGENT_SOCKET_UNAVAILABLE",
      "起動中のrvw runtimeが別のdatabaseを使用しています。",
      { details: existing.details },
    );
  }
  const child = (dependencies.forkWorker ?? forkOpenWorker)(
    reference,
    startupPort,
    requestedPort,
    list,
  );
  return await completeBackgroundOpen(child, launchBrowser);
}

async function sendOpenWorkerMessage(message: OpenWorkerMessage): Promise<boolean> {
  if (!process.send || !process.connected) return false;
  return await new Promise<boolean>((resolve) => {
    try {
      process.send?.(message, (error) => resolve(error === null));
    } catch {
      resolve(false);
    }
  });
}

function runtimeViewerOpenInput(
  reference: string | undefined,
  cwd: string,
  requestedPort: number,
  list: boolean,
): RuntimeViewerOpenInput {
  return {
    ...(reference === undefined ? {} : { reference }),
    ...(list ? { list: true } : {}),
    cwd,
    requestedPort,
  };
}

export function createRuntimeAgentSocketHandler(
  activeRuntime: Runtime,
  running: RunningServer,
): RuntimeAgentSocketHandler {
  return {
    service: activeRuntime.service,
    openViewer: async (input) => {
      if (input.requestedPort !== 0 && input.requestedPort !== running.port) {
        throw new RvwError(
          "INVALID_INPUT",
          `同じdatabaseのrvw runtimeはport ${running.port} で起動済みです。`,
          {
            details: { activePort: running.port, requestedPort: input.requestedPort },
            suggestions: [
              "既存runtimeを停止してから指定portで再起動するか、--portを省略してください。",
            ],
          },
        );
      }
      const opened = input.list
        ? null
        : await activeRuntime.service.openPullRequest(input.reference, input.cwd);
      const url = new URL(running.origin);
      if (opened) url.searchParams.set("pullRequestId", opened.pullRequest.id);
      return {
        url: url.toString(),
        origin: running.origin,
        port: running.port,
        pullRequestId: opened?.pullRequest.id ?? null,
        ownerPid: process.pid,
      };
    },
  };
}

export async function closeOwnedRuntime(
  agentSocket: RunningRuntimeAgentSocket | undefined,
  running: RunningServer | undefined,
  activeRuntime: Runtime | undefined,
): Promise<void> {
  try {
    await agentSocket?.stopAccepting();
  } finally {
    try {
      await running?.close();
    } finally {
      try {
        activeRuntime?.close();
      } finally {
        await agentSocket?.releaseOwnership();
      }
    }
  }
}

export async function acquireRuntimeOrReuseExisting(
  input: RuntimeViewerOpenInput,
  databaseFilePath: string,
  timeoutMs = OPEN_WORKER_READY_TIMEOUT_MS,
  dependencies: RuntimeStartupHandoffDependencies = {},
): Promise<RuntimeStartupHandoffResult> {
  const startSocket = dependencies.startSocket ?? startRuntimeAgentSocket;
  const tryRuntimeOpen = dependencies.tryRuntimeOpen ?? tryRuntimeViewerOpen;
  const wait = dependencies.wait;
  const now = dependencies.now ?? Date.now;
  const signal = dependencies.signal;
  const deadline = now() + timeoutMs;
  const stopIfAborted = (): void => {
    if (signal?.aborted) throw startupAborted();
  };
  do {
    stopIfAborted();
    const candidate = await startSocket(databaseFilePath);
    if (signal?.aborted) {
      await candidate.releaseOwnership();
      throw startupAborted();
    }
    if (candidate.owned) return { kind: "owned", agentSocket: candidate };
    await candidate.close();

    let response: AgentSocketResult<RuntimeViewerOpenResult> | null = null;
    try {
      response = await tryRuntimeOpen(input, databaseFilePath);
    } catch (error) {
      if (!isRuntimeStoppingError(error)) throw error;
    }
    if (signal?.aborted) throw startupAborted();
    if (response?.available) return { kind: "reused", result: response.result };
    if (response?.reason === "database-mismatch") {
      throw new RvwError(
        "AGENT_SOCKET_UNAVAILABLE",
        "起動中のrvw runtimeが別のdatabaseを使用しています。",
        { details: response.details },
      );
    }
    await pauseForRetry(wait, RUNTIME_REUSE_RETRY_MS, signal);
  } while (now() < deadline);
  stopIfAborted();
  throw new RvwError("PROCESS_TIMEOUT", "起動中のrvw runtimeへの接続がタイムアウトしました。", {
    details: { timeoutMs },
  });
}

function delay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted || milliseconds <= 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const finish = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    signal?.addEventListener("abort", finish, { once: true });
  });
}

async function pauseForRetry(
  wait: ((milliseconds: number) => Promise<void>) | undefined,
  milliseconds: number,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (signal?.aborted) return;
  if (!wait) {
    await delay(milliseconds, signal);
    return;
  }
  if (!signal) {
    await wait(milliseconds);
    return;
  }
  await Promise.race([wait(milliseconds), delay(milliseconds, signal)]);
}

async function waitForWorkerParentDisconnect(): Promise<void> {
  if (!process.connected) return;
  await new Promise<void>((resolve) => process.once("disconnect", resolve));
}

async function serveOwnedRuntime(
  signals: TerminationSignalSession,
  runtimeFactory: (signal?: AbortSignal) => Runtime,
  reference: string | undefined,
  port: number,
  list: boolean,
  agentSocket: RunningRuntimeAgentSocket | undefined,
  state: { activeRuntime?: Runtime; running?: RunningServer },
  listen: typeof startServer = startServer,
): Promise<string | undefined> {
  state.activeRuntime = runtimeFactory(signals.signal);
  if (signals.stopRequested) return undefined;
  const opening = list
    ? Promise.resolve(null)
    : state.activeRuntime.service.openPullRequest(reference, process.cwd());
  const opened = await continueStartupUnlessStopped(signals, opening);
  if (!opened.completed || signals.stopRequested) {
    signals.retainUntil(opening);
    return undefined;
  }
  const serving = listen(state.activeRuntime.service, {
    port,
    staticDirectory: staticDirectory(),
  });
  const served = await continueStartupUnlessStopped(signals, serving);
  if (!served.completed) {
    signals.retainUntil(closeServerWhenListening(serving));
    return undefined;
  }
  state.running = served.value;
  if (signals.stopRequested) return undefined;
  agentSocket?.setHandler(createRuntimeAgentSocketHandler(state.activeRuntime, state.running));
  const url = new URL(state.running.origin);
  if (opened.value) url.searchParams.set("pullRequestId", opened.value.pullRequest.id);
  void agentSocket?.stopRequested.then(() => signals.requestStop());
  return url.toString();
}

export async function runOpenServer(
  runtimeFactory: (signal?: AbortSignal) => Runtime,
  reference: string | undefined,
  port: number | undefined,
  openAutomatically: boolean,
  useAgentSocket: boolean,
  reuseExisting: boolean,
  list = false,
): Promise<void> {
  const startupPort = port ?? DEFAULT_VIEWER_PORT;
  const requestedPort = port ?? 0;
  const state: { activeRuntime?: Runtime; running?: RunningServer } = {};
  let agentSocket: RunningRuntimeAgentSocket | undefined;
  await runWithTerminationSignals(
    async (signals) => {
      if (useAgentSocket) {
        const databaseFilePath = databasePathConfiguration().filePath;
        if (reuseExisting) {
          const acquiring = acquireRuntimeOrReuseExisting(
            runtimeViewerOpenInput(reference, process.cwd(), requestedPort, list),
            databaseFilePath,
            OPEN_WORKER_READY_TIMEOUT_MS,
            { signal: signals.signal },
          );
          const acquired = await continueStartupUnlessStopped(signals, acquiring);
          if (!acquired.completed) {
            signals.retainUntil(releaseOwnedStartupWhenSettled(acquiring));
            return;
          }
          if (acquired.value.kind === "owned") agentSocket = acquired.value.agentSocket;
          if (signals.stopRequested) return;
          if (acquired.value.kind === "reused") {
            process.stdout.write(`rvw: ${acquired.value.result.url}\n`);
            return;
          }
        } else {
          const starting = startRuntimeAgentSocket(databaseFilePath);
          const started = await continueStartupUnlessStopped(signals, starting);
          if (!started.completed) {
            signals.retainUntil(releaseSocketWhenSettled(starting));
            return;
          }
          agentSocket = started.value;
          if (signals.stopRequested) return;
          if (!agentSocket.owned) {
            throw new RvwError(
              "PROCESS_FAILED",
              "同じdatabaseのrvw runtimeが既に起動中のためforeground serverを開始できません。",
              {
                suggestions: [
                  "通常のrvw openで既存runtimeを利用するか、既存runtimeを停止してから再実行してください。",
                ],
              },
            );
          }
        }
      }
      const url = await serveOwnedRuntime(
        signals,
        runtimeFactory,
        reference,
        startupPort,
        list,
        agentSocket,
        state,
      );
      if (url === undefined) return;
      process.stdout.write(`rvw: ${url}\n`);
      if (openAutomatically) {
        await openBrowserUnlessStopped(signals, () => openBrowser(url));
      } else {
        await signals.stopped;
      }
    },
    async () => {
      await closeOwnedRuntime(agentSocket, state.running, state.activeRuntime);
    },
  );
}

export interface OpenWorkerDependencies {
  acquireRuntime?: typeof acquireRuntimeOrReuseExisting;
  parentConnected?: () => boolean;
  send?: (message: OpenWorkerMessage) => Promise<boolean>;
  startServer?: typeof startServer;
}

export async function runOpenWorker(
  runtimeFactory: (signal?: AbortSignal) => Runtime,
  reference: string | undefined,
  port: number,
  requestedPort: number,
  list: boolean,
  dependencies: OpenWorkerDependencies = {},
): Promise<void> {
  const acquireRuntime = dependencies.acquireRuntime ?? acquireRuntimeOrReuseExisting;
  const parentConnected =
    dependencies.parentConnected ?? (() => typeof process.send === "function" && process.connected);
  const send = dependencies.send ?? sendOpenWorkerMessage;
  const listen = dependencies.startServer ?? startServer;
  const state: { activeRuntime?: Runtime; running?: RunningServer } = {};
  let agentSocket: RunningRuntimeAgentSocket | undefined;
  await runWithTerminationSignals(
    async (signals) => {
      if (!parentConnected()) {
        throw new RvwError("INVALID_INPUT", "内部viewer workerは親CLIから起動してください。");
      }
      const databaseFilePath = databasePathConfiguration().filePath;
      const acquiring = acquireRuntime(
        runtimeViewerOpenInput(reference, process.cwd(), requestedPort, list),
        databaseFilePath,
        OPEN_WORKER_READY_TIMEOUT_MS,
        { signal: signals.signal },
      );
      const acquired = await continueStartupUnlessStopped(signals, acquiring);
      if (!acquired.completed) {
        signals.retainUntil(releaseOwnedStartupWhenSettled(acquiring));
        return;
      }
      if (signals.stopRequested) {
        if (acquired.value.kind === "owned") agentSocket = acquired.value.agentSocket;
        return;
      }
      if (acquired.value.kind === "reused") {
        const sent = await continueStartupUnlessStopped(
          signals,
          send({ type: "ready", url: acquired.value.result.url }),
        );
        if (!sent.completed || !sent.value || signals.stopRequested) return;
        await Promise.race([waitForWorkerParentDisconnect(), signals.stopped]);
        return;
      }
      agentSocket = acquired.value.agentSocket;
      const url = await serveOwnedRuntime(
        signals,
        runtimeFactory,
        reference,
        port,
        list,
        agentSocket,
        state,
        listen,
      );
      if (url === undefined || signals.stopRequested) return;
      const sent = await continueStartupUnlessStopped(signals, send({ type: "ready", url }));
      if (!sent.completed || signals.stopRequested) return;
      if (!sent.value) agentSocket.requestStop();
      await signals.stopped;
    },
    async () => {
      await closeOwnedRuntime(agentSocket, state.running, state.activeRuntime);
    },
  );
}

const defaultRuntimeFactory = (signal?: AbortSignal): Runtime =>
  createRuntime(signal === undefined ? {} : { signal });

export function createProgram(
  runtimeFactory: (signal?: AbortSignal) => Runtime = defaultRuntimeFactory,
): Command {
  let runtime: Runtime | undefined;
  const getRuntime = (signal?: AbortSignal): Runtime => (runtime ??= runtimeFactory(signal));
  const useAgentSocket = runtimeFactory === defaultRuntimeFactory;
  const callService = async <T>(
    operation: string,
    input: unknown,
    direct: () => T | Promise<T>,
  ): Promise<T> => {
    if (useAgentSocket) {
      const expectedDatabasePath = databasePathConfiguration().filePath;
      const remote = await tryAgentSocketRequest<T>(operation, input, {
        expectedDatabasePath,
      });
      if (remote.available) return remote.result;
    }
    return await direct();
  };
  const program = new Command();
  program
    .name("rvw")
    .description(
      "GitHub Pull Requestをcommit単位で閲覧・コメントするローカルviewer。引数なしで登録済みPR一覧を開く",
    )
    .version(APP_VERSION)
    .enablePositionalOptions()
    .showHelpAfterError();

  program
    .command("stop")
    .description("現在のdatabaseのrvw serverを停止")
    .option("--json", "JSONで出力")
    .action(async (options: OutputOptions) => {
      const result = await stopRuntime();
      writeOutput(
        options,
        result,
        result.stopped ? "rvw: serverを停止しました。" : "rvw: serverは起動していません。",
      );
    });

  program
    .command("doctor")
    .description(
      "git、gh認証、repository、DBを確認（RVW_DATABASE_PATHはchmodしないcaller-managed DB）",
    )
    .option("--json", "JSONで出力")
    .action(async (options: OutputOptions) => {
      const agentTransport = useAgentSocket
        ? await inspectAgentTransport()
        : await inspectAgentTransport(getRuntime().database.filePath);
      if (agentTransport.selectedTransport === "unavailable") {
        throw new RvwError(
          "AGENT_SOCKET_UNAVAILABLE",
          "明示されたAgent socketへ接続できないため、doctorをdatabaseへfallbackしません。",
          {
            details: agentTransport,
            suggestions: [
              "rvw agent ping --json または rvw agent status --json で接続先を確認してください。",
            ],
          },
        );
      }
      const directDoctor = async () => await getRuntime().service.doctor(process.cwd());
      const result =
        agentTransport.selectedTransport === "direct-database"
          ? await directDoctor()
          : await callService("doctor", { cwd: process.cwd() }, directDoctor);
      const skills = new SkillInstaller().statuses();
      const skillUpdates = skills.filter((status) => status.updateAvailable === true);
      const output = {
        ...result,
        agentTransport,
        skills,
        skillUpdateAvailable: skillUpdates.length > 0,
        skillUpdateRequired: skills.some((status) => status.updateRequired),
      };
      const message = result.ok
        ? skillUpdates.length > 0
          ? `rvwを利用できます。${skillUpdates.length}件のSkill更新があります。rvw skill statusで確認してください。`
          : "rvwを利用できます。"
        : !result.databaseWriteProbe.ok
          ? "databaseへの書き込み試験に失敗しました。"
          : "gh認証が必要です。";
      writeOutput(options, output, message);
      if (!result.ok) process.exitCode = 2;
    });

  program
    .command("protocol")
    .description("Agent向けCLI protocol情報を表示")
    .option("--json", "JSONで出力")
    .action((options: OutputOptions) => {
      const result = {
        protocolVersion: PROTOCOL_VERSION,
        appVersion: APP_VERSION,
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
      };
      writeOutput(options, result, `rvw protocol ${PROTOCOL_VERSION}`);
    });

  const agent = program.command("agent").description("Agent socket transportを診断");
  agent
    .command("ping")
    .description("Agent socketへの接続とdatabase identityを確認")
    .option("--json", "JSONで出力")
    .action(async (options: OutputOptions) => {
      const status = await inspectAgentTransport(
        useAgentSocket ? undefined : getRuntime().database.filePath,
      );
      const output = { ok: status.connected, ...status };
      writeOutput(options, output, formatAgentTransportStatus(status));
      if (!status.connected) process.exitCode = 2;
    });
  agent
    .command("status")
    .description("選択されるAgent transportとfallback理由を表示")
    .option("--json", "JSONで出力")
    .action(async (options: OutputOptions) => {
      const status = await inspectAgentTransport(
        useAgentSocket ? undefined : getRuntime().database.filePath,
      );
      const ok = status.selectedTransport !== "unavailable";
      writeOutput(options, { ok, ...status }, formatAgentTransportStatus(status));
      if (!ok) process.exitCode = 2;
    });

  const launchViewer = async (
    reference: string | undefined,
    options: ViewerLaunchOptions,
    list: boolean,
  ): Promise<void> => {
    if (options.open && !options.foreground && useAgentSocket) {
      const url = await startBackgroundOpen(reference, options.port, {}, list);
      process.stdout.write(`rvw: ${url}\n`);
      return;
    }
    await runOpenServer(
      getRuntime,
      reference,
      options.port,
      options.open,
      useAgentSocket,
      !options.foreground,
      list,
    );
  };

  program
    .option("--no-open", "ブラウザを開かない")
    .option("--foreground", "terminalに接続したままviewerを実行")
    .option("--port <port>", `listen port（既定${DEFAULT_VIEWER_PORT}、0は自動）`, parseListenPort)
    .action(async (options: ViewerLaunchOptions) => {
      await launchViewer(undefined, options, true);
    });

  program
    .command("open")
    .argument("[pull-request]", "PR URLまたは番号")
    .option("--no-open", "ブラウザを開かない")
    .option("--foreground", "terminalに接続したままviewerを実行")
    .option("--port <port>", `listen port（既定${DEFAULT_VIEWER_PORT}、0は自動）`, parseListenPort)
    .description("Pull Requestを開いてローカルviewerを起動")
    .action(
      async (reference: string | undefined, _options: ViewerLaunchOptions, command: Command) => {
        await launchViewer(reference, viewerLaunchOptions(command), false);
      },
    );

  program
    .command("__open-worker", { hidden: true })
    .option("--reference <pull-request>")
    .option("--list", "登録済みPR一覧を開く")
    .requiredOption("--port <port>", "listen port", parseListenPort)
    .requiredOption("--requested-port <port>", "requested listen port", parseListenPort)
    .action(
      async (options: {
        reference?: string;
        port: number;
        requestedPort: number;
        list?: boolean;
      }) => {
        try {
          await runOpenWorker(
            getRuntime,
            options.reference,
            options.port,
            options.requestedPort,
            options.list ?? false,
          );
        } catch (error) {
          const rvwError = asRvwError(error);
          const sent = await sendOpenWorkerMessage({
            type: "error",
            error: { ...rvwError.toJSON(), status: rvwError.status },
          });
          if (!sent) throw error;
          process.exitCode = rvwError.status >= 500 ? 1 : 2;
        }
      },
    );

  const pr = program.command("pr").description("Pull Request状態を管理");
  pr.command("list")
    .option("--json", "JSONで出力")
    .option("--offset <offset>", "開始位置", "0")
    .option("--limit <limit>", "取得件数（最大100）", "50")
    .option("--include-archived", "アーカイブ済みも含める")
    .option("--include-closed", "Closed / Mergedも含める")
    .action(
      async (
        options: OutputOptions & {
          offset: string;
          limit: string;
          includeArchived?: boolean;
          includeClosed?: boolean;
        },
      ) => {
        const input = {
          offset: canonicalInteger({ min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 }).parse(
            options.offset,
          ),
          limit: canonicalInteger({
            min: 1,
            max: MAX_PULL_REQUEST_LIST_LIMIT,
            fallback: DEFAULT_PULL_REQUEST_LIST_LIMIT,
          }).parse(options.limit),
          hideArchived: !options.includeArchived,
          hideClosedOrMerged: !options.includeClosed,
        };
        const result = await callService("pr.list", input, () =>
          getRuntime().service.listPullRequests(input),
        );
        writeOutput(
          options,
          { ok: true, ...result },
          result.items
            .map(
              (item) =>
                `${item.owner}/${item.repository}#${item.number} ${item.title}${item.archivedAt ? " [archived]" : ""}`,
            )
            .join("\n") || "該当するPull Requestはありません。",
        );
      },
    );
  for (const [command, archived] of [
    ["archive", true],
    ["unarchive", false],
  ] as const) {
    pr.command(command)
      .argument("<pull-request>", "登録済みPR URLまたは番号")
      .option("--json", "JSONで出力")
      .action(async (reference: string, options: OutputOptions) => {
        const pullRequest = await callService("pr.archive", { reference, archived }, () => {
          const service = getRuntime().service;
          return service.setPullRequestArchived(
            service.resolveStoredPullRequest(reference).id,
            archived,
          );
        });
        writeOutput(
          options,
          { ok: true, pullRequest },
          archived ? "アーカイブしました。" : "アーカイブを解除しました。",
        );
      });
  }
  pr.command("refresh")
    .argument("<pull-request>", "登録済みPR URLまたは番号")
    .option("--json", "JSONで出力")
    .action(async (reference: string, options: OutputOptions) => {
      const result = await callService(
        "pr.refresh",
        { reference },
        async () => await getRuntime().service.refreshByReference(reference),
      );
      writeOutput(
        options,
        { ok: true, ...result },
        `${result.commits.length}件のPR commitを同期しました。`,
      );
    });

  pr.command("sync")
    .requiredOption("--stdin", "stdinからJSONを読む")
    .requiredOption("--json", "JSONで出力")
    .option("--repository <path>", "同期に使う同一repositoryのworktree")
    .option("--allow-untracked", "未追跡fileだけをdirty判定から除外")
    .action(async (options: { repository?: string; allowUntracked?: boolean }) => {
      const input = pullRequestSyncInputSchema.parse(await readStdinJson());
      const request = {
        pullRequest: input.pullRequest,
        commentUpdates: input.commentUpdates ?? [],
        ...(options.repository === undefined ? {} : { repositoryPath: options.repository }),
        allowUntracked: options.allowUntracked ?? false,
      };
      const result = await callService(
        "pr.sync",
        request,
        async () => await getRuntime().service.syncPullRequest(request),
      );
      writeJson({ ok: true, ...result });
    });

  pr.command("attach")
    .argument("<pull-request>", "登録済みPR URLまたは番号")
    .requiredOption("--repository <path>", "保存先にする同一repositoryのworktree")
    .option("--json", "JSONで出力")
    .description("viewerを起動せずrepository pathだけを更新")
    .action(async (reference: string, options: OutputOptions & { repository: string }) => {
      const pullRequest = await callService(
        "pr.attach",
        { reference, repositoryPath: options.repository },
        async () => await getRuntime().service.attachPullRequest(reference, options.repository),
      );
      writeOutput(
        options,
        { ok: true, pullRequest },
        `repository pathを${pullRequest.localRepositoryPath}へ更新しました。`,
      );
    });

  pr.command("reset")
    .argument("<pull-request>", "登録済みPR URLまたは番号")
    .option("--yes", "不可逆な削除を確認")
    .option("--json", "JSONで出力")
    .action(async (reference: string, options: OutputOptions & { yes?: boolean }) => {
      if (!options.yes) {
        const preview = await callService("pr.reset.preview", { reference }, async () => {
          const service = getRuntime().service;
          const pullRequest = service.resolveStoredPullRequest(reference);
          return await service.getResetPreview(pullRequest.id);
        });
        const result = {
          ok: false,
          error: {
            code: "RESET_CONFIRMATION_REQUIRED",
            message: "resetには--yesが必要です。",
            suggestions: [`rvw pr reset ${reference} --yes`],
          },
          ...preview,
        };
        writeOutput(
          options,
          result,
          `削除対象: コメント${preview.counts.comments}、返信${preview.counts.posts}、コメント内コード参照${preview.counts.commentReferences}、対象${preview.counts.targets}、Walkthrough${preview.counts.walkthroughs}、Walkthroughコード参照${preview.counts.walkthroughReferences}、Structure${preview.counts.structures}、Git ref${preview.counts.gitRefs}\n続行するには --yes を指定してください。`,
        );
        process.exitCode = 2;
        return;
      }
      const result = await callService("pr.reset", { reference, confirmed: true }, async () => {
        const service = getRuntime().service;
        const pullRequest = service.resolveStoredPullRequest(reference);
        return await service.resetPullRequest(pullRequest.id);
      });
      writeOutput(
        options,
        { ok: true, ...result },
        `${result.pullRequest.latestHeadOid.slice(0, 12)}を最新headとして再構築しました。`,
      );
    });

  const comment = program.command("comment").description("保存済みコメントを操作");

  const structure = program.command("structure").description("source anchor付きStructureを管理");
  structure
    .command("preview")
    .requiredOption("--stdin", "stdinからJSONを読む")
    .requiredOption("--json", "JSONで出力")
    .description("Structure contentを保存せずcanonical initial layoutで検査")
    .action(async () => {
      const content = structureContentInputSchema.parse(await readStdinJson());
      writeJson({ ok: true, ...structureAuthoringFeedback(content) });
    });

  structure
    .command("publish")
    .requiredOption("--stdin", "stdinからJSONを読む")
    .requiredOption("--json", "JSONで出力")
    .description("Structureを登録（viewerは開かずnavigationも変更しない）")
    .action(async () => {
      const input = structurePublishInputSchema.parse(await readStdinJson());
      const published = await callService(
        "structure.publish",
        input,
        async () => await getRuntime().service.publishStructure(input),
      );
      const warnings = structureAuthoringFeedback(published).warnings;
      writeJson({ ok: true, structure: published, ...(warnings.length > 0 ? { warnings } : {}) });
    });

  structure
    .command("get")
    .argument("<structure-uri>")
    .requiredOption("--json", "JSONで出力")
    .description("Structureの現在内容を取得")
    .action(async (uri: string) => {
      const result = await callService("structure.get", { uri }, () =>
        getRuntime().service.getStructureByUri(uri),
      );
      writeJson({ ok: true, ...result });
    });

  structure
    .command("list")
    .argument("<pull-request>")
    .requiredOption("--json", "JSONで出力")
    .description("Pull RequestのStructure一覧とstable URIを取得")
    .action(async (reference: string) => {
      const result = await callService("structure.list", { reference }, () =>
        getRuntime().service.listStructuresByReference(reference),
      );
      writeJson({ ok: true, ...result });
    });

  structure
    .command("update")
    .argument("<structure-uri>")
    .requiredOption("--stdin", "stdinからJSONを読む")
    .requiredOption("--json", "JSONで出力")
    .description("Structureを同じ参照のまま完全置換")
    .action(async (uri: string) => {
      const content = structureUpdateInputSchema.parse(await readStdinJson());
      const updated = await callService(
        "structure.update",
        { uri, content },
        async () => await getRuntime().service.updateStructure(uri, content),
      );
      const warnings = structureAuthoringFeedback(updated).warnings;
      writeJson({ ok: true, structure: updated, ...(warnings.length > 0 ? { warnings } : {}) });
    });

  structure
    .command("delete")
    .argument("<structure-uri>")
    .option("--yes", "不可逆な削除を確認")
    .option("--expected-updated-at <timestamp>", "previewで取得したupdatedAt")
    .requiredOption("--json", "JSONで出力")
    .description("Structureを削除")
    .action(
      async (
        uri: string,
        options: OutputOptions & { yes?: boolean; expectedUpdatedAt?: string },
      ) => {
        if (!options.yes) {
          const preview = await callService("structure.delete.preview", { uri }, () =>
            getRuntime().service.getStructureDeletePreview(uri),
          );
          writeJson({
            ok: false,
            error: {
              code: "STRUCTURE_DELETE_CONFIRMATION_REQUIRED",
              message: "structure deleteには--yesが必要です。",
              suggestions: [
                `rvw structure delete ${uri} --yes --expected-updated-at '${preview.structure.updatedAt}' --json`,
              ],
            },
            ...preview,
          });
          process.exitCode = 2;
          return;
        }
        if (!options.expectedUpdatedAt) {
          throw new RvwError(
            "INVALID_INPUT",
            "confirmed structure deleteにはpreviewのexpectedUpdatedAtが必要です。",
            { suggestions: [`rvw structure delete ${uri} --json で現在値を確認してください。`] },
          );
        }
        const deleted = await callService(
          "structure.delete",
          { uri, expectedUpdatedAt: options.expectedUpdatedAt, confirmed: true },
          () => getRuntime().service.deleteStructureByUri(uri, options.expectedUpdatedAt!),
        );
        writeJson({ ok: true, deleted });
      },
    );

  const walkthrough = program.command("walkthrough").description("コード参照付きwalkthroughを管理");
  walkthrough
    .command("publish")
    .option("--html <file>", "Import a static HTML document; omit body from stdin metadata")
    .option("--assets-dir <directory>", "Bundle local raster images and WOFF2 fonts")
    .requiredOption("--stdin", "stdinからJSONを読む")
    .requiredOption("--json", "JSONで出力")
    .description("walkthroughを登録（viewerは開かずnavigationも変更しない）")
    .action(async (options: { html?: string; assetsDir?: string }) => {
      const input = walkthroughPublishInputSchema.parse(
        await importWalkthroughFiles(await readStdinJson(), options),
      );
      const request = {
        pullRequest: input.pullRequest,
        sourceOid: input.sourceOid,
        title: input.title,
        body: input.body,
        references: input.references,
        ...(input.authorLabel === undefined ? {} : { authorLabel: input.authorLabel }),
        ...(input.diagramBindings === undefined ? {} : { diagramBindings: input.diagramBindings }),
        ...(input.assets === undefined ? {} : { assets: input.assets }),
      };
      const published = await callService(
        "walkthrough.publish",
        request,
        async () => await getRuntime().service.publishWalkthrough(request),
      );
      writeJson({ ok: true, walkthrough: published });
    });

  walkthrough
    .command("list")
    .argument("<pull-request>", "登録済みPR URLまたは番号")
    .option(
      "--limit <limit>",
      `1ページの最大件数（既定: ${DEFAULT_WALKTHROUGH_LIST_LIMIT}）`,
      String(DEFAULT_WALKTHROUGH_LIST_LIMIT),
    )
    .option("--offset <offset>", "取得開始位置（既定: 0）", "0")
    .requiredOption("--json", "JSONで出力")
    .description("Pull RequestのWalkthrough一覧とstable URIを取得")
    .action(async (reference: string, rawOptions: unknown) => {
      const options = walkthroughListOptionsSchema.parse(rawOptions);
      const result = await callService(
        "walkthrough.list",
        { reference, limit: options.limit, offset: options.offset },
        () =>
          getRuntime().service.listWalkthroughsByReference(reference, {
            limit: options.limit,
            offset: options.offset,
          }),
      );
      writeJson(formatWalkthroughListOutput(result));
    });

  walkthrough
    .command("get")
    .argument("<walkthrough-uri>")
    .requiredOption("--json", "JSONで出力")
    .description("walkthroughの現在内容を取得")
    .action(async (uri: string) => {
      const result = await callService("walkthrough.get", { uri }, () =>
        getRuntime().service.getWalkthroughByUri(uri),
      );
      writeJson({ ok: true, ...result });
    });

  walkthrough
    .command("update")
    .argument("<walkthrough-uri>")
    .option("--html <file>", "Import a static HTML document; omit body from stdin metadata")
    .option("--assets-dir <directory>", "Bundle local raster images and WOFF2 fonts")
    .requiredOption("--stdin", "stdinからJSONを読む")
    .requiredOption("--json", "JSONで出力")
    .description("walkthroughを同じ参照のまま更新")
    .action(async (uri: string, options: { html?: string; assetsDir?: string }) => {
      const input = walkthroughUpdateInputSchema.parse(
        await importWalkthroughFiles(await readStdinJson(), options),
      );
      const content = {
        sourceOid: input.sourceOid,
        title: input.title,
        body: input.body,
        references: input.references,
        ...(input.authorLabel === undefined ? {} : { authorLabel: input.authorLabel }),
        ...(input.diagramBindings === undefined ? {} : { diagramBindings: input.diagramBindings }),
        ...(input.assets === undefined ? {} : { assets: input.assets }),
      };
      const updated = await callService(
        "walkthrough.update",
        { uri, content },
        async () => await getRuntime().service.updateWalkthrough(uri, content),
      );
      writeJson({ ok: true, walkthrough: updated });
    });

  walkthrough
    .command("delete")
    .argument("<walkthrough-uri>")
    .option("--yes", "不可逆な削除を確認")
    .requiredOption("--json", "JSONで出力")
    .description("walkthroughと紐づくコメントを削除")
    .action(async (uri: string, options: OutputOptions & { yes?: boolean }) => {
      if (!options.yes) {
        const preview = await callService("walkthrough.delete.preview", { uri }, () =>
          getRuntime().service.getWalkthroughDeletePreview(uri),
        );
        writeJson({
          ok: false,
          error: {
            code: "WALKTHROUGH_DELETE_CONFIRMATION_REQUIRED",
            message: "walkthrough deleteには--yesが必要です。",
            suggestions: [`rvw walkthrough delete ${uri} --yes --json`],
          },
          ...preview,
        });
        process.exitCode = 2;
        return;
      }
      const deleted = await callService("walkthrough.delete", { uri, confirmed: true }, () =>
        getRuntime().service.deleteWalkthroughByUri(uri),
      );
      writeJson({ ok: true, deleted });
    });

  comment
    .command("watch")
    .description("全登録PRで起動後に作成されたroot commentとreplyを監視")
    .option("--after <cursor>", "以前のwatch cursorから再開")
    .option(
      "--interval <seconds>",
      `poll間隔（既定: ${DEFAULT_COMMENT_WATCH_INTERVAL_SECONDS}秒）`,
      String(DEFAULT_COMMENT_WATCH_INTERVAL_SECONDS),
    )
    .option(
      "--limit <limit>",
      `一度に取得する最大event数（既定: ${DEFAULT_COMMENT_WATCH_LIMIT}）`,
      String(DEFAULT_COMMENT_WATCH_LIMIT),
    )
    .option("--once", "現在取得可能なeventを出力して終了")
    .requiredOption("--json-seq", "RFC 7464 JSON text sequenceで出力")
    .action(async (rawOptions: unknown) => {
      const options = commentWatchOptionsSchema.parse(rawOptions);
      let cursor = options.after;
      let first = true;
      let stopping = false;
      const stopController = new AbortController();
      const stop = (): void => {
        stopping = true;
        stopController.abort();
      };
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
      try {
        do {
          const result = await callService(
            "comment.watch",
            {
              ...(cursor === undefined ? {} : { cursor }),
              limit: options.limit,
            },
            () => getRuntime().service.listCommentPostEvents(cursor, options.limit),
          );
          if (first) {
            writeJsonSequence({
              type: "ready",
              databaseId: result.databaseId,
              cursor: result.startCursor,
              anchoredAtCurrent: result.anchoredAtCurrent,
            });
          }
          for (const item of result.events) {
            writeJsonSequence({ type: "comment-posted", ...formatCommentWatchEvent(item) });
          }
          cursor = result.cursor;
          first = false;
          if (options.once || stopping) break;
          if (!result.hasMore) {
            await waitForCommentWatchInterval(options.interval * 1_000, stopController.signal);
          }
        } while (!stopping);
        writeJsonSequence({ type: "stopped", cursor });
      } finally {
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
      }
    });

  const watchTask = comment
    .command("watch-task")
    .description("comment watch taskのshared ownershipを管理");

  watchTask
    .command("activate")
    .requiredOption("--task-id <task-id>", "新しいlogical watch task ID")
    .requiredOption("--json", "JSONで出力")
    .action(async (options: { taskId: string }) => {
      const input = { taskId: z.uuid().parse(options.taskId) };
      const result = await callService("comment.watch.activate", input, () =>
        getRuntime().service.activateCommentWatchTask(input.taskId),
      );
      writeJson({ ok: true, ...result });
    });

  watchTask
    .command("verify")
    .requiredOption("--task-id <task-id>", "logical watch task ID")
    .requiredOption("--generation <generation>", "watch generation")
    .requiredOption("--json", "JSONで出力")
    .action(async (options: { taskId: string; generation: string }) => {
      const input = {
        taskId: z.uuid().parse(options.taskId),
        generation: canonicalInteger({ min: 1, max: Number.MAX_SAFE_INTEGER }).parse(
          options.generation,
        ),
      };
      const result = await callService("comment.watch.verify", input, () =>
        getRuntime().service.verifyCommentWatchTask(input.taskId, input.generation),
      );
      writeJson({ ok: true, ...result });
    });

  watchTask
    .command("reserve-write")
    .requiredOption("--task-id <task-id>", "logical watch task ID")
    .requiredOption("--generation <generation>", "watch generation")
    .requiredOption("--lease-id <lease-id>", "task-local batch lease ID")
    .requiredOption("--write-key <owner-repository>", "共有するowner/repository writer key")
    .requiredOption("--json", "JSONで出力")
    .action(
      async (options: {
        taskId: string;
        generation: string;
        leaseId: string;
        writeKey: string;
      }) => {
        const input = {
          taskId: z.uuid().parse(options.taskId),
          generation: canonicalInteger({ min: 1, max: Number.MAX_SAFE_INTEGER }).parse(
            options.generation,
          ),
          leaseId: z.uuid().parse(options.leaseId),
          writeKey: z
            .string()
            .regex(/^[^/\s]+\/[^/\s]+$/)
            .parse(options.writeKey.toLowerCase()),
        };
        const result = await callService("comment.watch.reserveWrite", input, () =>
          getRuntime().service.reserveCommentWatchWriter(
            input.taskId,
            input.generation,
            input.leaseId,
            input.writeKey,
          ),
        );
        writeJson({ ok: true, ...result });
      },
    );

  watchTask
    .command("release-write")
    .requiredOption("--task-id <task-id>", "logical watch task ID")
    .requiredOption("--generation <generation>", "watch generation")
    .requiredOption("--lease-id <lease-id>", "task-local batch lease ID")
    .requiredOption("--json", "JSONで出力")
    .action(async (options: { taskId: string; generation: string; leaseId: string }) => {
      const input = {
        taskId: z.uuid().parse(options.taskId),
        generation: canonicalInteger({ min: 1, max: Number.MAX_SAFE_INTEGER }).parse(
          options.generation,
        ),
        leaseId: z.uuid().parse(options.leaseId),
      };
      const result = await callService("comment.watch.releaseWrite", input, () =>
        getRuntime().service.releaseCommentWatchWriter(
          input.taskId,
          input.generation,
          input.leaseId,
        ),
      );
      writeJson({ ok: true, ...result });
    });

  comment
    .command("create")
    .requiredOption("--stdin", "stdinからJSONを読む")
    .requiredOption("--json", "JSONで出力")
    .description("登録済みPRへ未解決コメントを一件作成")
    .action(async () => {
      const input = commentCreateInputSchema.parse(await readStdinJson());
      const request = {
        pullRequest: input.pullRequest,
        target: input.target,
        body: input.body,
        ...(input.authorLabel === undefined ? {} : { authorLabel: input.authorLabel }),
        ...(input.relatedCommitOid === undefined
          ? {}
          : { relatedCommitOid: input.relatedCommitOid }),
        ...(input.references === undefined ? {} : { references: input.references }),
      };
      const created = await callService(
        "comment.create",
        request,
        async () => await getRuntime().service.createCommentForReference(request),
      );
      writeJson({ ok: true, comment: created });
    });

  comment
    .command("list")
    .argument("<pull-request>", "登録済みPR URLまたは番号")
    .option("--state <state>", "unresolved、resolved、all（既定: unresolved）", "unresolved")
    .option(
      "--limit <limit>",
      `1ページの最大件数（既定: ${DEFAULT_COMMENT_LIST_LIMIT}）`,
      String(DEFAULT_COMMENT_LIST_LIMIT),
    )
    .option("--offset <offset>", "取得開始位置（既定: 0）", "0")
    .requiredOption("--json", "JSONで出力")
    .action(async (reference: string, rawOptions: unknown) => {
      const options = commentListOptionsSchema.parse(rawOptions);
      const resolved = options.state === "all" ? undefined : options.state === "resolved";
      const result = await callService(
        "comment.list",
        { reference, resolved, limit: options.limit, offset: options.offset },
        async () =>
          await getRuntime().service.listCommentReviewContexts(reference, resolved, {
            limit: options.limit,
            offset: options.offset,
          }),
      );
      writeJson(formatCommentListOutput(result, options.state));
    });

  comment
    .command("get")
    .argument("<comment-uri>")
    .option("--include-pr-body", "最新のPR本文をpullRequest.bodyに含める")
    .option("--live", "GitHubの現在値をread-onlyで確認し、cacheとの差を表示")
    .requiredOption("--json", "JSONで出力")
    .action(async (uri: string, options: { includePrBody?: boolean; live?: boolean }) => {
      const result = await callService(
        "comment.get",
        { uri, live: options.live ?? false },
        async () =>
          await getRuntime().service.getCommentReviewContext(uri, {
            live: options.live ?? false,
          }),
      );
      writeJson(formatCommentGetOutput(result, { includePrBody: options.includePrBody ?? false }));
    });

  comment
    .command("reply")
    .argument("<comment-uri>")
    .requiredOption("--stdin", "stdinからJSONを読む")
    .requiredOption("--json", "JSONで出力")
    .action(async (uri: string) => {
      const input = commentReplyInputSchema.parse(await readStdinJson());
      const reply = {
        body: input.body,
        ...(input.authorLabel === undefined ? {} : { authorLabel: input.authorLabel }),
        ...(input.relatedCommitOid === undefined
          ? {}
          : { relatedCommitOid: input.relatedCommitOid }),
        ...(input.references === undefined ? {} : { references: input.references }),
        ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
        ...(input.watchTask === undefined ? {} : { watchTask: input.watchTask }),
      };
      const post = await callService(
        "comment.reply",
        { uri, reply },
        async () =>
          await getRuntime().service.replyToComment(uri, {
            ...reply,
            lastModifiedBy: "agent",
          }),
      );
      writeJson({ ok: true, post });
    });

  comment
    .command("edit")
    .argument("<comment-uri>")
    .requiredOption("--post <post-id>", "編集するpost ID")
    .requiredOption("--stdin", "stdinからJSONを読む")
    .requiredOption("--json", "JSONで出力")
    .action(async (uri: string, options: { post: string }) => {
      const input = commentPostEditInputSchema.parse(await readStdinJson());
      const edit = {
        body: input.body,
        ...(input.relatedCommitOid === undefined
          ? {}
          : { relatedCommitOid: input.relatedCommitOid }),
        ...(input.references === undefined ? {} : { references: input.references }),
        ...(input.watchTask === undefined ? {} : { watchTask: input.watchTask }),
      };
      const post = await callService(
        "comment.edit",
        { uri, postId: options.post, edit },
        async () =>
          await getRuntime().service.editCommentPost(uri, options.post, {
            ...edit,
            lastModifiedBy: "agent",
          }),
      );
      writeJson({ ok: true, post });
    });

  comment
    .command("resolve")
    .argument("<comment-uri>")
    .requiredOption("--json", "JSONで出力")
    .action(async (uri: string) => {
      const comment = await callService("comment.resolve", { uri }, () =>
        getRuntime().service.setCommentResolved(uri, true),
      );
      writeJson({ ok: true, comment });
    });

  comment
    .command("reopen")
    .argument("<comment-uri>")
    .requiredOption("--json", "JSONで出力")
    .action(async (uri: string) => {
      const comment = await callService("comment.reopen", { uri }, () =>
        getRuntime().service.setCommentResolved(uri, false),
      );
      writeJson({ ok: true, comment });
    });

  const skill = program.command("skill").description("Codex / Claude Code向けrvw Skillを管理");
  skill
    .command("install")
    .argument("<platform>", "codexまたはclaude", parsePlatform)
    .option("--force", "差異がある既存Skillを置換")
    .option("--target <skills-root>", "Skill rootを上書き")
    .option("--json", "JSONで出力")
    .action(
      (platform: SkillPlatform, options: OutputOptions & { force?: boolean; target?: string }) => {
        const statuses = new SkillInstaller().install(platform, {
          force: options.force ?? false,
          ...(options.target === undefined ? {} : { targetRoot: options.target }),
        });
        writeOutput(
          options,
          { ok: true, skills: statuses },
          statuses
            .map((status) => `${status.name}を${status.path}へインストールしました。`)
            .join("\n"),
        );
      },
    );

  skill
    .command("status")
    .argument("[platform]", "codexまたはclaude", parsePlatform)
    .option("--target <skills-root>", "Skill rootを上書き")
    .option("--json", "JSONで出力")
    .action((platform: SkillPlatform | undefined, options: OutputOptions & { target?: string }) => {
      const statuses = new SkillInstaller().statuses(platform, options.target);
      writeOutput(
        options,
        { ok: true, skills: statuses },
        statuses.map((status) => `${status.name}: ${status.state} (${status.path})`).join("\n"),
      );
    });

  program.hook("postAction", (_command, actionCommand) => {
    if (
      actionCommand !== program &&
      actionCommand.name() !== "open" &&
      actionCommand.name() !== "__open-worker"
    ) {
      runtime?.close();
    }
  });
  return program;
}

export async function runCli(argv = process.argv): Promise<void> {
  const json = argv.includes("--json");
  const jsonSequence = argv.includes("--json-seq");
  try {
    await createProgram().parseAsync(argv);
  } catch (error) {
    const rvwError =
      error instanceof z.ZodError
        ? new RvwError("INVALID_INPUT", "入力がCLI schemaに適合しません。", {
            details: z.treeifyError(error),
          })
        : asRvwError(error);
    if (jsonSequence) writeJsonSequence({ type: "error", error: rvwError.toJSON() });
    else if (json) writeJson({ ok: false, error: rvwError.toJSON() });
    else process.stderr.write(`rvw: ${rvwError.message}\n${rvwError.suggestions.join("\n")}\n`);
    if (rvwError.status >= 500 && error instanceof Error && error.stack) {
      process.stderr.write(`${error.stack}\n`);
    }
    process.exitCode = rvwError.status >= 500 ? 1 : 2;
  }
}

const bundledCli = typeof __RVW_CLI_BUNDLE__ !== "undefined" && __RVW_CLI_BUNDLE__ === true;
if (bundledCli || (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  await runCli();
}
