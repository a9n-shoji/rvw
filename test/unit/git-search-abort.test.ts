import { rmSync } from "node:fs";
import os from "node:os";
import { describe, expect, it } from "vitest";
import { GitClient } from "../../src/infrastructure/git/git-client.js";
import { RvwError } from "../../src/shared/errors.js";
import { createGitRepository, git } from "../fixtures/git-repository.js";

describe("git search cancellation", () => {
  it("does not run a repository search after the request is already aborted", async () => {
    const error = await new GitClient()
      .search(
        os.tmpdir(),
        "a".repeat(40),
        "needle",
        { matchCase: false, wholeWord: false },
        AbortSignal.abort(),
      )
      .then(
        () => {
          throw new Error("aborted search returned results");
        },
        (caught: unknown) => caught,
      );
    expect(error).toBeInstanceOf(RvwError);
    expect(error).toMatchObject({
      code: "PROCESS_FAILED",
      details: { reason: "aborted" },
    });
  });

  it("deletes temporary refs when the startup fetch is aborted", async () => {
    const repository = createGitRepository("rvw-abort-fetch-");
    try {
      const head = git(repository, "rev-parse", "HEAD");
      let cleaned = "";
      class CleanupAfterAbort extends GitClient {
        override async deleteRefsByPrefix(cwd: string, prefix: string): Promise<number> {
          cleaned = prefix;
          git(cwd, "update-ref", `${prefix}head`, head);
          return await super.deleteRefsByPrefix(cwd, prefix);
        }
      }
      await expect(
        new CleanupAfterAbort().ensurePullRequestObjects(
          {
            cwd: repository,
            remoteUrl: "https://github.com/acme/review-repo.git",
            number: 7,
            baseRefName: "main",
            baseOid: "a".repeat(40),
            headOid: "b".repeat(40),
          },
          AbortSignal.abort(),
        ),
      ).rejects.toMatchObject({ code: "PROCESS_FAILED", details: { reason: "aborted" } });
      expect(cleaned.startsWith("refs/rvw/tmp/")).toBe(true);
      expect(() => git(repository, "rev-parse", "--verify", `${cleaned}head`)).toThrow();
    } finally {
      rmSync(repository, { recursive: true, force: true });
    }
  });
});
