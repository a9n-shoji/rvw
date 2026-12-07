import { describe, expect, it } from "vitest";
import { GitClient } from "../../src/infrastructure/git/git-client.js";
import { RvwError } from "../../src/shared/errors.js";

const input = {
  cwd: "/repository",
  remoteUrl: "https://github.com/acme/review-repo.git",
  number: 7,
  baseRefName: "main",
  baseOid: "a".repeat(40),
  headOid: "b".repeat(40),
};

describe("ensurePullRequestObjects temporary refs", () => {
  it("fails a successful fetch when the temporary ref cannot be deleted", async () => {
    let deleted = 0;
    class CleanupFails extends GitClient {
      override hasObject(): Promise<boolean> {
        return Promise.resolve(true);
      }

      override deleteRefsByPrefix(): Promise<number> {
        deleted += 1;
        return Promise.reject(new RvwError("PROCESS_FAILED", "cleanup failed"));
      }
    }

    await expect(new CleanupFails().ensurePullRequestObjects(input)).rejects.toMatchObject({
      code: "PROCESS_FAILED",
      message: "cleanup failed",
    });
    expect(deleted).toBe(1);
  });

  it("keeps the fetch error when temporary ref cleanup also fails", async () => {
    class FetchAndCleanupFail extends GitClient {
      override hasObject(): Promise<boolean> {
        return Promise.reject(new RvwError("NOT_IN_GIT_REPOSITORY", "not a repository"));
      }

      override deleteRefsByPrefix(): Promise<number> {
        return Promise.reject(new RvwError("PROCESS_FAILED", "cleanup failed"));
      }
    }

    await expect(new FetchAndCleanupFail().ensurePullRequestObjects(input)).rejects.toMatchObject({
      code: "NOT_IN_GIT_REPOSITORY",
      message: "not a repository",
    });
  });

  it("deletes temporary refs without the runtime abort signal", async () => {
    let options: { runtimeSignal?: boolean } | undefined;
    class CleanupAfterAbort extends GitClient {
      override hasObject(): Promise<boolean> {
        return Promise.reject(
          new RvwError("PROCESS_FAILED", "aborted", { details: { reason: "aborted" } }),
        );
      }

      override deleteRefsByPrefix(
        _cwd: string,
        _prefix: string,
        callOptions?: { runtimeSignal?: boolean },
      ): Promise<number> {
        options = callOptions;
        return Promise.resolve(0);
      }
    }

    await expect(
      new CleanupAfterAbort(AbortSignal.abort()).ensurePullRequestObjects(input),
    ).rejects.toMatchObject({ code: "PROCESS_FAILED" });
    expect(options).toEqual({ runtimeSignal: false });
  });
});
