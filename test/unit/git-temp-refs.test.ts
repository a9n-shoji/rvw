import { describe, expect, it } from "vitest";
import { GitClient } from "../../src/infrastructure/git/git-client.js";
import { isAbortedStartupError, RvwError } from "../../src/shared/errors.js";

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

  it("reports a temporary-ref deletion failure that happens during cancellation", async () => {
    const cancellation = new RvwError("PROCESS_FAILED", "git の実行が中断されました。", {
      details: { executable: "git", args: ["fetch"], reason: "aborted" },
    });
    const cleanup = new RvwError("PROCESS_FAILED", "cleanup failed");
    class AbortAndCleanupFail extends GitClient {
      override hasObject(): Promise<boolean> {
        return Promise.reject(cancellation);
      }

      override deleteRefsByPrefix(): Promise<number> {
        return Promise.reject(cleanup);
      }
    }

    const error = await new AbortAndCleanupFail()
      .ensurePullRequestObjects(input, AbortSignal.abort())
      .then(
        () => {
          throw new Error("cancelled fetch hid the cleanup failure");
        },
        (caught: unknown) => caught,
      );
    expect(error).toBeInstanceOf(RvwError);
    expect(isAbortedStartupError(error)).toBe(false);
    expect(error).toMatchObject({
      code: "PROCESS_FAILED",
      message: "起動の中断中に一時refの削除に失敗しました。",
      cause: cleanup,
    });
    expect((error as RvwError).toJSON()).toMatchObject({
      details: {
        cancellation: {
          code: "PROCESS_FAILED",
          message: "git の実行が中断されました。",
          details: { reason: "aborted" },
        },
        cleanup: cleanup.toJSON(),
      },
    });
  });
});
