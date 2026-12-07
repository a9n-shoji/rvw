import { describe, expect, it } from "vitest";
import { RvwService, resetSqliteUpdateFailure } from "../../src/application/rvw-service.js";
import type { GitHubPullRequest, PullRequest, ResetCounts } from "../../src/domain/models.js";
import { RvwError } from "../../src/shared/errors.js";

const pullRequestUrl = "https://github.com/acme/repo/pull/1";
const counts: ResetCounts = {
  comments: 1,
  posts: 1,
  commentReferences: 0,
  targets: 1,
  walkthroughs: 0,
  walkthroughReferences: 0,
  structures: 0,
  gitRefs: 1,
};

function serviceWith(options: {
  reset: () => PullRequest;
  commits: () => Promise<unknown>;
}): RvwService {
  const githubPullRequest = {
    url: pullRequestUrl,
    owner: "acme",
    repository: "repo",
    number: 1,
    baseRefName: "main",
    baseOid: "a".repeat(40),
    headOid: "b".repeat(40),
  } as GitHubPullRequest;
  const service = new RvwService(
    { resetPullRequest: options.reset } as never,
    {
      assertBaseRepository: () => Promise.resolve("https://github.com/acme/repo.git"),
      ensurePullRequestObjects: () => Promise.resolve(undefined),
      mergeBase: () => Promise.resolve("c".repeat(40)),
      replacePullRequestRefsForReset: () =>
        Promise.resolve({ ref: "refs/rvw/pr/1/b", removedCount: 1 }),
      commits: options.commits,
    } as never,
    { getPullRequest: () => Promise.resolve(githubPullRequest) } as never,
  );
  service.getResetPreview = () =>
    Promise.resolve({
      pullRequest: {
        id: "pr-1",
        url: pullRequestUrl,
        localRepositoryPath: "/repo",
      } as PullRequest,
      counts,
      confirmationRequired: true,
    });
  (
    service as unknown as {
      repositoryFor: () => Promise<{ worktreePath: string; gitCommonDir: string }>;
    }
  ).repositoryFor = () => Promise.resolve({ worktreePath: "/repo", gitCommonDir: "/repo/.git" });
  return service;
}

describe("pull request reset failures", () => {
  it("keeps the SQLite failure in the JSON error after refs were replaced", async () => {
    const databaseError = new RvwError("DATABASE_ERROR", "database is locked");
    let commitsRead = false;
    const service = serviceWith({
      reset: () => {
        throw databaseError;
      },
      commits: () => {
        commitsRead = true;
        return Promise.resolve([]);
      },
    });

    const error = await service.resetPullRequest("pr-1").then(
      () => {
        throw new Error("reset should fail");
      },
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(RvwError);
    expect(error).toMatchObject({
      code: "LOCAL_STATE_INCONSISTENT",
      message: "reset中にSQLite更新が失敗しました。",
      cause: databaseError,
    });
    expect((error as RvwError).toJSON()).toMatchObject({
      details: { database: databaseError.toJSON() },
      suggestions: [`rvw pr reset ${pullRequestUrl} --yes を再実行してください。`],
    });
    expect(commitsRead).toBe(false);
    expect(resetSqliteUpdateFailure(pullRequestUrl, databaseError).toJSON().details).toEqual({
      database: databaseError.toJSON(),
    });
  });

  it("reports a commit read failure after SQLite reset as that read failure", async () => {
    const readError = new RvwError("PROCESS_FAILED", "git logの出力を解析できません。");
    const service = serviceWith({
      reset: () => ({ id: "pr-1" }) as PullRequest,
      commits: () => Promise.reject(readError),
    });

    await expect(service.resetPullRequest("pr-1")).rejects.toBe(readError);
  });
});
