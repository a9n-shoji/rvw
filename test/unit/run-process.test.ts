import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runProcess } from "../../src/infrastructure/process/run-process.js";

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
});
