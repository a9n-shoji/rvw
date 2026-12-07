import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { childCloseWasAborted, runProcess } from "../../src/infrastructure/process/run-process.js";
import { repositoryContextFailure } from "../../src/infrastructure/git/git-client.js";
import { RvwError } from "../../src/shared/errors.js";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("runProcess child failures", () => {
  it("returns the child exit code when the child exits before reading stdin", async () => {
    await expect(
      runProcess(process.execPath, ["-e", "process.exit(3)"], {
        input: Buffer.alloc(1024 * 1024),
        timeoutMs: 5_000,
      }),
    ).rejects.toMatchObject({
      code: "PROCESS_FAILED",
      details: { exitCode: 3 },
    });
  });

  it("reports an abort as an interruption", async () => {
    const controller = new AbortController();
    const pending = runProcess(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"], {
      signal: controller.signal,
      timeoutMs: 5_000,
    });
    controller.abort();
    await expect(pending).rejects.toMatchObject({
      code: "PROCESS_FAILED",
      details: { reason: "aborted" },
    });
  });

  it("reports a missing git binary as GIT_NOT_FOUND and a non-executable git as PROCESS_FAILED", async () => {
    await expect(
      runProcess("git", ["--version"], { env: { PATH: "" }, timeoutMs: 5_000 }),
    ).rejects.toMatchObject({
      code: "GIT_NOT_FOUND",
      details: { systemCode: "ENOENT" },
    });

    const directory = mkdtempSync(path.join(tmpdir(), "rvw-non-executable-git-"));
    directories.push(directory);
    const gitPath = path.join(directory, "git");
    writeFileSync(gitPath, "");
    chmodSync(gitPath, 0o644);
    await expect(
      runProcess("git", ["--version"], { env: { PATH: directory }, timeoutMs: 5_000 }),
    ).rejects.toMatchObject({
      code: "PROCESS_FAILED",
      details: { systemCode: "EACCES" },
    });
  });

  it("treats only a signal death with no exit code as an abort", () => {
    expect(childCloseWasAborted(0, true)).toBe(false);
    expect(childCloseWasAborted(1, true)).toBe(false);
    expect(childCloseWasAborted(null, true)).toBe(true);
    expect(childCloseWasAborted(null, false)).toBe(false);
  });
});

describe("repositoryContextFailure", () => {
  it("maps a completed git failure to a missing repository and keeps a spawn failure", () => {
    const exited = new RvwError("PROCESS_FAILED", "git failed", {
      details: { exitCode: 128, stderr: "not a git repository" },
    });
    expect(repositoryContextFailure("/work", exited)).toMatchObject({
      code: "NOT_IN_GIT_REPOSITORY",
    });

    const spawnFailure = new RvwError("PROCESS_FAILED", "git を起動できませんでした。", {
      details: { executable: "git", systemCode: "EACCES" },
    });
    expect(repositoryContextFailure("/work", spawnFailure)).toBe(spawnFailure);

    const aborted = new RvwError("PROCESS_FAILED", "git の実行が中断されました。", {
      details: { reason: "aborted" },
    });
    expect(repositoryContextFailure("/work", aborted)).toBe(aborted);
  });
});
