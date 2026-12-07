import { spawn } from "node:child_process";
import {
  DEFAULT_PROCESS_STDERR_BYTES,
  DEFAULT_PROCESS_STDOUT_BYTES,
  DEFAULT_PROCESS_TIMEOUT_MS,
} from "../../shared/constants.js";
import { RvwError } from "../../shared/errors.js";

export interface ProcessResult {
  stdout: Buffer;
  stderr: Buffer;
  exitCode: number;
  stdoutTruncated: boolean;
}

export interface RunProcessOptions {
  cwd?: string;
  input?: string | Buffer;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
  env?: NodeJS.ProcessEnv;
  allowExitCodes?: number[];
  truncateStdout?: boolean;
}

/** The runtime signal aborts git and gh even when the call also has its own signal. */
export function withAbortSignal(
  options: RunProcessOptions,
  signal: AbortSignal | undefined,
): RunProcessOptions {
  if (signal === undefined) return options;
  if (options.signal === undefined) return { ...options, signal };
  return { ...options, signal: AbortSignal.any([options.signal, signal]) };
}

/** Abort replaces the result only when the child was killed before it exited. */
export function childCloseWasAborted(exitCode: number | null, signalAborted: boolean): boolean {
  return signalAborted && exitCode === null;
}

export async function runProcess(
  executable: string,
  args: readonly string[],
  options: RunProcessOptions = {},
): Promise<ProcessResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROCESS_TIMEOUT_MS;
  const maxStdoutBytes = options.maxStdoutBytes ?? DEFAULT_PROCESS_STDOUT_BYTES;
  const maxStderrBytes = options.maxStderrBytes ?? DEFAULT_PROCESS_STDERR_BYTES;

  return await new Promise<ProcessResult>((resolve, reject) => {
    let settled = false;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let stdoutTruncated = false;
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const child = spawn(executable, [...args], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      signal: options.signal,
    });

    const finishWithError = (error: RvwError): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // kill throws when the child has already exited, which would skip reject.
      try {
        child.kill("SIGKILL");
      } catch {
        // The close or error event is already responsible for the result.
      }
      reject(error);
    };

    const aborted = (): boolean => options.signal?.aborted === true;

    const abortedError = (): RvwError =>
      new RvwError("PROCESS_FAILED", `${executable} の実行が中断されました。`, {
        details: { executable, args, reason: "aborted" },
      });

    const timer = setTimeout(() => {
      finishWithError(
        new RvwError("PROCESS_TIMEOUT", `${executable} の実行がタイムアウトしました。`, {
          details: { executable, args, timeoutMs },
        }),
      );
    }, timeoutMs);

    const onPipeError = (error: NodeJS.ErrnoException): void => {
      // EPIPE is the child exiting before it reads stdin. Leaving it unhandled crashes rvw.
      if (error.code === "EPIPE" || error.code === "ECONNRESET") return;
      finishWithError(
        new RvwError("PROCESS_FAILED", `${executable} への入出力に失敗しました。`, {
          cause: error,
          details: { executable, args, systemCode: error.code },
        }),
      );
    };
    child.stdin.on("error", onPipeError);
    child.stdout.on("error", onPipeError);
    child.stderr.on("error", onPipeError);

    child.stdout.on("data", (chunk: Buffer) => {
      if (stdoutTruncated) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxStdoutBytes) {
        if (options.truncateStdout) {
          const previousBytes = stdoutBytes - chunk.length;
          const remaining = Math.max(0, maxStdoutBytes - previousBytes);
          if (remaining > 0) stdout.push(chunk.subarray(0, remaining));
          stdoutTruncated = true;
          child.kill("SIGTERM");
          return;
        }
        finishWithError(
          new RvwError("PROCESS_OUTPUT_LIMIT", `${executable} の出力が上限を超えました。`, {
            details: { stream: "stdout", maxBytes: maxStdoutBytes },
          }),
        );
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > maxStderrBytes) {
        finishWithError(
          new RvwError("PROCESS_OUTPUT_LIMIT", `${executable} のエラー出力が上限を超えました。`, {
            details: { stream: "stderr", maxBytes: maxStderrBytes },
          }),
        );
        return;
      }
      stderr.push(chunk);
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.name === "AbortError" || error.code === "ABORT_ERR") {
        finishWithError(abortedError());
        return;
      }
      const code =
        error.code === "ENOENT" && executable === "git"
          ? "GIT_NOT_FOUND"
          : error.code === "ENOENT" && executable === "gh"
            ? "GH_NOT_FOUND"
            : "PROCESS_FAILED";
      finishWithError(
        new RvwError(code, `${executable} を起動できませんでした。`, {
          cause: error,
          details: { executable, args, systemCode: error.code },
        }),
      );
    });
    child.on("close", (exitCode) => {
      if (settled) return;
      if (childCloseWasAborted(exitCode, aborted())) {
        finishWithError(abortedError());
        return;
      }
      settled = true;
      clearTimeout(timer);
      const result = {
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
        exitCode: exitCode ?? -1,
        stdoutTruncated,
      };
      if (
        !result.stdoutTruncated &&
        result.exitCode !== 0 &&
        !(options.allowExitCodes ?? []).includes(result.exitCode)
      ) {
        reject(
          new RvwError(
            "PROCESS_FAILED",
            `${executable} が終了コード ${result.exitCode} で失敗しました。`,
            {
              details: {
                executable,
                args,
                exitCode: result.exitCode,
                stderr: result.stderr.toString("utf8").trim(),
              },
            },
          ),
        );
        return;
      }
      resolve(result);
    });

    if (options.input === undefined) child.stdin.end();
    else child.stdin.end(options.input);
  });
}

export async function runText(
  executable: string,
  args: readonly string[],
  options: RunProcessOptions = {},
): Promise<string> {
  const result = await runProcess(executable, args, options);
  return result.stdout.toString("utf8").trimEnd();
}
