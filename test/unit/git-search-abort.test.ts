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

  it("stops git when the runtime abort signal is already aborted", async () => {
    const error = await new GitClient(AbortSignal.abort()).repositoryContext(os.tmpdir()).then(
      () => {
        throw new Error("aborted git returned a repository");
      },
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RvwError);
    expect(error).toMatchObject({
      code: "PROCESS_FAILED",
      details: { reason: "aborted" },
    });
  });

  it("deletes temporary refs after the runtime signal has aborted", async () => {
    const repository = createGitRepository("rvw-abort-ref-");
    try {
      const head = git(repository, "rev-parse", "HEAD");
      git(repository, "update-ref", "refs/rvw/tmp/abort-test/head", head);
      const client = new GitClient(AbortSignal.abort());
      await expect(
        client.deleteRefsByPrefix(repository, "refs/rvw/tmp/abort-test/"),
      ).rejects.toMatchObject({ code: "PROCESS_FAILED", details: { reason: "aborted" } });
      expect(git(repository, "rev-parse", "refs/rvw/tmp/abort-test/head")).toBe(head);
      await expect(
        client.deleteRefsByPrefix(repository, "refs/rvw/tmp/abort-test/", { runtimeSignal: false }),
      ).resolves.toBe(1);
      expect(() =>
        git(repository, "rev-parse", "--verify", "refs/rvw/tmp/abort-test/head"),
      ).toThrow();
    } finally {
      rmSync(repository, { recursive: true, force: true });
    }
  });
});
