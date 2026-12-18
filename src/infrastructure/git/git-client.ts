import { navigationPathspecs } from "../../shared/navigation-packs.js";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { TextDecoder } from "node:util";
import type {
  ChangedFile,
  CommitSummary,
  DocumentAvailability,
  SearchOptions,
  SearchResult,
  TreeEntry,
  TreeEntryKind,
} from "../../domain/models.js";
import {
  GIT_OBJECT_ID_PATTERN,
  NAVIGATION_LOOKUP_MS,
  NAVIGATION_BATCH_FILES,
  NAVIGATION_BATCH_BYTES,
  MAX_MARKDOWN_ASSET_BYTES,
  MAX_REPOSITORY_PDF_BYTES,
  MAX_SEARCH_RESULTS,
  MAX_SEARCH_STDOUT_BYTES,
  MAX_TEXT_DOCUMENT_BYTES,
} from "../../shared/constants.js";
import { findFixedStringMatches } from "../../domain/search.js";
import { isAbortedStartupError, RvwError, type SerializedRvwError } from "../../shared/errors.js";
import { parseCanonicalInteger } from "../../shared/parse-canonical-integer.js";
import { runProcess, runText, type RunProcessOptions } from "../process/run-process.js";

const utf8Fatal = new TextDecoder("utf-8", { fatal: true });

/** Git prints object IDs in lowercase. Either spelling names that same commit. */
export function canonicalGitOid(oid: string): string {
  return oid.toLowerCase();
}

export function gitOidEquals(actual: string, expected: string): boolean {
  return canonicalGitOid(actual) === canonicalGitOid(expected);
}

export interface RepositoryContext {
  worktreePath: string;
  gitCommonDir: string;
}

export interface HeadState {
  oid: string;
  branch: string | null;
}

export interface WorktreeStatus {
  entries: string[];
  trackedEntries: string[];
  untrackedEntries: string[];
}

export interface EnsuredCommitRef {
  ref: string;
  created: boolean;
}

export interface BlobContent {
  availability: DocumentAvailability;
  text: string | null;
  byteLength: number | null;
  entryKind: TreeEntryKind;
  oid: string | null;
  normalizedLineEndings: boolean;
}

function decodeTextBlob(entry: TreeEntry, buffer: Buffer): BlobContent {
  if (buffer.includes(0)) {
    return {
      availability: "binary",
      text: null,
      byteLength: buffer.length,
      entryKind: entry.kind,
      oid: entry.oid,
      normalizedLineEndings: false,
    };
  }
  let decoded: string;
  try {
    decoded = utf8Fatal.decode(buffer);
  } catch {
    return {
      availability: "binary",
      text: null,
      byteLength: buffer.length,
      entryKind: entry.kind,
      oid: entry.oid,
      normalizedLineEndings: false,
    };
  }
  const normalized = decoded.replace(/\r\n?/g, "\n");
  return {
    availability: "available",
    text: normalized,
    byteLength: buffer.length,
    entryKind: entry.kind,
    oid: entry.oid,
    normalizedLineEndings: normalized !== decoded,
  };
}

export interface RepositoryAsset {
  content: Buffer;
  oid: string;
  byteLength: number;
}

export interface SearchGitResult {
  results: Array<Omit<SearchResult, "document">>;
  truncated: boolean;
  stdoutBytes: number;
}

function completedProcessExit(error: RvwError): boolean {
  const details = error.details;
  return (
    typeof details === "object" &&
    details !== null &&
    "exitCode" in details &&
    typeof details.exitCode === "number" &&
    !("systemCode" in details)
  );
}

/** A finished git command can mean the directory is not a repository. A spawn failure cannot. */
export function repositoryContextFailure(cwd: string, error: unknown): RvwError {
  if (error instanceof RvwError && error.code === "PROCESS_FAILED" && completedProcessExit(error)) {
    return new RvwError("NOT_IN_GIT_REPOSITORY", `${cwd} はGit repositoryではありません。`, {
      cause: error,
    });
  }
  if (error instanceof RvwError) return error;
  return new RvwError("INTERNAL_ERROR", "Git repositoryを確認できませんでした。", {
    status: 500,
    cause: error instanceof Error ? error : undefined,
    ...(error instanceof Error ? {} : { details: { error } }),
  });
}

function serializedObservedError(error: unknown): SerializedRvwError | { message: string } {
  if (error instanceof RvwError) return error.toJSON();
  if (error instanceof Error) return { message: error.message };
  return { message: "一時refの後処理に失敗しました。" };
}

function rethrowObserved(error: unknown): never {
  if (error instanceof Error) throw error;
  throw new RvwError("INTERNAL_ERROR", "一時refの後処理に失敗しました。", {
    status: 500,
    details: { error },
  });
}

function assertGitPath(filePath: string): void {
  if (
    filePath.length === 0 ||
    filePath.includes("\0") ||
    path.posix.isAbsolute(filePath) ||
    filePath.split("/").includes("..")
  ) {
    throw new RvwError("INVALID_INPUT", `Git pathが不正です: ${filePath}`);
  }
}

function kindFor(mode: string, type: "blob" | "commit"): TreeEntryKind {
  if (mode === "120000") return "symlink";
  if (mode === "160000" || type === "commit") return "submodule";
  return "file";
}

function gitObjectType(type: string): "blob" | "commit" {
  if (type === "blob" || type === "commit") return type;
  throw new RvwError("INTERNAL_ERROR", "git ls-treeの種別が不正です。");
}

function gitObjectSize(sizeValue: string): number | null {
  if (sizeValue === "-") return null;
  if (!/^\d+$/.test(sizeValue)) {
    throw new RvwError("INTERNAL_ERROR", "git ls-treeのサイズが不正です。");
  }
  const size = Number(sizeValue);
  if (!Number.isSafeInteger(size)) {
    throw new RvwError("INTERNAL_ERROR", "git ls-treeのサイズが不正です。");
  }
  return size;
}

export function parseLsTree(buffer: Buffer): TreeEntry[] {
  const entries: TreeEntry[] = [];
  for (const raw of buffer.toString("utf8").split("\0")) {
    if (raw.length === 0) continue;
    const tab = raw.indexOf("\t");
    if (tab < 0) throw new RvwError("INTERNAL_ERROR", "git ls-treeの出力を解析できません。");
    const metadata = raw.slice(0, tab).trim().split(/\s+/);
    const [mode, typeValue, oid, sizeValue] = metadata;
    if (!mode || !typeValue || !oid || sizeValue === undefined) {
      throw new RvwError("INTERNAL_ERROR", "git ls-treeのメタデータが不正です。");
    }
    const type = gitObjectType(typeValue);
    entries.push({
      mode,
      type,
      oid,
      size: gitObjectSize(sizeValue),
      path: raw.slice(tab + 1),
      kind: kindFor(mode, type),
    });
  }
  return entries;
}

function renameSimilarity(value: string): number {
  if (!/^\d{1,3}$/.test(value)) {
    throw new RvwError("INTERNAL_ERROR", "git diff --name-statusの類似度が不正です。");
  }
  const similarity = Number(value);
  if (similarity > 100) {
    throw new RvwError("INTERNAL_ERROR", "git diff --name-statusの類似度が不正です。");
  }
  return similarity;
}

export function parseNameStatus(buffer: Buffer): ChangedFile[] {
  const values = buffer.toString("utf8").split("\0");
  const files: ChangedFile[] = [];
  for (let index = 0; index < values.length;) {
    const status = values[index++];
    if (!status) continue;
    const code = status[0];
    const similarityValue = status.slice(1);
    if (code === "R" || code === "C") {
      const oldPath = values[index++];
      const newPath = values[index++];
      if (oldPath === undefined || newPath === undefined) {
        throw new RvwError("INTERNAL_ERROR", "git diff --name-statusのrename出力が不正です。");
      }
      files.push({
        kind: "renamed",
        status,
        similarity: similarityValue ? renameSimilarity(similarityValue) : null,
        oldPath,
        newPath,
      });
      continue;
    }
    const filePath = values[index++];
    if (filePath === undefined) {
      throw new RvwError("INTERNAL_ERROR", "git diff --name-statusの出力が不正です。");
    }
    const kind =
      code === "A"
        ? "added"
        : code === "D"
          ? "deleted"
          : code === "M"
            ? "modified"
            : code === "T"
              ? "type-changed"
              : null;
    if (kind === null) {
      throw new RvwError("INTERNAL_ERROR", "git diff --name-statusの種別が不正です。");
    }
    files.push({
      kind,
      status,
      similarity: null,
      oldPath: code === "A" ? null : filePath,
      newPath: code === "D" ? null : filePath,
    });
  }
  return files;
}

export function parseCommitLog(value: string): CommitSummary[] {
  const commits: CommitSummary[] = [];
  for (const rawRecord of value.split("\x1e")) {
    const record = rawRecord.replace(/^\n+|\n+$/g, "");
    if (!record) continue;
    const [oid, parents, authorName, authoredAt, subject, ...extra] = record.split("\0");
    if (
      !oid ||
      parents === undefined ||
      !authorName ||
      !authoredAt ||
      subject === undefined ||
      extra.length > 0
    ) {
      throw new RvwError("INTERNAL_ERROR", "git logの出力を解析できません。");
    }
    commits.push({
      oid,
      parentOids: parents ? parents.split(" ") : [],
      subject,
      authorName,
      authoredAt,
    });
  }
  return commits;
}

function parseGithubRemote(remote: string): { owner: string; repository: string } | null {
  const normalized = remote.trim().replace(/\.git$/, "");
  const match =
    /^(?:https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^/]+)\/([^/]+)$/.exec(
      normalized,
    );
  if (!match?.[1] || !match[2]) return null;
  return { owner: match[1], repository: match[2] };
}

function gitGrepLine(value: string): number {
  const line = parseCanonicalInteger(value, { min: 1, max: Number.MAX_SAFE_INTEGER });
  if (line === undefined) throw new RvwError("INTERNAL_ERROR", "git grepの行番号が不正です。");
  return line;
}

export function parseGitGrepOutput(
  stdout: Buffer,
  query: string,
  options: SearchOptions,
  limit = MAX_SEARCH_RESULTS,
  dropIncompleteTail = false,
): { results: Array<Omit<SearchResult, "document">>; offset: number } {
  const results: Array<Omit<SearchResult, "document">> = [];
  let offset = 0;
  while (offset < stdout.length && results.length < limit) {
    const nul = stdout.indexOf(0, offset);
    if (nul < 0) break;
    const filename = stdout.subarray(offset, nul).toString("utf8");
    const lineSeparator = stdout.indexOf(0, nul + 1);
    if (lineSeparator < 0) break;
    const newline = stdout.indexOf(10, lineSeparator + 1);
    // A capped stdout can end inside a line. That fragment is not a match.
    if (newline < 0 && dropIncompleteTail) break;
    const end = newline < 0 ? stdout.length : newline;
    const line = gitGrepLine(stdout.subarray(nul + 1, lineSeparator).toString("utf8"));
    const text = stdout.subarray(lineSeparator + 1, end).toString("utf8");
    const pathSeparator = filename.indexOf(":");
    const matches = findFixedStringMatches(text, query, options);
    if (matches.length === 0) {
      offset = end + (newline < 0 ? 0 : 1);
      continue;
    }
    results.push({
      path: pathSeparator < 0 ? filename : filename.slice(pathSeparator + 1),
      line,
      text,
      matches,
    });
    offset = end + (newline < 0 ? 0 : 1);
  }
  return { results, offset };
}

export function gitGrepWasTruncated(
  parsed: { offset: number },
  stdoutByteLength: number,
  stdoutTruncated: boolean,
): boolean {
  return stdoutTruncated || parsed.offset < stdoutByteLength;
}

export class GitClient {
  private gitProcess(
    executable: string,
    args: readonly string[],
    options: RunProcessOptions = {},
  ): ReturnType<typeof runProcess> {
    return runProcess(executable, args, options);
  }

  private gitText(
    executable: string,
    args: readonly string[],
    options: RunProcessOptions = {},
  ): ReturnType<typeof runText> {
    return runText(executable, args, options);
  }

  async doctor(cwd: string): Promise<{ version: string; repository: RepositoryContext | null }> {
    const version = await this.gitText("git", ["--version"]);
    let repository: RepositoryContext | null = null;
    try {
      repository = await this.repositoryContext(cwd);
    } catch (error) {
      if (!(error instanceof RvwError) || error.code !== "NOT_IN_GIT_REPOSITORY") throw error;
    }
    return { version, repository };
  }

  async repositoryContext(cwd: string): Promise<RepositoryContext> {
    try {
      const [rootValue, commonValue] = await Promise.all([
        this.gitText("git", ["rev-parse", "--show-toplevel"], { cwd }),
        this.gitText("git", ["rev-parse", "--git-common-dir"], { cwd }),
      ]);
      const worktreePath = path.resolve(cwd, rootValue);
      return {
        worktreePath,
        gitCommonDir: path.isAbsolute(commonValue)
          ? path.resolve(commonValue)
          : path.resolve(worktreePath, commonValue),
      };
    } catch (error) {
      throw repositoryContextFailure(cwd, error);
    }
  }

  async assertBaseRepository(cwd: string, owner: string, repository: string): Promise<string> {
    const remoteNames = (await this.gitText("git", ["remote"], { cwd }))
      .split("\n")
      .map((value) => value.trim())
      .filter(Boolean);
    for (const remoteName of remoteNames) {
      const urls = (await this.gitText("git", ["remote", "get-url", "--all", remoteName], { cwd }))
        .split("\n")
        .filter(Boolean);
      for (const url of urls) {
        const parsed = parseGithubRemote(url);
        if (
          parsed &&
          parsed.owner.toLowerCase() === owner.toLowerCase() &&
          parsed.repository.toLowerCase() === repository.toLowerCase()
        ) {
          return url;
        }
      }
    }
    throw new RvwError(
      "REPOSITORY_MISMATCH",
      `現在のrepositoryは ${owner}/${repository} のbase repository cloneではありません。`,
      {
        suggestions: [
          `${owner}/${repository} をcloneしたrepositoryまたはそのworktreeから実行してください。`,
        ],
      },
    );
  }

  async hasObject(cwd: string, oid: string): Promise<boolean> {
    const result = await this.gitProcess("git", ["cat-file", "-e", `${oid}^{commit}`], {
      cwd,
      allowExitCodes: [1, 128],
    });
    return result.exitCode === 0;
  }

  async ensurePullRequestObjects(
    input: {
      cwd: string;
      remoteUrl: string;
      number: number;
      baseRefName: string;
      baseOid: string;
      headOid: string;
    },
    startup?: AbortSignal,
  ): Promise<void> {
    const operationId = randomUUID();
    const prefix = `refs/rvw/tmp/${operationId}`;
    let operationError: unknown;
    try {
      if (!(await this.hasObject(input.cwd, input.headOid))) {
        const temporaryRef = `${prefix}/head`;
        await this.gitProcess(
          "git",
          [
            "fetch",
            "--no-write-fetch-head",
            "--no-tags",
            input.remoteUrl,
            `+refs/pull/${input.number}/head:${temporaryRef}`,
          ],
          { cwd: input.cwd, timeoutMs: 120_000, ...(startup ? { signal: startup } : {}) },
        );
        const fetched = await this.gitText("git", ["rev-parse", temporaryRef], { cwd: input.cwd });
        if (fetched !== input.headOid) {
          throw new RvwError(
            "LOCAL_STATE_INCONSISTENT",
            "取得したPR headがGitHubのOIDと一致しません。",
            {
              details: { expected: input.headOid, actual: fetched },
              suggestions: [`rvw pr reset https://github.com/.../pull/${input.number} --yes`],
            },
          );
        }
      }
      if (!(await this.hasObject(input.cwd, input.baseOid))) {
        const temporaryRef = `${prefix}/base-tip`;
        await this.gitProcess(
          "git",
          [
            "fetch",
            "--no-write-fetch-head",
            "--no-tags",
            input.remoteUrl,
            `+refs/heads/${input.baseRefName}:${temporaryRef}`,
          ],
          { cwd: input.cwd, timeoutMs: 120_000, ...(startup ? { signal: startup } : {}) },
        );
        const fetched = await this.gitText("git", ["rev-parse", temporaryRef], { cwd: input.cwd });
        if (fetched !== input.baseOid) {
          throw new RvwError(
            "LOCAL_STATE_INCONSISTENT",
            "取得したbase tipがGitHubのOIDと一致しません。",
            {
              details: { expected: input.baseOid, actual: fetched },
              suggestions: [`rvw pr reset https://github.com/.../pull/${input.number} --yes`],
            },
          );
        }
      }
    } catch (error) {
      operationError = error;
    }
    // Cleanup failure after a successful fetch must not look like the temporary ref is gone.
    let cleanupError: unknown;
    try {
      await this.deleteRefsByPrefix(input.cwd, `${prefix}/`);
    } catch (error) {
      cleanupError = error;
    }
    if (
      operationError instanceof RvwError &&
      cleanupError !== undefined &&
      isAbortedStartupError(operationError)
    ) {
      throw new RvwError("PROCESS_FAILED", "起動の中断中に一時refの削除に失敗しました。", {
        ...(cleanupError instanceof Error ? { cause: cleanupError } : {}),
        details: {
          cancellation: operationError.toJSON(),
          cleanup: serializedObservedError(cleanupError),
        },
      });
    }
    if (operationError === undefined && cleanupError !== undefined) rethrowObserved(cleanupError);
    if (operationError !== undefined) rethrowObserved(operationError);
  }

  async mergeBase(cwd: string, baseOid: string, headOid: string): Promise<string> {
    return await this.gitText("git", ["merge-base", baseOid, headOid], { cwd });
  }

  async isAncestor(cwd: string, ancestor: string, descendant: string): Promise<boolean> {
    const result = await this.gitProcess(
      "git",
      ["merge-base", "--is-ancestor", ancestor, descendant],
      {
        cwd,
        allowExitCodes: [1],
      },
    );
    return result.exitCode === 0;
  }

  async worktreeStatus(cwd: string): Promise<WorktreeStatus> {
    const output = await this.gitText(
      "git",
      ["status", "--porcelain=v1", "--untracked-files=normal"],
      {
        cwd,
      },
    );
    const entries = output.split("\n").filter(Boolean);
    return {
      entries,
      trackedEntries: entries.filter((entry) => !entry.startsWith("?? ")),
      untrackedEntries: entries.filter((entry) => entry.startsWith("?? ")),
    };
  }

  async headState(cwd: string): Promise<HeadState> {
    const oid = await this.gitText("git", ["rev-parse", "HEAD"], { cwd });
    const branchResult = await this.gitProcess(
      "git",
      ["symbolic-ref", "--quiet", "--short", "HEAD"],
      {
        cwd,
        allowExitCodes: [1],
      },
    );
    return {
      oid,
      branch:
        branchResult.exitCode === 0 ? branchResult.stdout.toString("utf8").trim() || null : null,
    };
  }

  commitRef(number: number, oid: string): string {
    // Git rejects a ref path component that is exactly a 40-hex object ID.
    return `refs/rvw/pr/${number}/commits/oid-${canonicalGitOid(oid)}`;
  }

  async ensureCommitRef(cwd: string, number: number, oid: string): Promise<EnsuredCommitRef> {
    const canonical = canonicalGitOid(oid);
    const ref = this.commitRef(number, canonical);
    const existing = await this.gitProcess("git", ["show-ref", "--verify", "--hash", ref], {
      cwd,
      allowExitCodes: [1, 128],
    });
    if (existing.exitCode === 0) {
      const value = existing.stdout.toString("utf8").trim();
      if (!gitOidEquals(value, canonical)) {
        throw new RvwError("LOCAL_STATE_INCONSISTENT", `Git ref ${ref} のOIDが不正です。`);
      }
      return { ref, created: false };
    }
    await this.gitProcess("git", ["update-ref", ref, canonical], { cwd });
    return { ref, created: true };
  }

  async deleteRef(cwd: string, ref: string, expectedOid: string): Promise<void> {
    await this.gitProcess("git", ["update-ref", "-d", ref, canonicalGitOid(expectedOid)], { cwd });
  }

  async verifyCommitRef(cwd: string, number: number, oid: string): Promise<boolean> {
    const ref = this.commitRef(number, oid);
    try {
      return gitOidEquals(await this.gitText("git", ["rev-parse", "--verify", ref], { cwd }), oid);
    } catch {
      return false;
    }
  }

  async listRefsByPrefix(cwd: string, prefix: string): Promise<string[]> {
    const output = await this.gitProcess(
      "git",
      ["for-each-ref", "--format=%(refname)%00", prefix],
      {
        cwd,
      },
    );
    return output.stdout
      .toString("utf8")
      .split("\0")
      .map((value) => value.trim())
      .filter(Boolean);
  }

  async deleteRefsByPrefix(cwd: string, prefix: string): Promise<number> {
    const refs = await this.listRefsByPrefix(cwd, prefix);
    if (refs.length === 0) return 0;
    const input = ["start", ...refs.map((ref) => `delete ${ref}`), "prepare", "commit", ""].join(
      "\n",
    );
    await this.gitProcess("git", ["update-ref", "--stdin"], { cwd, input });
    return refs.length;
  }

  async replacePullRequestRefsForReset(
    cwd: string,
    number: number,
    headOid: string,
  ): Promise<{ ref: string; removedCount: number }> {
    const prefix = `refs/rvw/pr/${number}/`;
    const existing = await this.listRefsByPrefix(cwd, prefix);
    const canonical = canonicalGitOid(headOid);
    const ref = this.commitRef(number, canonical);
    const commands: string[] = ["start"];
    for (const ref of existing) {
      if (ref !== this.commitRef(number, canonical)) commands.push(`delete ${ref}`);
    }
    commands.push(
      existing.includes(ref) ? `update ${ref} ${canonical}` : `create ${ref} ${canonical}`,
      "prepare",
      "commit",
      "",
    );
    await this.gitProcess("git", ["update-ref", "--stdin"], { cwd, input: commands.join("\n") });
    return { ref, removedCount: existing.length };
  }

  async commits(cwd: string, oldOid: string, newOid: string): Promise<CommitSummary[]> {
    const output = await this.gitText(
      "git",
      [
        "log",
        "--reverse",
        "--ancestry-path",
        "--format=%H%x00%P%x00%an%x00%aI%x00%s%x1e",
        `${oldOid}..${newOid}`,
      ],
      { cwd },
    );
    return parseCommitLog(output);
  }

  async firstParent(cwd: string, oid: string): Promise<string | null> {
    const parents = await this.gitText("git", ["show", "-s", "--format=%P", oid], { cwd });
    return parents.split(" ").filter(Boolean)[0] ?? null;
  }

  async tree(cwd: string, oid: string): Promise<TreeEntry[]> {
    const result = await this.gitProcess("git", ["ls-tree", "-r", "-z", "--long", oid], { cwd });
    return parseLsTree(result.stdout);
  }

  async changedFiles(cwd: string, oldOid: string, newOid: string): Promise<ChangedFile[]> {
    const result = await this.gitProcess(
      "git",
      ["diff", "--name-status", "-z", "--find-renames", oldOid, newOid],
      { cwd },
    );
    return parseNameStatus(result.stdout);
  }

  async changedFilesWithCopies(
    cwd: string,
    oldOid: string,
    newOid: string,
  ): Promise<ChangedFile[]> {
    const result = await this.gitProcess(
      "git",
      [
        "diff",
        "--name-status",
        "-z",
        "--find-renames",
        "--find-copies",
        "--find-copies-harder",
        oldOid,
        newOid,
      ],
      { cwd },
    );
    return parseNameStatus(result.stdout);
  }

  async readDocument(cwd: string, sourceOid: string, filePath: string): Promise<BlobContent> {
    assertGitPath(filePath);
    const result = await this.gitProcess(
      "git",
      ["ls-tree", "-z", "--long", sourceOid, "--", filePath],
      {
        cwd,
        allowExitCodes: [128],
      },
    );
    const entry = parseLsTree(result.stdout).find((candidate) => candidate.path === filePath);
    if (!entry) {
      return {
        availability: "missing",
        text: null,
        byteLength: null,
        entryKind: "file",
        oid: null,
        normalizedLineEndings: false,
      };
    }
    if (entry.kind === "submodule") {
      return {
        availability: "available",
        text: entry.oid,
        byteLength: Buffer.byteLength(entry.oid),
        entryKind: "submodule",
        oid: entry.oid,
        normalizedLineEndings: false,
      };
    }
    if ((entry.size ?? 0) > MAX_TEXT_DOCUMENT_BYTES) {
      return {
        availability: "too-large",
        text: null,
        byteLength: entry.size,
        entryKind: entry.kind,
        oid: entry.oid,
        normalizedLineEndings: false,
      };
    }
    const content = await this.gitProcess("git", ["cat-file", "blob", entry.oid], {
      cwd,
      maxStdoutBytes: MAX_TEXT_DOCUMENT_BYTES + 1,
    });
    return decodeTextBlob(entry, content.stdout);
  }

  /** Read only verified blob OIDs, with strict framing and bounded output. No path expressions. */
  async readBlobDocuments(
    cwd: string,
    entries: readonly TreeEntry[],
    signal?: AbortSignal,
  ): Promise<Map<string, BlobContent>> {
    const unique = [...new Map(entries.map((entry) => [entry.oid, entry])).values()];
    if (unique.length === 0) return new Map();
    if (
      unique.length > NAVIGATION_BATCH_FILES ||
      unique.some(
        (entry) =>
          !GIT_OBJECT_ID_PATTERN.test(entry.oid) ||
          entry.kind !== "file" ||
          entry.type !== "blob" ||
          entry.size === null ||
          entry.size < 0 ||
          entry.size > MAX_TEXT_DOCUMENT_BYTES,
      ) ||
      unique.reduce((bytes, entry) => bytes + entry.size!, 0) > NAVIGATION_BATCH_BYTES
    ) {
      throw new RvwError("INVALID_INPUT", "blob batchの対象またはサイズが不正です。");
    }
    const result = await this.gitProcess("git", ["cat-file", "--batch"], {
      cwd,
      ...(signal ? { signal } : {}),
      input: unique.map((entry) => entry.oid).join("\n") + "\n",
      maxStdoutBytes: NAVIGATION_BATCH_BYTES + 8192,
      timeoutMs: NAVIGATION_LOOKUP_MS,
    });
    const documents = new Map<string, BlobContent>();
    let offset = 0;
    for (const entry of unique) {
      const newline = result.stdout.indexOf(10, offset);
      const expected = `${entry.oid} blob ${entry.size}`;
      const end = newline + 1 + entry.size!;
      if (
        newline < 0 ||
        result.stdout.subarray(offset, newline).toString("ascii") !== expected ||
        result.stdout[end] !== 10
      ) {
        throw new RvwError(
          "PROCESS_FAILED",
          "Git blob batchの結果が要求したobjectと一致しません。",
        );
      }
      documents.set(entry.oid, decodeTextBlob(entry, result.stdout.subarray(newline + 1, end)));
      offset = end + 1;
    }
    if (offset !== result.stdout.length)
      throw new RvwError("PROCESS_FAILED", "Git blob batchに余分な出力があります。");
    return documents;
  }

  async readRepositoryPdf(cwd: string, sourceOid: string, filePath: string): Promise<Buffer> {
    assertGitPath(filePath);
    if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/iu.test(sourceOid)) {
      throw new RvwError("INVALID_INPUT", "PDFの取得には完全なcommit OIDが必要です。");
    }
    // Only local, unmodified Git objects. Never fetch from a promisor remote or run LFS filters.
    const env = {
      ...process.env,
      GIT_NO_LAZY_FETCH: "1",
      GIT_ALLOW_PROTOCOL: "",
      GIT_NO_REPLACE_OBJECTS: "1",
    };
    const commit = await this.gitProcess(
      "git",
      ["rev-parse", "--quiet", "--verify", `${sourceOid}^{commit}`],
      { cwd, env, allowExitCodes: [1, 128] },
    );
    if (commit.exitCode !== 0 || !gitOidEquals(commit.stdout.toString("utf8").trim(), sourceOid)) {
      throw new RvwError("COMMIT_NOT_FOUND", "PDFの取得元commitが見つかりません。", {
        status: 404,
      });
    }
    const result = await this.gitProcess(
      "git",
      ["--literal-pathspecs", "ls-tree", "-z", "--long", sourceOid, "--", filePath],
      { cwd, env },
    );
    // parseLsTree accepts blob and gitlink entries only. An exact path can also be a directory.
    const entry =
      result.stdout.toString("ascii", 0, 6) === "040000"
        ? undefined
        : parseLsTree(result.stdout).find((candidate) => candidate.path === filePath);
    if (!entry || entry.kind !== "file" || entry.size === null) {
      throw new RvwError("DOCUMENT_NOT_FOUND", "指定したcommitに通常のPDFファイルがありません。", {
        status: 404,
      });
    }
    if (entry.size > MAX_REPOSITORY_PDF_BYTES) {
      throw new RvwError("FILE_TOO_LARGE", "PDFは10 MiB以下にしてください。", { status: 413 });
    }
    const { stdout } = await this.gitProcess("git", ["cat-file", "blob", entry.oid], {
      cwd,
      env,
      maxStdoutBytes: MAX_REPOSITORY_PDF_BYTES,
    });
    return stdout;
  }

  async readRepositoryAsset(
    cwd: string,
    sourceOid: string,
    filePath: string,
  ): Promise<RepositoryAsset> {
    assertGitPath(filePath);
    const result = await this.gitProcess(
      "git",
      ["ls-tree", "-z", "--long", sourceOid, "--", filePath],
      {
        cwd,
        allowExitCodes: [128],
      },
    );
    const entry = parseLsTree(result.stdout).find((candidate) => candidate.path === filePath);
    if (!entry || entry.kind === "submodule") {
      throw new RvwError("DOCUMENT_NOT_FOUND", "Markdown assetが見つかりません。", {
        status: 404,
      });
    }
    if ((entry.size ?? 0) > MAX_MARKDOWN_ASSET_BYTES) {
      throw new RvwError("FILE_TOO_LARGE", "Markdown assetは5 MiB以下にしてください。", {
        status: 413,
      });
    }
    const content = await this.gitProcess("git", ["cat-file", "blob", entry.oid], {
      cwd,
      maxStdoutBytes: MAX_MARKDOWN_ASSET_BYTES + 1,
    });
    return { content: content.stdout, oid: entry.oid, byteLength: content.stdout.length };
  }

  /** File names only: line-result limits must not hide definitions behind many usages.
   * -a avoids working-tree attributes affecting a search of an immutable commit.
   * Tree entries and the blob decoder still reject binary/oversized parser input.
   */
  async navigationPaths(
    cwd: string,
    oid: string,
    names: string[],
    language: string,
    signal?: AbortSignal,
  ): Promise<{ paths: Set<string>; truncated: boolean }> {
    if (!GIT_OBJECT_ID_PATTERN.test(oid) || names.length === 0)
      throw new RvwError("INVALID_INPUT", "定義探索のcommitまたは名前が不正です。");
    const result = await this.gitProcess(
      "git",
      [
        "grep",
        "--full-name",
        "--no-color",
        "-l",
        "-z",
        "-a",
        "-F",
        "--no-textconv",
        ...names.flatMap((name) => ["-e", name]),
        oid,
        "--",
        ...navigationPathspecs(language),
      ],
      {
        cwd,
        ...(signal ? { signal } : {}),
        allowExitCodes: [1],
        timeoutMs: NAVIGATION_LOOKUP_MS,
        maxStdoutBytes: MAX_SEARCH_STDOUT_BYTES,
        truncateStdout: true,
      },
    );
    // Ignore a trailing partial filename when stdout is truncated.
    const records = result.stdout.toString("utf8").split("\0");
    records.pop();
    return {
      paths: new Set(
        records
          .filter((name) => name.startsWith(oid + ":"))
          .map((name) => name.slice(oid.length + 1)),
      ),
      truncated: result.stdoutTruncated,
    };
  }

  async search(
    cwd: string,
    oid: string,
    query: string,
    options: SearchOptions,
    signal?: AbortSignal,
  ): Promise<SearchGitResult> {
    const searchFlags = [...(options.matchCase ? [] : ["-i"])];
    const processResult = await this.gitProcess(
      "git",
      ["grep", "-z", "-n", "-I", "-F", ...searchFlags, "-e", query, oid],
      {
        cwd,
        ...(signal ? { signal } : {}),
        allowExitCodes: [1],
        maxStdoutBytes: MAX_SEARCH_STDOUT_BYTES,
        truncateStdout: true,
      },
    );
    if (processResult.exitCode === 1) {
      return { results: [], truncated: false, stdoutBytes: 0 };
    }
    const parsed = parseGitGrepOutput(
      processResult.stdout,
      query,
      options,
      MAX_SEARCH_RESULTS,
      processResult.stdoutTruncated,
    );
    return {
      results: parsed.results,
      truncated: gitGrepWasTruncated(
        parsed,
        processResult.stdout.length,
        processResult.stdoutTruncated,
      ),
      stdoutBytes: processResult.stdout.length,
    };
  }
}
