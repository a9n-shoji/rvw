import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GitHubClient,
  MAX_OPINIONATED_REVIEW_PAGES,
} from "../../src/infrastructure/github/github-client.js";
import type { runProcess } from "../../src/infrastructure/process/run-process.js";
import {
  GITHUB_ATTACHMENT_TIMEOUT_MS,
  MAX_GITHUB_ATTACHMENT_BYTES,
  MAX_GITHUB_ATTACHMENT_STDERR_BYTES,
} from "../../src/shared/constants.js";
import { RvwError } from "../../src/shared/errors.js";

const attachmentUrl =
  "https://github.com/user-attachments/assets/37948111-1227-4cdb-a76d-dc8eb469ae5c";
const pullRequestUrl = "https://github.com/acme/review-repo/pull/7";

afterEach(() => {
  vi.unstubAllEnvs();
});

function jsonProcessResult(value: unknown) {
  return {
    stdout: Buffer.from(JSON.stringify(value)),
    stderr: Buffer.alloc(0),
    exitCode: 0,
    stdoutTruncated: false,
  };
}

function opinionatedReviewsPage(
  states: string[],
  pageInfo: { hasNextPage: boolean; endCursor: string | null } = {
    hasNextPage: false,
    endCursor: null,
  },
) {
  return {
    data: {
      node: {
        latestOpinionatedReviews: {
          nodes: states.map((state) => ({ state })),
          pageInfo,
        },
      },
    },
  };
}

describe("GitHubClient Pull Request status fetching", () => {
  it("does not check authentication when there are no status refresh candidates", async () => {
    let called = false;
    const runner: typeof runProcess = () => {
      called = true;
      return Promise.reject(new Error("must not run"));
    };

    await expect(new GitHubClient(runner).getPullRequestStatuses([])).resolves.toEqual([]);
    expect(called).toBe(false);
  });

  it("pins status approval GraphQL requests to github.com when GH_HOST selects Enterprise", async () => {
    vi.stubEnv("GH_HOST", "github.enterprise.example");
    const calls: Array<{ executable: string; args: readonly string[]; options: unknown }> = [];
    const runner: typeof runProcess = (executable, args, options = {}) => {
      calls.push({ executable, args, options });
      if (args[0] === "pr") {
        const first = args[2] === pullRequestUrl;
        return Promise.resolve(
          jsonProcessResult({
            id: first ? "PR_first" : "PR_second",
            state: first ? "MERGED" : "OPEN",
            isDraft: false,
          }),
        );
      }
      if (args[0] === "api") {
        return Promise.resolve(
          jsonProcessResult(
            args.includes("id=PR_first")
              ? opinionatedReviewsPage(["APPROVED", "APPROVED", "CHANGES_REQUESTED"])
              : opinionatedReviewsPage([]),
          ),
        );
      }
      return Promise.resolve(jsonProcessResult({}));
    };

    const secondPullRequestUrl = "https://github.com/acme/review-repo/pull/8";
    await expect(
      new GitHubClient(runner).getPullRequestStatuses([pullRequestUrl, secondPullRequestUrl]),
    ).resolves.toEqual([
      {
        status: "fulfilled",
        value: { state: "MERGED", isDraft: false, approvalCount: 2 },
      },
      {
        status: "fulfilled",
        value: { state: "OPEN", isDraft: false, approvalCount: 0 },
      },
    ]);
    expect(calls[0]).toEqual({
      executable: "gh",
      args: ["auth", "status", "--hostname", "github.com"],
      options: { allowExitCodes: [1] },
    });
    expect(calls.filter((call) => call.args[0] === "pr")).toEqual([
      {
        executable: "gh",
        args: ["pr", "view", pullRequestUrl, "--json", "id,state,isDraft"],
        options: { timeoutMs: 60_000 },
      },
      {
        executable: "gh",
        args: ["pr", "view", secondPullRequestUrl, "--json", "id,state,isDraft"],
        options: { timeoutMs: 60_000 },
      },
    ]);
    const graphqlCalls = calls.filter((call) => call.args[0] === "api");
    expect(graphqlCalls).toHaveLength(2);
    expect(
      graphqlCalls.every(
        (call) => call.args.slice(0, 4).join(" ") === "api graphql --hostname github.com",
      ),
    ).toBe(true);
    expect(graphqlCalls.map((call) => call.args)).toEqual(
      expect.arrayContaining([
        expect.arrayContaining(["api", "graphql", "id=PR_first"]),
        expect.arrayContaining(["api", "graphql", "id=PR_second"]),
      ]),
    );
    expect(
      graphqlCalls.every((call) => call.args.join(" ").includes("latestOpinionatedReviews")),
    ).toBe(true);
    expect(graphqlCalls.map((call) => call.options)).toEqual([
      { timeoutMs: 60_000 },
      { timeoutMs: 60_000 },
    ]);
  });

  it("paginates opinionated reviews instead of caching a partial approval count", async () => {
    const graphqlArgs: string[][] = [];
    const runner: typeof runProcess = (_executable, args) => {
      if (args[0] === "auth") return Promise.resolve(jsonProcessResult({}));
      if (args[0] === "pr") {
        return Promise.resolve(
          jsonProcessResult({ id: "PR_paginated", state: "OPEN", isDraft: false }),
        );
      }
      graphqlArgs.push([...args]);
      return Promise.resolve(
        jsonProcessResult(
          args.includes("after=cursor-1")
            ? opinionatedReviewsPage(["APPROVED"])
            : opinionatedReviewsPage(["APPROVED", "CHANGES_REQUESTED"], {
                hasNextPage: true,
                endCursor: "cursor-1",
              }),
        ),
      );
    };

    await expect(
      new GitHubClient(runner).getPullRequestStatuses([pullRequestUrl]),
    ).resolves.toEqual([
      {
        status: "fulfilled",
        value: { state: "OPEN", isDraft: false, approvalCount: 2 },
      },
    ]);
    expect(graphqlArgs).toHaveLength(2);
    expect(graphqlArgs[0]).not.toContain("after=cursor-1");
    expect(graphqlArgs[1]).toContain("after=cursor-1");
  });

  it("fails instead of following an unbounded opinionated review page loop", async () => {
    let pages = 0;
    const runner: typeof runProcess = (_executable, args) => {
      if (args[0] === "auth") return Promise.resolve(jsonProcessResult({}));
      if (args[0] === "pr") {
        return Promise.resolve(
          jsonProcessResult({ id: "PR_unbounded", state: "OPEN", isDraft: false }),
        );
      }
      pages += 1;
      if (pages > MAX_OPINIONATED_REVIEW_PAGES) {
        return Promise.reject(new Error("review pagination was not bounded"));
      }
      return Promise.resolve(
        jsonProcessResult(
          opinionatedReviewsPage(["APPROVED"], {
            hasNextPage: true,
            endCursor: `cursor-${pages}`,
          }),
        ),
      );
    };

    const [outcome] = await new GitHubClient(runner).getPullRequestStatuses([pullRequestUrl]);
    expect(outcome?.status).toBe("rejected");
    if (outcome?.status !== "rejected") return;
    expect(outcome.error).toMatchObject({
      code: "GITHUB_ERROR",
      details: { pullRequestId: "PR_unbounded", maxPages: MAX_OPINIONATED_REVIEW_PAGES },
    });
    expect(pages).toBe(MAX_OPINIONATED_REVIEW_PAGES);
  });

  it("limits concurrent Pull Request status requests to four", async () => {
    let activeRequests = 0;
    let peakRequests = 0;
    const startedReferences: string[] = [];
    const pendingRequests: Array<() => void> = [];
    let resolveFirstWave: (() => void) | undefined;
    const firstWaveStarted = new Promise<void>((resolve) => {
      resolveFirstWave = resolve;
    });
    let resolveAllStarted: (() => void) | undefined;
    const allRequestsStarted = new Promise<void>((resolve) => {
      resolveAllStarted = resolve;
    });
    const runner: typeof runProcess = (_executable, args) => {
      if (args[0] === "auth") {
        return Promise.resolve(jsonProcessResult({}));
      }
      if (args[0] === "api") {
        return Promise.resolve(jsonProcessResult(opinionatedReviewsPage([])));
      }
      const reference = args[2];
      if (!reference) return Promise.reject(new Error("missing Pull Request reference"));
      activeRequests += 1;
      peakRequests = Math.max(peakRequests, activeRequests);
      startedReferences.push(reference);
      if (startedReferences.length === 4) resolveFirstWave?.();
      if (startedReferences.length === 5) resolveAllStarted?.();
      return new Promise((resolve) => {
        pendingRequests.push(() => {
          activeRequests -= 1;
          resolve(jsonProcessResult({ id: `PR_${reference}`, state: "OPEN", isDraft: false }));
        });
      });
    };
    const references = Array.from(
      { length: 5 },
      (_, index) => `https://github.com/acme/review-repo/pull/${index + 1}`,
    );

    const resultPromise = new GitHubClient(runner).getPullRequestStatuses(references);
    await firstWaveStarted;
    expect(startedReferences).toHaveLength(4);
    expect(activeRequests).toBe(4);
    expect(peakRequests).toBe(4);

    pendingRequests.shift()?.();
    await allRequestsStarted;
    expect(activeRequests).toBe(4);
    expect(peakRequests).toBe(4);

    for (const resolve of pendingRequests.splice(0)) resolve();
    await expect(resultPromise).resolves.toHaveLength(5);
    expect(activeRequests).toBe(0);
    expect(peakRequests).toBe(4);
  });

  it("pins full-sync approval GraphQL requests to github.com when GH_HOST selects Enterprise", async () => {
    vi.stubEnv("GH_HOST", "github.enterprise.example");
    const graphqlArgs: string[][] = [];
    const runner: typeof runProcess = (_executable, args) => {
      if (args[0] === "auth") return Promise.resolve(jsonProcessResult({}));
      if (args[0] === "api") {
        graphqlArgs.push([...args]);
        return Promise.resolve(
          jsonProcessResult(opinionatedReviewsPage(["APPROVED", "CHANGES_REQUESTED"])),
        );
      }
      return Promise.resolve(
        jsonProcessResult({
          id: "PR_full",
          author: { login: "octocat" },
          headRepository: { name: "review-repo" },
          headRepositoryOwner: { login: "acme" },
          number: 7,
          url: pullRequestUrl,
          title: "Review opinionated state",
          body: "Body",
          updatedAt: "2026-09-14T00:00:00Z",
          state: "OPEN",
          isDraft: false,
          baseRefName: "main",
          baseRefOid: "a".repeat(40),
          headRefName: "feature",
          headRefOid: "b".repeat(40),
          createdAt: "2026-09-13T00:00:00Z",
        }),
      );
    };

    await expect(
      new GitHubClient(runner).getPullRequest(pullRequestUrl, "/repo"),
    ).resolves.toMatchObject({
      url: pullRequestUrl,
      state: "OPEN",
      approvalCount: 1,
    });
    expect(graphqlArgs).toHaveLength(1);
    expect(graphqlArgs[0]?.slice(0, 4)).toEqual(["api", "graphql", "--hostname", "github.com"]);
  });
});

describe("GitHubClient Pull Request artifacts", () => {
  const pr = {
    host: "github.com" as const,
    owner: "acme",
    repository: "review-repo",
    number: 7,
    url: pullRequestUrl,
  };
  const report = {
    number: 2,
    name: "Report",
    type: "embedded_html",
    body: "<h1>結果</h1>",
    commit_oid: "a".repeat(40),
    creator: { login: "octocat", id: 9 },
    updated_at: "2026-12-01T11:30:00Z",
  };

  function runnerWithOutput(stdout: Buffer) {
    return vi.fn<typeof runProcess>().mockResolvedValue({
      stdout,
      stderr: Buffer.alloc(0),
      exitCode: 0,
      stdoutTruncated: false,
    });
  }

  it("lists the latest version of each artifact across all commits and pages, by PR number", async () => {
    const runner = runnerWithOutput(
      Buffer.from(
        JSON.stringify([
          [report],
          [
            {
              number: 7,
              name: "Report",
              body: "# 結果",
              creator: null,
              commit_oid: null,
              updated_at: null,
            },
            { number: 8, name: "future format", type: "attachment", body: "data" },
          ],
        ]),
      ),
    );
    await expect(new GitHubClient(runner).listPullRequestArtifacts(pr)).resolves.toEqual([
      {
        number: 2,
        name: "Report",
        type: "embedded_html",
        body: "<h1>結果</h1>",
        commitOid: report.commit_oid,
        creator: "octocat",
        updatedAt: report.updated_at,
      },
      {
        number: 7,
        name: "Report",
        type: "generic",
        body: "# 結果",
        commitOid: null,
        creator: null,
        updatedAt: null,
      },
      {
        number: 8,
        name: "future format",
        type: "unknown",
        body: "data",
        commitOid: null,
        creator: null,
        updatedAt: null,
      },
    ]);
    expect(runner).toHaveBeenCalledExactlyOnceWith(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        "--paginate",
        "--slurp",
        "-H",
        "Accept: application/vnd.github+json",
        "-H",
        "X-GitHub-Api-Version: 2026-03-10",
        "repos/acme/review-repo/pulls/7/artifacts?commit_oid=all&per_page=100",
      ],
      { timeoutMs: 30_000, maxStdoutBytes: 16 * 1024 * 1024, maxStderrBytes: 64 * 1024 },
    );
  });

  it("distinguishes an empty page from a broken or inconsistent response", async () => {
    const empty = new GitHubClient(runnerWithOutput(Buffer.from("[[]]")));
    await expect(empty.listPullRequestArtifacts(pr)).resolves.toEqual([]);
    for (const output of [
      "<html>secret</html>",
      "[]",
      JSON.stringify([[report], [report]]),
      JSON.stringify([[report], [{ ...report, number: 4, commit_oid: "bad" }]]),
      JSON.stringify([[{ ...report, number: 0 }]]),
      JSON.stringify([[{ ...report, body: null }]]),
    ]) {
      const client = new GitHubClient(runnerWithOutput(Buffer.from(output)));
      await expect(client.listPullRequestArtifacts(pr)).rejects.toMatchObject({
        code: "GITHUB_ERROR",
        status: 502,
        details: undefined,
      });
    }
  });

  it("checks the request path and hides process details on failure", async () => {
    const runner = vi
      .fn<typeof runProcess>()
      .mockRejectedValue(
        new RvwError("PROCESS_FAILED", "private details", { details: { stderr: "secret" } }),
      );
    const client = new GitHubClient(runner);
    await expect(
      client.listPullRequestArtifacts({ ...pr, repository: "../other" }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(runner).not.toHaveBeenCalled();
    await expect(client.listPullRequestArtifacts(pr)).rejects.toMatchObject({
      code: "GITHUB_ERROR",
      status: 502,
      details: undefined,
    });
  });

  it.each(["GH_NOT_FOUND", "PROCESS_TIMEOUT"] as const)(
    "reports %s without including private gh arguments for reports and uploads",
    async (code) => {
      const runner = vi
        .fn<typeof runProcess>()
        .mockRejectedValue(
          new RvwError(code, "gh error", { details: { args: ["api", attachmentUrl] } }),
        );
      const client = new GitHubClient(runner);
      const expected = { code, status: code === "PROCESS_TIMEOUT" ? 504 : 400, details: undefined };
      await expect(client.listPullRequestArtifacts(pr)).rejects.toMatchObject(expected);
      await expect(client.getArtifactAttachment(attachmentUrl)).rejects.toMatchObject(expected);
    },
  );

  it("permits files and larger videos only on the artifact attachment path", async () => {
    const runner = runnerWithOutput(Buffer.from([0, 1, 0xff]));
    const client = new GitHubClient(runner);
    const fileUrl = "https://github.com/user-attachments/files/123/report.pdf";
    await expect(client.getAttachment(fileUrl)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(client.getArtifactAttachment(fileUrl + "?x=1")).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
    expect(runner).not.toHaveBeenCalled();
    for (const url of [fileUrl, attachmentUrl]) {
      await expect(client.getArtifactAttachment(url)).resolves.toEqual({
        content: Buffer.from([0, 1, 0xff]),
        byteLength: 3,
      });
      expect(runner).toHaveBeenLastCalledWith("gh", ["api", url], {
        timeoutMs: 30_000,
        maxStdoutBytes: 100 * 1024 * 1024,
        maxStderrBytes: 64 * 1024,
      });
    }
  });
});

describe("GitHubClient attachment fetching", () => {
  it("uses a binary-safe gh api argument array with bounded process output", async () => {
    const calls: Array<{
      executable: string;
      args: readonly string[];
      options: Parameters<typeof runProcess>[2];
    }> = [];
    const runner: typeof runProcess = (executable, args, options = {}) => {
      calls.push({ executable, args, options });
      return Promise.resolve({
        stdout: Buffer.from([0, 1, 2, 3]),
        stderr: Buffer.alloc(0),
        exitCode: 0,
        stdoutTruncated: false,
      });
    };

    await expect(new GitHubClient(runner).getAttachment(attachmentUrl)).resolves.toEqual({
      content: Buffer.from([0, 1, 2, 3]),
      byteLength: 4,
    });
    expect(calls).toEqual([
      {
        executable: "gh",
        args: ["api", attachmentUrl],
        options: {
          timeoutMs: GITHUB_ATTACHMENT_TIMEOUT_MS,
          maxStdoutBytes: MAX_GITHUB_ATTACHMENT_BYTES,
          maxStderrBytes: MAX_GITHUB_ATTACHMENT_STDERR_BYTES,
        },
      },
    ]);
  });

  it("rejects invalid URLs before starting gh", async () => {
    let called = false;
    const runner: typeof runProcess = () => {
      called = true;
      return Promise.reject(new Error("must not run"));
    };
    await expect(
      new GitHubClient(runner).getAttachment(
        "https://github.com.evil.example/user-attachments/assets/37948111-1227-4cdb-a76d-dc8eb469ae5c",
      ),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(called).toBe(false);
  });

  it("maps stdout overflow and hides process details from fetch errors", async () => {
    const overflowRunner: typeof runProcess = () =>
      Promise.reject(
        new RvwError("PROCESS_OUTPUT_LIMIT", "too much", {
          details: { stream: "stdout", maxBytes: MAX_GITHUB_ATTACHMENT_BYTES },
        }),
      );
    await expect(
      new GitHubClient(overflowRunner).getAttachment(attachmentUrl),
    ).rejects.toMatchObject({ code: "FILE_TOO_LARGE", status: 413, details: undefined });

    const failedRunner: typeof runProcess = () =>
      Promise.reject(
        new RvwError("PROCESS_FAILED", "private details", {
          details: { args: ["api", attachmentUrl], stderr: "secret failure" },
        }),
      );
    await expect(new GitHubClient(failedRunner).getAttachment(attachmentUrl)).rejects.toMatchObject(
      {
        code: "GITHUB_ERROR",
        status: 502,
        details: undefined,
      },
    );

    const missingRunner: typeof runProcess = () =>
      Promise.reject(
        new RvwError("GH_NOT_FOUND", "gh を起動できませんでした。", {
          details: { executable: "gh", args: ["api", attachmentUrl], systemCode: "ENOENT" },
        }),
      );
    await expect(new GitHubClient(missingRunner).getAttachment(attachmentUrl)).rejects.toSatisfy(
      (error: RvwError) => {
        expect(error).toMatchObject({
          code: "GH_NOT_FOUND",
          message: "gh を起動できませんでした。",
          details: undefined,
        });
        expect(JSON.stringify(error.toJSON())).not.toContain(attachmentUrl);
        return true;
      },
    );

    const timeoutRunner: typeof runProcess = () =>
      Promise.reject(
        new RvwError("PROCESS_TIMEOUT", "gh の実行がタイムアウトしました。", {
          details: { args: ["api", attachmentUrl], stderr: "secret failure" },
        }),
      );
    await expect(
      new GitHubClient(timeoutRunner).getAttachment(attachmentUrl),
    ).rejects.toMatchObject({
      code: "PROCESS_TIMEOUT",
      status: 504,
      message: "GitHub attachmentの取得がタイムアウトしました。",
      details: undefined,
    });
  });
});

describe("GitHubClient initial registration metadata", () => {
  it.each(["OPEN", "CLOSED", "MERGED"])("accepts %s without a state override", async (state) => {
    const metadata = {
      id: "PR_test7",
      author: { login: "reviewer" },
      headRepository: null,
      headRepositoryOwner: null,
      number: 7,
      url: pullRequestUrl,
      title: "Read this change",
      body: "Explanation",
      createdAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-11-01T01:00:00Z",
      state,
      isDraft: false,
      baseRefName: "main",
      baseRefOid: "a".repeat(40),
      headRefName: "deleted-feature",
      headRefOid: "b".repeat(40),
    };
    const runner: typeof runProcess = (_executable, args) =>
      Promise.resolve(
        jsonProcessResult(
          args[0] === "pr" ? metadata : args[0] === "api" ? opinionatedReviewsPage([]) : {},
        ),
      );
    await expect(
      new GitHubClient(runner).getPullRequest(pullRequestUrl, "/repo"),
    ).resolves.toMatchObject({
      state,
      title: metadata.title,
      body: metadata.body,
      headOid: metadata.headRefOid,
      headRepositoryName: null,
    });
  });

  it("reports invalid Pull Request JSON as a GitHub error", async () => {
    const runner: typeof runProcess = (_executable, args) => {
      if (args[0] === "pr") {
        return Promise.resolve({
          stdout: Buffer.from("not json"),
          stderr: Buffer.alloc(0),
          exitCode: 0,
          stdoutTruncated: false,
        });
      }
      return Promise.resolve(
        jsonProcessResult(args[0] === "api" ? opinionatedReviewsPage([]) : {}),
      );
    };
    await expect(
      new GitHubClient(runner).getPullRequest(pullRequestUrl, "/repo"),
    ).rejects.toMatchObject({ code: "GITHUB_ERROR" });
  });

  it("keeps a startup abort instead of reporting a GitHub failure", async () => {
    const aborted = new RvwError("PROCESS_FAILED", "gh の実行が中断されました。", {
      details: { executable: "gh", args: ["pr", "view"], reason: "aborted" },
    });
    const runner: typeof runProcess = (_executable, args) => {
      if (args[0] === "auth") return Promise.resolve(jsonProcessResult({}));
      return Promise.reject(aborted);
    };
    await expect(
      new GitHubClient(runner).getPullRequest(pullRequestUrl, "/repo", AbortSignal.abort()),
    ).rejects.toBe(aborted);
  });

  it("keeps an aborted approval count instead of reporting a GitHub failure", async () => {
    const aborted = new RvwError("PROCESS_FAILED", "gh の実行が中断されました。", {
      details: { executable: "gh", args: ["api", "graphql"], reason: "aborted" },
    });
    const runner: typeof runProcess = (_executable, args) => {
      if (args[0] === "auth") return Promise.resolve(jsonProcessResult({}));
      if (args[0] === "api") return Promise.reject(aborted);
      return Promise.resolve(
        jsonProcessResult({
          id: "PR_startup",
          author: { login: "octocat" },
          headRepository: { name: "review-repo" },
          headRepositoryOwner: { login: "acme" },
          number: 7,
          url: pullRequestUrl,
          title: "Startup",
          body: "",
          updatedAt: "2026-09-14T00:00:00Z",
          state: "OPEN",
          isDraft: false,
          baseRefName: "main",
          baseRefOid: "a".repeat(40),
          headRefName: "feature",
          headRefOid: "b".repeat(40),
          createdAt: "2026-09-13T00:00:00Z",
        }),
      );
    };
    await expect(
      new GitHubClient(runner).getPullRequest(pullRequestUrl, "/repo", AbortSignal.abort()),
    ).rejects.toBe(aborted);
  });

  it("forwards a startup abort signal to the pull request read", async () => {
    const controller = new AbortController();
    const signals: Array<AbortSignal | undefined> = [];
    const runner: typeof runProcess = (_executable, args, options) => {
      signals.push(options?.signal);
      if (args[0] === "auth") return Promise.resolve(jsonProcessResult({}));
      if (args[0] === "api") {
        return Promise.resolve(jsonProcessResult(opinionatedReviewsPage(["APPROVED"])));
      }
      return Promise.resolve(
        jsonProcessResult({
          id: "PR_startup",
          author: { login: "octocat" },
          headRepository: { name: "review-repo" },
          headRepositoryOwner: { login: "acme" },
          number: 7,
          url: pullRequestUrl,
          title: "Startup",
          body: "",
          updatedAt: "2026-09-14T00:00:00Z",
          state: "OPEN",
          isDraft: false,
          baseRefName: "main",
          baseRefOid: "a".repeat(40),
          headRefName: "feature",
          headRefOid: "b".repeat(40),
          createdAt: "2026-09-13T00:00:00Z",
        }),
      );
    };
    await new GitHubClient(runner).getPullRequest(pullRequestUrl, "/repo", controller.signal);
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((signal) => signal === controller.signal)).toBe(true);
    signals.length = 0;
    await new GitHubClient(runner).doctor();
    expect(signals.every((signal) => signal === undefined)).toBe(true);
  });
});
