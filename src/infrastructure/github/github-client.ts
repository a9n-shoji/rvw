import { z } from "zod";
import type {
  GitHubArtifact,
  GitHubPullRequest,
  PullRequestIdentity,
} from "../../domain/models.js";
import {
  DEFAULT_PROCESS_STDOUT_BYTES,
  DEFAULT_PROCESS_TIMEOUT_MS,
  GITHUB_ATTACHMENT_TIMEOUT_MS,
  GIT_OBJECT_ID_PATTERN,
  MAX_GITHUB_ATTACHMENT_BYTES,
  MAX_GITHUB_ATTACHMENT_STDERR_BYTES,
} from "../../shared/constants.js";
import { isAbortedStartupError, RvwError } from "../../shared/errors.js";
import {
  canonicalArtifactAttachmentUrl,
  canonicalGitHubAttachmentUrl,
} from "../../shared/image-assets.js";
import { runProcess, type RunProcessOptions } from "../process/run-process.js";

export interface GitHubPort {
  doctor(): Promise<{ version: string; authenticated: boolean }>;
  getPullRequestStatuses(references: readonly string[]): Promise<GitHubPullRequestStatusResult[]>;
  getPullRequest(
    reference: string | undefined,
    cwd: string,
    startup?: AbortSignal,
  ): Promise<GitHubPullRequest>;
  getAttachment(absoluteUrl: string): Promise<{ content: Buffer; byteLength: number }>;
  listPullRequestArtifacts?(pr: PullRequestIdentity): Promise<GitHubArtifact[]>;
  getArtifactAttachment?(
    absoluteUrl: string,
    signal?: AbortSignal,
  ): Promise<{ content: Buffer; byteLength: number }>;
}

export interface GitHubPullRequestStatus {
  state: GitHubPullRequest["state"];
  isDraft: boolean;
  approvalCount: number;
}

export type GitHubPullRequestStatusResult =
  { status: "fulfilled"; value: GitHubPullRequestStatus } | { status: "rejected"; error: unknown };

type ProcessRunner = typeof runProcess;

const MAX_ARTIFACT_ATTACHMENT_BYTES = 100 * 1024 * 1024;

const artifactSchema = z.object({
  number: z.int().positive(),
  name: z.string().min(1),
  type: z.string().min(1).default("generic"),
  body: z.string(),
  commit_oid: z
    .string()
    .regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/iu)
    .nullish(),
  creator: z.object({ login: z.string().min(1) }).nullish(),
  updated_at: z.iso.datetime({ offset: true }).nullish(),
});

const artifactPagesSchema = z
  .array(z.array(artifactSchema))
  .min(1)
  .transform((pages) => pages.flat())
  .refine((items) => new Set(items.map((item) => item.number)).size === items.length);

const ghPullRequestSchema = z.object({
  id: z.string().min(1),
  author: z.object({ login: z.string().min(1) }).nullable(),
  headRepository: z.object({ name: z.string().min(1) }).nullable(),
  headRepositoryOwner: z.object({ login: z.string().min(1) }).nullable(),
  number: z.number().int().positive(),
  url: z.url(),
  title: z.string(),
  body: z.string().nullable(),
  updatedAt: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean(),
  baseRefName: z.string().min(1),
  baseRefOid: z.string().regex(GIT_OBJECT_ID_PATTERN),
  headRefName: z.string().min(1),
  headRefOid: z.string().regex(GIT_OBJECT_ID_PATTERN),
  createdAt: z.string(),
});

const ghPullRequestStatusSchema = z.object({
  id: z.string().min(1),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean(),
});

const ghOpinionatedReviewsSchema = z.object({
  data: z.object({
    node: z
      .object({
        latestOpinionatedReviews: z.object({
          nodes: z.array(z.object({ state: z.string() })),
          pageInfo: z.object({
            hasNextPage: z.boolean(),
            endCursor: z.string().nullable(),
          }),
        }),
      })
      .nullable(),
  }),
});

/** One page is 100 reviews. Beyond this, a hasNextPage loop must fail instead of running forever. */
export const MAX_OPINIONATED_REVIEW_PAGES = 20;

const opinionatedReviewsQuery = `query PullRequestOpinionatedReviews($id: ID!, $after: String) {
  node(id: $id) {
    ... on PullRequest {
      latestOpinionatedReviews(first: 100, after: $after) {
        nodes { state }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
}`;

export function parsePullRequestUrl(url: string): {
  owner: string;
  repository: string;
  number: number;
} {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)(?:\/.*)?$/.exec(url);
  if (!match?.[1] || !match[2] || !match[3]) {
    throw new RvwError("INVALID_INPUT", `GitHub Pull Request URLが不正です: ${url}`);
  }
  return { owner: match[1], repository: match[2], number: Number(match[3]) };
}

export class GitHubClient implements GitHubPort {
  constructor(private readonly processRunner: ProcessRunner = runProcess) {}

  private run(
    executable: string,
    args: readonly string[],
    options: RunProcessOptions = {},
  ): ReturnType<ProcessRunner> {
    return this.processRunner(executable, args, options);
  }

  async doctor(): Promise<{ version: string; authenticated: boolean }> {
    const versionResult = await this.run("gh", ["--version"]);
    const version = versionResult.stdout.toString("utf8").trimEnd();
    const auth = await this.run("gh", ["auth", "status", "--hostname", "github.com"], {
      allowExitCodes: [1],
    });
    return { version: version.split("\n")[0] ?? version, authenticated: auth.exitCode === 0 };
  }

  async assertAuthenticated(startup?: AbortSignal): Promise<void> {
    const status = await this.run("gh", ["auth", "status", "--hostname", "github.com"], {
      allowExitCodes: [1],
      ...(startup ? { signal: startup } : {}),
    });
    if (status.exitCode !== 0) {
      throw new RvwError("GH_NOT_AUTHENTICATED", "GitHub CLIがgithub.comへ認証されていません。", {
        suggestions: ["gh auth login", "gh auth setup-git"],
      });
    }
  }

  private async getApprovalCount(pullRequestId: string, startup?: AbortSignal): Promise<number> {
    let approvalCount = 0;
    let after: string | null = null;
    const seenCursors = new Set<string>();
    let hasNextPage = true;
    let pages = 0;
    while (hasNextPage) {
      pages += 1;
      if (pages > MAX_OPINIONATED_REVIEW_PAGES) {
        throw new RvwError("GITHUB_ERROR", "Pull RequestのApprove数のpage数が上限を超えました。", {
          details: { pullRequestId, maxPages: MAX_OPINIONATED_REVIEW_PAGES },
        });
      }
      const args = [
        "api",
        "graphql",
        "--hostname",
        "github.com",
        "-f",
        `query=${opinionatedReviewsQuery}`,
        "-f",
        `id=${pullRequestId}`,
      ];
      if (after !== null) args.push("-f", `after=${after}`);
      let output: string;
      try {
        const result = await this.run("gh", args, {
          timeoutMs: 60_000,
          ...(startup ? { signal: startup } : {}),
        });
        output = result.stdout.toString("utf8").trimEnd();
      } catch (error) {
        if (isAbortedStartupError(error)) throw error;
        if (error instanceof RvwError && error.code === "PROCESS_FAILED") {
          throw new RvwError(
            "GITHUB_ERROR",
            "Pull RequestのApprove数をGitHubから取得できませんでした。",
            {
              cause: error,
              details: error.details,
              suggestions: ["PRの閲覧権限とgh認証を確認してください。"],
            },
          );
        }
        throw error;
      }
      let decoded: unknown;
      try {
        decoded = JSON.parse(output);
      } catch (error) {
        throw new RvwError("GITHUB_ERROR", "GitHub CLIのPull Request review応答が不正です。", {
          cause: error,
        });
      }
      const parsed = ghOpinionatedReviewsSchema.safeParse(decoded);
      if (!parsed.success || parsed.data.data.node === null) {
        throw new RvwError("GITHUB_ERROR", "GitHub CLIのPull Request review応答が不正です。", {
          details: parsed.success ? { pullRequestId } : parsed.error.flatten(),
        });
      }
      const reviews = parsed.data.data.node.latestOpinionatedReviews;
      approvalCount += reviews.nodes.filter((review) => review.state === "APPROVED").length;
      hasNextPage = reviews.pageInfo.hasNextPage;
      if (!hasNextPage) break;
      const nextCursor = reviews.pageInfo.endCursor;
      if (nextCursor === null || seenCursors.has(nextCursor)) {
        throw new RvwError(
          "GITHUB_ERROR",
          "GitHub CLIのPull Request review pagination応答が不正です。",
          {
            details: { pullRequestId },
          },
        );
      }
      seenCursors.add(nextCursor);
      after = nextCursor;
    }
    return approvalCount;
  }

  private async getPullRequestStatus(reference: string): Promise<GitHubPullRequestStatus> {
    let output: string;
    try {
      const result = await this.run("gh", ["pr", "view", reference, "--json", "id,state,isDraft"], {
        timeoutMs: 60_000,
      });
      output = result.stdout.toString("utf8").trimEnd();
    } catch (error) {
      if (error instanceof RvwError && error.code === "PROCESS_FAILED") {
        throw new RvwError("GITHUB_ERROR", "Pull Request状態をGitHubから取得できませんでした。", {
          cause: error,
          details: error.details,
          suggestions: ["PR URLとgh認証を確認してください。"],
        });
      }
      throw error;
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(output);
    } catch (error) {
      throw new RvwError("GITHUB_ERROR", "GitHub CLIのPull Request状態応答が不正です。", {
        cause: error,
      });
    }
    const parsed = ghPullRequestStatusSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new RvwError("GITHUB_ERROR", "GitHub CLIのPull Request状態応答が不正です。", {
        details: parsed.error.flatten(),
      });
    }
    return {
      state: parsed.data.state,
      isDraft: parsed.data.isDraft,
      approvalCount: await this.getApprovalCount(parsed.data.id),
    };
  }

  async getPullRequestStatuses(
    references: readonly string[],
  ): Promise<GitHubPullRequestStatusResult[]> {
    if (references.length === 0) return [];
    await this.assertAuthenticated();
    const outcomes: Array<GitHubPullRequestStatusResult | undefined> = Array.from(
      { length: references.length },
      () => undefined,
    );
    let nextIndex = 0;
    const workerCount = Math.min(4, references.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (nextIndex < references.length) {
          const index = nextIndex;
          nextIndex += 1;
          const reference = references[index];
          if (!reference) continue;
          try {
            outcomes[index] = {
              status: "fulfilled",
              value: await this.getPullRequestStatus(reference),
            };
          } catch (error) {
            outcomes[index] = { status: "rejected", error };
          }
        }
      }),
    );
    return outcomes.map((outcome) => {
      if (!outcome) {
        throw new RvwError("INTERNAL_ERROR", "Pull Request状態の一括取得結果が不足しています。", {
          status: 500,
        });
      }
      return outcome;
    });
  }

  async getPullRequest(
    reference: string | undefined,
    cwd: string,
    startup?: AbortSignal,
  ): Promise<GitHubPullRequest> {
    await this.assertAuthenticated(startup);
    const fields = [
      "id",
      "author",
      "number",
      "url",
      "title",
      "body",
      "createdAt",
      "updatedAt",
      "state",
      "isDraft",
      "baseRefName",
      "baseRefOid",
      "headRefName",
      "headRefOid",
      "headRepository",
      "headRepositoryOwner",
    ].join(",");
    const args = ["pr", "view"];
    if (reference !== undefined && reference.length > 0) args.push(reference);
    args.push("--json", fields);
    let output: string;
    try {
      const result = await this.run("gh", args, {
        cwd,
        timeoutMs: 60_000,
        ...(startup ? { signal: startup } : {}),
      });
      output = result.stdout.toString("utf8").trimEnd();
    } catch (error) {
      if (isAbortedStartupError(error)) throw error;
      if (error instanceof RvwError && error.code === "PROCESS_FAILED") {
        throw new RvwError("GITHUB_ERROR", "Pull Request情報をGitHubから取得できませんでした。", {
          cause: error,
          details: error.details,
          suggestions: ["PR URLまたは番号とgh認証を確認してください。"],
        });
      }
      throw error;
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(output);
    } catch (error) {
      throw new RvwError("GITHUB_ERROR", "GitHub CLIのPull Request応答が不正です。", {
        cause: error,
      });
    }
    const parsed = ghPullRequestSchema.safeParse(decoded);
    if (!parsed.success) {
      throw new RvwError("GITHUB_ERROR", "GitHub CLIのPull Request応答が不正です。", {
        details: parsed.error.flatten(),
      });
    }
    const identity = parsePullRequestUrl(parsed.data.url);
    return {
      host: "github.com",
      owner: identity.owner,
      repository: identity.repository,
      number: parsed.data.number,
      url: parsed.data.url,
      authorLogin: parsed.data.author?.login ?? null,
      headRepositoryOwner: parsed.data.headRepositoryOwner?.login ?? null,
      headRepositoryName: parsed.data.headRepository?.name ?? null,
      title: parsed.data.title,
      body: parsed.data.body ?? "",
      baseRefName: parsed.data.baseRefName,
      baseOid: parsed.data.baseRefOid,
      headRefName: parsed.data.headRefName,
      headOid: parsed.data.headRefOid,
      createdAt: parsed.data.createdAt,
      updatedAt: parsed.data.updatedAt,
      state: parsed.data.state,
      isDraft: parsed.data.isDraft,
      approvalCount: await this.getApprovalCount(parsed.data.id, startup),
    };
  }

  async listPullRequestArtifacts(pr: PullRequestIdentity): Promise<GitHubArtifact[]> {
    const { owner, repository, number } = pr;
    if (
      !/^[a-z0-9_-]+$/iu.test(owner) ||
      !/^(?!\.{1,2}$)[a-z0-9_.-]+$/iu.test(repository) ||
      !Number.isSafeInteger(number) ||
      number < 1
    ) {
      throw new RvwError("INVALID_INPUT", "GitHub Pull Requestの識別情報が不正です。");
    }
    let stdout: Buffer;
    try {
      ({ stdout } = await this.run(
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
          `repos/${owner}/${repository}/pulls/${number}/artifacts?commit_oid=all&per_page=100`,
        ],
        {
          timeoutMs: DEFAULT_PROCESS_TIMEOUT_MS,
          maxStdoutBytes: DEFAULT_PROCESS_STDOUT_BYTES,
          maxStderrBytes: MAX_GITHUB_ATTACHMENT_STDERR_BYTES,
        },
      ));
    } catch (error) {
      if (error instanceof RvwError && error.code === "GH_NOT_FOUND") {
        throw new RvwError(error.code, error.message);
      }
      if (error instanceof RvwError && error.code === "PROCESS_TIMEOUT") {
        throw new RvwError(error.code, "GitHub Artifactsの取得がタイムアウトしました。", {
          status: 504,
        });
      }
      if (error instanceof RvwError && error.code === "PROCESS_OUTPUT_LIMIT") {
        throw new RvwError("GITHUB_ERROR", "GitHub Artifactsの応答がサイズ上限を超えました。", {
          status: 502,
        });
      }
      throw new RvwError(
        "GITHUB_ERROR",
        "GitHub Artifactsを取得できませんでした。gh認証、PRの閲覧権限とFeature previewの設定を確認してください。",
        { status: 502 },
      );
    }
    try {
      const artifacts = artifactPagesSchema.parse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(stdout)),
      );
      return artifacts.map((item) => ({
        number: item.number,
        name: item.name,
        type: item.type === "embedded_html" || item.type === "generic" ? item.type : "unknown",
        body: item.body,
        commitOid: item.commit_oid ?? null,
        creator: item.creator?.login ?? null,
        updatedAt: item.updated_at ?? null,
      }));
    } catch {
      throw new RvwError("GITHUB_ERROR", "GitHub Artifactsの応答が不正です。", { status: 502 });
    }
  }

  getAttachment(absoluteUrl: string): Promise<{ content: Buffer; byteLength: number }> {
    return this.fetchAttachment(
      canonicalGitHubAttachmentUrl(absoluteUrl),
      MAX_GITHUB_ATTACHMENT_BYTES,
    );
  }

  getArtifactAttachment(
    absoluteUrl: string,
    signal?: AbortSignal,
  ): Promise<{ content: Buffer; byteLength: number }> {
    return this.fetchAttachment(
      canonicalArtifactAttachmentUrl(absoluteUrl),
      MAX_ARTIFACT_ATTACHMENT_BYTES,
      signal,
    );
  }

  private async fetchAttachment(
    canonicalUrl: string | null,
    maxBytes: number,
    signal?: AbortSignal,
  ): Promise<{ content: Buffer; byteLength: number }> {
    if (!canonicalUrl) {
      throw new RvwError("INVALID_INPUT", "GitHub user attachment URLが不正です。");
    }
    try {
      signal?.throwIfAborted();
      const result = await this.run("gh", ["api", canonicalUrl], {
        ...(signal ? { signal } : {}),
        timeoutMs: GITHUB_ATTACHMENT_TIMEOUT_MS,
        maxStdoutBytes: maxBytes,
        maxStderrBytes: MAX_GITHUB_ATTACHMENT_STDERR_BYTES,
      });
      return { content: result.stdout, byteLength: result.stdout.byteLength };
    } catch (error) {
      if (signal?.aborted) {
        throw new RvwError("PROCESS_FAILED", "添付ファイルの取得が中断されました。", {
          status: 499,
        });
      }
      if (
        error instanceof RvwError &&
        error.code === "PROCESS_OUTPUT_LIMIT" &&
        (error.details as { stream?: unknown } | undefined)?.stream === "stdout"
      ) {
        throw new RvwError(
          "FILE_TOO_LARGE",
          `GitHub attachmentは${maxBytes / (1024 * 1024)} MiB以下にしてください。`,
          {
            status: 413,
          },
        );
      }
      if (error instanceof RvwError && error.code === "GH_NOT_FOUND") {
        // The process error's details include the gh argument list, and that list contains the attachment URL.
        throw new RvwError(error.code, error.message);
      }
      if (error instanceof RvwError && error.code === "PROCESS_TIMEOUT") {
        throw new RvwError("PROCESS_TIMEOUT", "GitHub attachmentの取得がタイムアウトしました。", {
          status: 504,
        });
      }
      throw new RvwError(
        "GITHUB_ERROR",
        "GitHub attachmentを取得できませんでした。gh認証と添付ファイルの閲覧権限を確認してください。",
        { status: 502 },
      );
    }
  }
}
