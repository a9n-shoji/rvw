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
      override async hasObject(): Promise<boolean> {
        return true;
      }

      override async deleteRefsByPrefix(): Promise<number> {
        deleted += 1;
        throw new RvwError("PROCESS_FAILED", "cleanup failed");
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
      override async hasObject(): Promise<boolean> {
        throw new RvwError("NOT_IN_GIT_REPOSITORY", "not a repository");
      }

      override async deleteRefsByPrefix(): Promise<number> {
        throw new RvwError("PROCESS_FAILED", "cleanup failed");
      }
    }

    await expect(new FetchAndCleanupFail().ensurePullRequestObjects(input)).rejects.toMatchObject({
      code: "NOT_IN_GIT_REPOSITORY",
      message: "not a repository",
    });
  });
});
