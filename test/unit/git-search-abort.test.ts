import os from "node:os";
import { describe, expect, it } from "vitest";
import { GitClient } from "../../src/infrastructure/git/git-client.js";
import { RvwError } from "../../src/shared/errors.js";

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
});
