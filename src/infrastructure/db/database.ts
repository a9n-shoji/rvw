import {
  validateWalkthroughAssets,
  type WalkthroughAssetInput,
  type WalkthroughAssetMetadata,
} from "../../shared/walkthrough-assets.js";
import { canonicalCommentWatchWriteKey } from "../../shared/comment-watch-write-key.js";
import { htmlCommentAnchorSchema } from "../../shared/html-comment-anchor.js";
import { createHash, randomUUID } from "node:crypto";
import { STRUCTURE_NODE_NOTATIONS } from "../../domain/models.js";
import { storedCommentTargetKind, storedDocumentKind } from "../../domain/stored-comment-target.js";
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import envPaths from "env-paths";
import type {
  CommentFeedFilter,
  CommentFeedIndex,
  CodeReference,
  CommentPost,
  CommentPostModifier,
  CommentPostEvent,
  CommentTarget,
  DeletedStructure,
  DeletedWalkthrough,
  GitHubArtifactDetail,
  GitHubArtifactSummary,
  GitHubPullRequest,
  GitHubPullRequestState,
  PullRequest,
  PullRequestSummary,
  ResetCounts,
  ReviewComment,
  SourceAnchor,
  Structure,
  StructureDeleteCounts,
  StructureEdge,
  StructureNode,
  StructurePresentation,
  StructureSummary,
  Walkthrough,
  WalkthroughDeleteCounts,
  WalkthroughListItem,
  WalkthroughReference,
  WalkthroughSummary,
} from "../../domain/models.js";
import { artifactSummary, pullRequestAttachments } from "../../domain/github-artifact.js";
import { formatCommentUri } from "../../domain/comment-uri.js";
import { formatStructureUri } from "../../domain/structure-uri.js";
import {
  canonicalStructureBackboneEdgeIds,
  isStructureBackboneWeaklyConnected,
  structureBackboneNodeIds,
} from "../../domain/structure-presentation.js";
import { formatWalkthroughUri } from "../../domain/walkthrough-uri.js";
import {
  MAX_STRUCTURE_NODES,
  MAX_STRUCTURE_PAYLOAD_BYTES,
  MAX_STRUCTURE_PRIMARY_BACKBONE_EDGES,
  MAX_STRUCTURE_PRIMARY_BACKBONE_NODES,
  MAX_STRUCTURE_PRESENTATION_THESIS_CHARACTERS,
  STRUCTURE_ID_PATTERN,
} from "../../shared/constants.js";
import { RvwError } from "../../shared/errors.js";
import { isThemePreference, type ThemePreference } from "../../shared/preferences.js";

type DbRow = Record<string, SQLInputValue>;

export interface CommentPageItem {
  comment: Omit<ReviewComment, "posts">;
  rootPost: CommentPost;
  postCount: number;
}

export interface CommentPage {
  comments: CommentPageItem[];
  total: number;
}

export interface WalkthroughPage {
  walkthroughs: WalkthroughListItem[];
  total: number;
}

export interface PullRequestSummaryPage {
  items: PullRequestSummary[];
  total: number;
}

export interface PullRequestGitHubStatusUpdate {
  pullRequestId: string;
  state: GitHubPullRequestState;
  isDraft: boolean;
  approvalCount: number;
}

export interface CommentWatchTaskAuthority {
  databaseId: string;
  taskId: string;
  generation: number;
}

export type CommentWatchTaskFence = Pick<CommentWatchTaskAuthority, "taskId" | "generation">;

export interface CommentWatchWriteReservation extends CommentWatchTaskFence {
  databaseId: string;
  leaseId: string;
  writeKey: string;
}

function stringValue(row: DbRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`);
  return value;
}

function nullableString(row: DbRow, key: string): string | null {
  const value = row[key];
  if (value === null) return null;
  if (typeof value !== "string") throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`);
  return value;
}

function safeInteger(value: number | bigint, key: string): number {
  if (typeof value === "bigint") {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`);
    }
    return Number(value);
  }
  if (!Number.isSafeInteger(value)) {
    throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`);
  }
  return value;
}

function numberValue(row: DbRow, key: string): number {
  const value = row[key];
  if (typeof value !== "number" && typeof value !== "bigint") {
    throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`);
  }
  return safeInteger(value, key);
}

function nullableNumber(row: DbRow, key: string): number | null {
  const value = row[key];
  if (value === null) return null;
  if (typeof value !== "number" && typeof value !== "bigint") {
    throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`);
  }
  return safeInteger(value, key);
}

function storedInteger(text: string, key: string): number {
  if (!/^(?:0|-?[1-9]\d*)$/.test(text)) {
    throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`);
  }
  return safeInteger(Number(text), key);
}

function nullableBoolean(row: DbRow, key: string): boolean | null {
  const value = nullableNumber(row, key);
  if (value === null) return null;
  if (value === 0) return false;
  if (value === 1) return true;
  throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`);
}

function nullableGitHubPullRequestState(row: DbRow, key: string): GitHubPullRequestState | null {
  const value = nullableString(row, key);
  if (value === null || value === "OPEN" || value === "CLOSED" || value === "MERGED") return value;
  throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`);
}

function nullableCommentPostModifier(row: DbRow, key: string): CommentPostModifier | null {
  const value = nullableString(row, key);
  if (value === null || value === "human" || value === "agent") return value;
  throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`);
}

function stringRecordValue(row: DbRow, key: string): Record<string, string> {
  try {
    const value: unknown = JSON.parse(stringValue(row, key));
    if (
      typeof value !== "object" ||
      value === null ||
      Array.isArray(value) ||
      Object.values(value).some((entry) => typeof entry !== "string")
    ) {
      throw new Error("not a string record");
    }
    return value as Record<string, string>;
  } catch (error) {
    throw new RvwError("DATABASE_ERROR", `DB列 ${key} が不正です。`, { cause: error });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isSourceAnchor(value: unknown): value is SourceAnchor {
  return (
    isRecord(value) &&
    typeof value.path === "string" &&
    (value.startLine === null || typeof value.startLine === "number") &&
    (value.endLine === null || typeof value.endLine === "number")
  );
}

function isStructureNode(value: unknown): value is StructureNode {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.label === "string" &&
    isNullableString(value.description) &&
    isNullableString(value.kind) &&
    (value.notation === undefined ||
      STRUCTURE_NODE_NOTATIONS.some((notation) => notation === value.notation)) &&
    (value.anchor === null || isSourceAnchor(value.anchor))
  );
}

function isStructureEdge(value: unknown): value is StructureEdge {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.from === "string" &&
    typeof value.to === "string" &&
    typeof value.label === "string" &&
    typeof value.directed === "boolean" &&
    Array.isArray(value.anchors) &&
    value.anchors.every(isSourceAnchor)
  );
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actualKeys = Object.keys(value);
  return actualKeys.length === keys.length && actualKeys.every((key) => keys.includes(key));
}

function isCanonicalPresentationText(value: unknown, maximum: number): value is string {
  return (
    typeof value === "string" &&
    value === value.trim() &&
    value.length >= 1 &&
    value.length <= maximum
  );
}

function isStructurePresentation(
  value: unknown,
  nodes: StructureNode[],
  edges: StructureEdge[],
): value is StructurePresentation {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["thesis", "startNodeId", "primaryBackbone"]) ||
    !isCanonicalPresentationText(value.thesis, MAX_STRUCTURE_PRESENTATION_THESIS_CHARACTERS) ||
    typeof value.startNodeId !== "string"
  ) {
    return false;
  }

  const nodeIds = new Set(nodes.map((node) => node.id));
  if (!STRUCTURE_ID_PATTERN.test(value.startNodeId) || !nodeIds.has(value.startNodeId)) {
    return false;
  }
  if (value.primaryBackbone !== null) {
    if (
      !isRecord(value.primaryBackbone) ||
      !hasExactKeys(value.primaryBackbone, ["edgeIds"]) ||
      !Array.isArray(value.primaryBackbone.edgeIds) ||
      value.primaryBackbone.edgeIds.length < 1 ||
      value.primaryBackbone.edgeIds.length > MAX_STRUCTURE_PRIMARY_BACKBONE_EDGES
    ) {
      return false;
    }
    const edgeById = new Map(edges.map((edge) => [edge.id, edge]));
    const selectedEdgeIds = new Set<string>();
    const selectedEdges: StructureEdge[] = [];
    for (const edgeId of value.primaryBackbone.edgeIds) {
      if (
        typeof edgeId !== "string" ||
        !STRUCTURE_ID_PATTERN.test(edgeId) ||
        selectedEdgeIds.has(edgeId)
      ) {
        return false;
      }
      selectedEdgeIds.add(edgeId);
      const edge = edgeById.get(edgeId);
      if (edge === undefined) return false;
      selectedEdges.push(edge);
    }
    const primaryBackboneNodeIds = structureBackboneNodeIds(selectedEdges);
    if (
      primaryBackboneNodeIds.size < 2 ||
      primaryBackboneNodeIds.size > MAX_STRUCTURE_PRIMARY_BACKBONE_NODES ||
      !primaryBackboneNodeIds.has(value.startNodeId) ||
      !isStructureBackboneWeaklyConnected(selectedEdges, value.startNodeId)
    ) {
      return false;
    }
  }

  return true;
}

function structureGraphValue(
  row: DbRow,
): Pick<Structure, "originNodeId" | "nodes" | "edges" | "presentation"> {
  try {
    const serializedGraph = stringValue(row, "graph_json");
    if (Buffer.byteLength(serializedGraph, "utf8") > MAX_STRUCTURE_PAYLOAD_BYTES) {
      throw new Error("invalid Structure graph size");
    }
    const value: unknown = JSON.parse(serializedGraph);
    if (!isRecord(value)) throw new Error("invalid Structure graph");
    const originNodeId = typeof value.originNodeId === "string" ? value.originNodeId : null;
    const presentation = value.presentation === undefined ? null : value.presentation;
    if (
      originNodeId === null ||
      !Array.isArray(value.nodes) ||
      !value.nodes.every(isStructureNode) ||
      !Array.isArray(value.edges) ||
      !value.edges.every(isStructureEdge)
    ) {
      throw new Error("invalid Structure graph");
    }
    const nodes = value.nodes;
    const edges = value.edges;
    if (nodes.length < 1 || nodes.length > MAX_STRUCTURE_NODES) {
      throw new Error("invalid Structure Node count");
    }
    const nodeIds = new Set<string>();
    for (const node of nodes) {
      if (!STRUCTURE_ID_PATTERN.test(node.id) || nodeIds.has(node.id)) {
        throw new Error("invalid Structure Node identity");
      }
      nodeIds.add(node.id);
    }
    const originNode = nodes.find((node) => node.id === originNodeId);
    if (originNode === undefined || originNode.anchor === null) {
      throw new Error("invalid Structure origin");
    }
    const edgeIds = new Set<string>();
    for (const edge of edges) {
      if (!STRUCTURE_ID_PATTERN.test(edge.id) || edgeIds.has(edge.id)) {
        throw new Error("invalid Structure Edge identity");
      }
      edgeIds.add(edge.id);
      if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
        throw new Error("invalid Structure Edge endpoint");
      }
    }
    if (presentation !== null && !isStructurePresentation(presentation, nodes, edges)) {
      throw new Error("invalid Structure presentation");
    }
    const normalizedPresentation =
      presentation === null
        ? null
        : {
            ...presentation,
            primaryBackbone:
              presentation.primaryBackbone === null
                ? null
                : {
                    edgeIds: canonicalStructureBackboneEdgeIds(
                      presentation.primaryBackbone.edgeIds,
                    ),
                  },
          };
    return {
      originNodeId,
      nodes: nodes.map((node) => ({ ...node, notation: node.notation ?? "plain" })),
      edges,
      presentation: normalizedPresentation,
    };
  } catch (error) {
    throw new RvwError("DATABASE_ERROR", "Structure graph_jsonが不正です。", { cause: error });
  }
}

function mapPullRequest(row: DbRow): PullRequest {
  return {
    id: stringValue(row, "id"),
    host: "github.com",
    owner: stringValue(row, "owner"),
    repository: stringValue(row, "repository"),
    number: numberValue(row, "number"),
    url: stringValue(row, "github_url"),
    latestAuthorLogin: nullableString(row, "latest_author_login"),
    latestHeadRepositoryOwner: nullableString(row, "latest_head_repository_owner"),
    latestHeadRepositoryName: nullableString(row, "latest_head_repository_name"),
    localRepositoryPath: stringValue(row, "local_repository_path"),
    gitCommonDir: stringValue(row, "git_common_dir"),
    latestTitle: stringValue(row, "latest_title"),
    latestBody: stringValue(row, "latest_body"),
    latestBaseRefName: stringValue(row, "latest_base_ref_name"),
    latestHeadRefName: stringValue(row, "latest_head_ref_name"),
    latestBaseOid: stringValue(row, "latest_base_oid"),
    latestComparisonBaseOid: stringValue(row, "latest_comparison_base_oid"),
    latestHeadOid: stringValue(row, "latest_head_oid"),
    githubCreatedAt: nullableString(row, "github_created_at"),
    githubUpdatedAt: stringValue(row, "github_updated_at"),
    githubState: nullableGitHubPullRequestState(row, "github_state"),
    githubIsDraft: nullableBoolean(row, "github_is_draft"),
    githubApprovalCount: nullableNumber(row, "github_approval_count"),
    archivedAt: nullableString(row, "archived_at"),
    fetchedAt: stringValue(row, "fetched_at"),
    createdAt: stringValue(row, "created_at"),
    updatedAt: stringValue(row, "updated_at"),
  };
}

function mapCodeReference(row: DbRow): CodeReference {
  return {
    id: stringValue(row, "reference_id"),
    label: stringValue(row, "label"),
    path: stringValue(row, "file_path"),
    startLine: nullableNumber(row, "start_line"),
    endLine: nullableNumber(row, "end_line"),
    description: nullableString(row, "description"),
  };
}

function mapCommentPost(row: DbRow, references: CodeReference[] = []): CommentPost {
  return {
    allowChanges: numberValue(row, "allow_changes") === 1,
    id: stringValue(row, "id"),
    commentId: stringValue(row, "comment_id"),
    body: stringValue(row, "body"),
    relatedCommitOid: nullableString(row, "related_commit_oid"),
    references,
    authorLabel: nullableString(row, "author_label"),
    lastModifiedBy: nullableCommentPostModifier(row, "last_modified_by"),
    isRoot: numberValue(row, "is_root") === 1,
    createdAt: stringValue(row, "created_at"),
    updatedAt: stringValue(row, "updated_at"),
  };
}

function hashIdempotencyKey(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function findMigrationsDirectory(explicit: string | undefined): string {
  if (explicit) return explicit;
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(moduleDirectory, "../migrations"),
    path.resolve(moduleDirectory, "../../../migrations"),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new RvwError("DATABASE_ERROR", "migrations directoryが見つかりません。");
  return found;
}

export interface DatabaseOptions {
  filePath?: string;
  migrationsDirectory?: string;
}

export interface DatabasePathConfiguration {
  filePath: string;
  configured: boolean;
}

export function databasePathConfiguration(filePath?: string): DatabasePathConfiguration {
  const configuredFilePath = filePath ?? process.env.RVW_DATABASE_PATH;
  return {
    filePath: configuredFilePath ?? path.join(envPaths("rvw").data, "rvw.db"),
    configured: configuredFilePath !== undefined,
  };
}

function securityIssue(
  targetPath: string,
  expectedMode: number,
): { mode: string; expectedMode: string; owner: number; expectedOwner: number } | null {
  if (process.platform === "win32" || process.getuid === undefined) return null;
  const stat = statSync(targetPath);
  const mode = stat.mode & 0o777;
  const owner = stat.uid;
  const expectedOwner = process.getuid();
  if (mode === expectedMode && owner === expectedOwner) return null;
  return {
    mode: mode.toString(8).padStart(4, "0"),
    expectedMode: expectedMode.toString(8).padStart(4, "0"),
    owner,
    expectedOwner,
  };
}

export interface DatabasePathPermissionStatus {
  path: string;
  mode: string | null;
  expectedMode: string;
  owner: number | null;
  expectedOwner: number | null;
  safe: boolean | null;
}

export interface DatabasePermissionStatus {
  managedByRvw: boolean;
  directory: DatabasePathPermissionStatus | null;
  file: DatabasePathPermissionStatus | null;
  warning: string | null;
}

function pathPermissionStatus(
  targetPath: string,
  expectedMode: number,
): DatabasePathPermissionStatus {
  const expectedModeText = expectedMode.toString(8).padStart(4, "0");
  if (process.platform === "win32" || process.getuid === undefined) {
    return {
      path: targetPath,
      mode: null,
      expectedMode: expectedModeText,
      owner: null,
      expectedOwner: null,
      safe: null,
    };
  }
  const stat = statSync(targetPath);
  const mode = stat.mode & 0o777;
  const expectedOwner = process.getuid();
  return {
    path: targetPath,
    mode: mode.toString(8).padStart(4, "0"),
    expectedMode: expectedModeText,
    owner: stat.uid,
    expectedOwner,
    safe: mode === expectedMode && stat.uid === expectedOwner,
  };
}

export function assertSecureExistingPath(
  targetPath: string,
  expectedMode: number,
  label: string,
): void {
  const issue = securityIssue(targetPath, expectedMode);
  if (!issue) return;
  throw new RvwError("DATABASE_ERROR", `${label}の権限またはownerが安全ではありません。`, {
    details: { path: targetPath, ...issue },
    suggestions: [
      `${targetPath} のownerを現在のユーザー、権限を${issue.expectedMode}に修正してください。`,
      "明示的に管理する別のDBを使う場合はRVW_DATABASE_PATHを設定できます。",
    ],
  });
}

export function secureNewPath(
  targetPath: string,
  expectedMode: number,
  label: string,
  chmod: (path: string, mode: number) => void = chmodSync,
): void {
  try {
    chmod(targetPath, expectedMode);
  } catch (error) {
    // Some managed environments reject chmod even when the created path already has the safe mode.
    const issue = securityIssue(targetPath, expectedMode);
    if (!issue) return;
    throw new RvwError("DATABASE_ERROR", `${label}を安全な権限へ設定できませんでした。`, {
      cause: error,
      details: { path: targetPath, ...issue },
      suggestions: [
        `${targetPath} のownerを現在のユーザー、権限を${issue.expectedMode}に修正してください。`,
        "明示的に管理する別のDBを使う場合はRVW_DATABASE_PATHを設定できます。",
      ],
    });
  }
  assertSecureExistingPath(targetPath, expectedMode, label);
}

export interface NewCommentInput {
  allowChanges?: boolean;
  pullRequestId: string;
  createdHeadOid: string;
  target: CommentTarget;
  body: string;
  relatedCommitOid?: string | null;
  references?: CodeReference[];
  authorLabel?: string | null;
  lastModifiedBy?: CommentPostModifier;
}

export interface CommentUpdateInput {
  commentId: string;
  reply: string;
  resolve: boolean;
  authorLabel?: string | null;
  lastModifiedBy?: CommentPostModifier;
  references?: CodeReference[];
  idempotencyKey?: string;
  idempotencyRequestHash?: string;
}

export interface NewWalkthroughInput {
  assets?: WalkthroughAssetInput[];
  pullRequestId: string;
  sourceOid: string;
  title: string;
  body: string;
  authorLabel?: string | null;
  diagramBindings: Record<string, string>;
  references: WalkthroughReference[];
}

export interface NewStructureInput {
  pullRequestId: string;
  sourceOid: string;
  title: string;
  scope: string;
  originNodeId: string;
  nodes: StructureNode[];
  edges: StructureEdge[];
  presentation: StructurePresentation | null;
  idempotencyKey: string;
  idempotencyRequestHash: string;
  legacyNullPresentationIdempotencyRequestHash?: string;
}

export interface DomainRevisions {
  pullRequests: number;
  pullRequestContent: number;
  comments: number;
  walkthroughs: number;
  structures: number;
  githubArtifacts: number;
}

export interface RevisionSnapshot {
  changeSequence: number;
  revisions: DomainRevisions;
}

type DomainRevision = keyof DomainRevisions;

const domainRevisionMetaKeys: Record<DomainRevision, string> = {
  pullRequests: "revision_pull_requests",
  pullRequestContent: "revision_pull_request_content",
  comments: "revision_comments",
  walkthroughs: "revision_walkthroughs",
  structures: "revision_structures",
  githubArtifacts: "revision_github_artifacts",
};

const artifactColumns = "id, number, name, type, hash, commit_oid, creator, updated_at";

function mapGitHubArtifactSummary(row: DbRow): GitHubArtifactSummary {
  return {
    id: stringValue(row, "id"),
    number: numberValue(row, "number"),
    name: stringValue(row, "name"),
    type: stringValue(row, "type"),
    hash: stringValue(row, "hash"),
    commitOid: nullableString(row, "commit_oid"),
    creator: nullableString(row, "creator"),
    updatedAt: nullableString(row, "updated_at"),
  };
}

export class RvwDatabase {
  readonly filePath: string;
  readonly configuredPath: boolean;
  private readonly database: DatabaseSync;

  constructor(options: DatabaseOptions = {}) {
    const configuration = databasePathConfiguration(options.filePath);
    const configuredFilePath = configuration.configured ? configuration.filePath : undefined;
    const filePath = configuration.filePath;
    this.filePath = filePath;
    this.configuredPath = configuredFilePath !== undefined;
    if (filePath !== ":memory:") {
      const dataDirectory = path.dirname(filePath);
      const directoryExisted = existsSync(dataDirectory);
      mkdirSync(dataDirectory, {
        recursive: true,
        mode: 0o700,
      });
      if (!configuredFilePath) {
        if (directoryExisted) assertSecureExistingPath(dataDirectory, 0o700, "DB directory");
        else secureNewPath(dataDirectory, 0o700, "DB directory");
      } else if (!directoryExisted) {
        // Creation mode is not a later chmod; caller-managed existing paths remain untouched.
        assertSecureExistingPath(dataDirectory, 0o700, "configured DB directory");
      }
    }
    let fileExisted = filePath !== ":memory:" && existsSync(filePath);
    if (filePath !== ":memory:" && configuredFilePath && !fileExisted) {
      try {
        const descriptor = openSync(filePath, "wx", 0o600);
        closeSync(descriptor);
        assertSecureExistingPath(filePath, 0o600, "configured DB file");
        fileExisted = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        fileExisted = true;
      }
    }
    if (filePath !== ":memory:" && !configuredFilePath && fileExisted) {
      assertSecureExistingPath(filePath, 0o600, "DB file");
    }
    this.database = new DatabaseSync(filePath);
    if (filePath !== ":memory:" && !configuredFilePath && !fileExisted) {
      secureNewPath(filePath, 0o600, "DB file");
    }
    this.database.exec("PRAGMA busy_timeout = 5000;");
    this.database.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.migrate(findMigrationsDirectory(options.migrationsDirectory));
  }

  close(): void {
    this.database.close();
  }

  permissionStatus(): DatabasePermissionStatus {
    if (this.filePath === ":memory:") {
      return { managedByRvw: false, directory: null, file: null, warning: null };
    }
    const directory = pathPermissionStatus(path.dirname(this.filePath), 0o700);
    const file = pathPermissionStatus(this.filePath, 0o600);
    const unsafe = directory.safe === false || file.safe === false;
    return {
      managedByRvw: !this.configuredPath,
      directory,
      file,
      warning:
        this.configuredPath && unsafe
          ? "RVW_DATABASE_PATHは呼び出し側管理です。rvwはchmodしませんが、0700のdirectoryと0600のfileを推奨します。"
          : null,
    };
  }

  writeProbe(): { ok: true; error: null } | { ok: false; error: ReturnType<RvwError["toJSON"]> } {
    try {
      this.database.exec("BEGIN IMMEDIATE");
      this.database.exec("UPDATE app_meta SET value = value WHERE key = 'change_sequence'");
      this.database.exec("ROLLBACK");
      return { ok: true, error: null };
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve the write-probe error.
      }
      return {
        ok: false,
        error: new RvwError("DATABASE_ERROR", "databaseへの実書き込み試験に失敗しました。", {
          cause: error,
          details: {
            databasePath: this.filePath,
            database: {
              message: error instanceof Error ? error.message : "databaseの操作に失敗しました。",
            },
          },
        }).toJSON(),
      };
    }
  }

  private migrate(directory: string): void {
    const migrationTableExists = this.database
      .prepare(
        "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
      )
      .get() as DbRow | undefined;
    const applied = new Set<number>();
    if (migrationTableExists) {
      for (const row of this.database
        .prepare("SELECT version FROM schema_migrations")
        .all() as DbRow[]) {
        applied.add(numberValue(row, "version"));
      }
    }
    const migrations = readdirSync(directory)
      .filter((name) => /^\d+_.*\.sql$/.test(name))
      .sort();
    const seenVersions = new Set<number>();
    for (const filename of migrations) {
      const version = Number(filename.split("_")[0]);
      if (!Number.isSafeInteger(version) || version < 1) {
        throw new RvwError("DATABASE_ERROR", `DB migration ${filename} のversionが不正です。`);
      }
      if (seenVersions.has(version)) {
        throw new RvwError("DATABASE_ERROR", `DB migration version ${version} が重複しています。`);
      }
      seenVersions.add(version);
    }
    for (const filename of migrations) {
      const version = Number(filename.split("_")[0]);
      if (applied.has(version)) continue;
      const sql = readFileSync(path.join(directory, filename), "utf8");
      try {
        this.database.exec("BEGIN IMMEDIATE");
        // Another rvw process may have applied this migration while this connection waited.
        const migrationTableExistsAfterLock = this.database
          .prepare(
            "SELECT 1 AS found FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
          )
          .get() as DbRow | undefined;
        const alreadyApplied = migrationTableExistsAfterLock
          ? (this.database
              .prepare("SELECT 1 AS found FROM schema_migrations WHERE version = ?")
              .get(version) as DbRow | undefined)
          : undefined;
        if (!alreadyApplied) {
          this.database.exec(sql);
          this.database
            .prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)")
            .run(version, new Date().toISOString());
        }
        this.database.exec("COMMIT");
        applied.add(version);
      } catch (error) {
        try {
          this.database.exec("ROLLBACK");
        } catch {
          // Preserve the migration error.
        }
        throw new RvwError("DATABASE_ERROR", `DB migration ${filename} に失敗しました。`, {
          cause: error,
          status: 500,
          details: {
            database: {
              message: error instanceof Error ? error.message : "databaseの操作に失敗しました。",
            },
          },
        });
      }
    }
  }

  immediateTransaction<T>(callback: () => T): T {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = callback();
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve the callback error.
      }
      throw error;
    }
  }

  incrementChangeSequence(): number {
    this.database
      .prepare(
        "UPDATE app_meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'change_sequence'",
      )
      .run();
    return this.getChangeSequence();
  }

  incrementDomainRevisions(domains: readonly DomainRevision[]): number {
    const uniqueDomains = [...new Set(domains)];
    this.incrementChangeSequence();
    const increment = this.database.prepare(
      "UPDATE app_meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = ?",
    );
    for (const domain of uniqueDomains) increment.run(domainRevisionMetaKeys[domain]);
    return this.getChangeSequence();
  }

  getChangeSequence(): number {
    const row = this.database
      .prepare("SELECT value FROM app_meta WHERE key = 'change_sequence'")
      .get() as DbRow;
    return storedInteger(stringValue(row, "value"), "change_sequence");
  }

  getRevisionSnapshot(): RevisionSnapshot {
    const rows = this.database
      .prepare(
        `SELECT key, value
         FROM app_meta
         WHERE key IN (
           'change_sequence',
           'revision_pull_requests',
           'revision_pull_request_content',
           'revision_comments',
           'revision_walkthroughs',
           'revision_structures',
           'revision_github_artifacts'
         )`,
      )
      .all() as DbRow[];
    const values = new Map(rows.map((row) => [stringValue(row, "key"), stringValue(row, "value")]));
    const value = (key: string): number => {
      const raw = values.get(key);
      if (raw === undefined) throw new RvwError("DATABASE_ERROR", `revisionがありません: ${key}`);
      return storedInteger(raw, key);
    };
    return {
      changeSequence: value("change_sequence"),
      revisions: {
        pullRequests: value(domainRevisionMetaKeys.pullRequests),
        pullRequestContent: value(domainRevisionMetaKeys.pullRequestContent),
        comments: value(domainRevisionMetaKeys.comments),
        walkthroughs: value(domainRevisionMetaKeys.walkthroughs),
        structures: value(domainRevisionMetaKeys.structures),
        githubArtifacts: value(domainRevisionMetaKeys.githubArtifacts),
      },
    };
  }

  getDomainRevisions(): DomainRevisions {
    return this.getRevisionSnapshot().revisions;
  }

  getPullRequestRevisionSnapshot(id: string): {
    pullRequest: PullRequest | null;
    revisionSnapshot: RevisionSnapshot;
  } {
    this.database.exec("BEGIN");
    try {
      const result = {
        pullRequest: this.getPullRequest(id),
        revisionSnapshot: this.getRevisionSnapshot(),
      };
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.database.exec("ROLLBACK");
      } catch {
        // Preserve the read error.
      }
      throw error;
    }
  }

  getCommentWatchDatabaseId(): string {
    const row = this.database
      .prepare("SELECT value FROM app_meta WHERE key = 'comment_watch_database_id'")
      .get() as DbRow | undefined;
    if (!row) throw new RvwError("DATABASE_ERROR", "comment watchのdatabase IDがありません。");
    return stringValue(row, "value");
  }

  activateCommentWatchTask(taskId: string): CommentWatchTaskAuthority & {
    status: "activated" | "existing";
  } {
    return this.immediateTransaction(() => {
      const existing = this.database
        .prepare(
          `SELECT task_id, generation, superseded_at
          FROM comment_watch_tasks WHERE task_id = ?`,
        )
        .get(taskId) as DbRow | undefined;
      if (existing) {
        const generation = numberValue(existing, "generation");
        if (nullableString(existing, "superseded_at") !== null) {
          const active = this.database
            .prepare(
              `SELECT task_id, generation FROM comment_watch_tasks
              WHERE superseded_at IS NULL`,
            )
            .get() as DbRow | undefined;
          throw new RvwError(
            "WATCH_TASK_SUPERSEDED",
            "このcomment watch taskは既に別のtaskへ引き継がれています。",
            {
              details: {
                taskId,
                generation,
                activeTaskId: active ? stringValue(active, "task_id") : null,
                activeGeneration: active ? numberValue(active, "generation") : null,
              },
              suggestions: ["現在activeなwatch taskをresumeしてください。"],
            },
          );
        }
        return {
          databaseId: this.getCommentWatchDatabaseId(),
          taskId,
          generation,
          status: "existing",
        };
      }

      const latest = this.database
        .prepare("SELECT COALESCE(MAX(generation), 0) AS generation FROM comment_watch_tasks")
        .get() as DbRow;
      const generation = numberValue(latest, "generation") + 1;
      const now = new Date().toISOString();
      this.database
        .prepare(
          `UPDATE comment_watch_tasks SET superseded_at = ?
          WHERE superseded_at IS NULL`,
        )
        .run(now);
      this.database
        .prepare(
          `INSERT INTO comment_watch_tasks(task_id, generation, activated_at, superseded_at)
          VALUES (?, ?, ?, NULL)`,
        )
        .run(taskId, generation, now);
      return {
        databaseId: this.getCommentWatchDatabaseId(),
        taskId,
        generation,
        status: "activated",
      };
    });
  }

  assertCommentWatchTaskAuthority(taskId: string, generation: number): CommentWatchTaskAuthority {
    const active = this.database
      .prepare(
        `SELECT task_id, generation FROM comment_watch_tasks
        WHERE superseded_at IS NULL`,
      )
      .get() as DbRow | undefined;
    if (
      !active ||
      stringValue(active, "task_id") !== taskId ||
      numberValue(active, "generation") !== generation
    ) {
      throw new RvwError(
        "WATCH_TASK_SUPERSEDED",
        "このcomment watch taskはactive generationではありません。",
        {
          details: {
            taskId,
            generation,
            activeTaskId: active ? stringValue(active, "task_id") : null,
            activeGeneration: active ? numberValue(active, "generation") : null,
          },
          suggestions: ["現在activeなwatch taskをresumeしてください。"],
        },
      );
    }
    return { databaseId: this.getCommentWatchDatabaseId(), taskId, generation };
  }

  reserveCommentWatchWriter(
    taskId: string,
    generation: number,
    leaseId: string,
    writeKey: string,
  ): CommentWatchWriteReservation & { status: "reserved" | "existing" } {
    const canonical = canonicalCommentWatchWriteKey(writeKey);
    const canonicalWriteKey = canonical.writeKey;
    const repositoryKey = canonical.repositoryKey;
    return this.immediateTransaction(() => {
      const authority = this.assertCommentWatchTaskAuthority(taskId, generation);
      const existingLease = this.database
        .prepare(
          `SELECT lease_id, write_key, task_id, generation
          FROM comment_watch_write_reservations WHERE lease_id = ?`,
        )
        .get(leaseId) as DbRow | undefined;
      if (existingLease) {
        if (
          stringValue(existingLease, "write_key") !== canonicalWriteKey ||
          stringValue(existingLease, "task_id") !== taskId ||
          numberValue(existingLease, "generation") !== generation
        ) {
          throw new RvwError(
            "WATCH_WRITE_RESERVED",
            "このleaseは別のcomment watch writer reservationに使用されています。",
            { details: { taskId, generation, leaseId, writeKey: canonicalWriteKey } },
          );
        }
        return { ...authority, leaseId, writeKey: canonicalWriteKey, status: "existing" };
      }

      const existingWriter = this.database
        .prepare(
          `SELECT lease_id, task_id, generation
          FROM comment_watch_write_reservations WHERE write_key = ? OR write_key = ?
            OR (? = 1 AND substr(write_key, 1, length(?) + 1) = ? || '#')`,
        )
        .get(
          canonicalWriteKey,
          repositoryKey,
          canonical.hasBranch ? 0 : 1,
          repositoryKey,
          repositoryKey,
        ) as DbRow | undefined;
      if (existingWriter) {
        throw new RvwError(
          "WATCH_WRITE_RESERVED",
          `repository ${canonicalWriteKey} は別のwatch workerが使用中です。`,
          {
            details: {
              writeKey: canonicalWriteKey,
              ownerLeaseId: stringValue(existingWriter, "lease_id"),
              ownerTaskId: stringValue(existingWriter, "task_id"),
              ownerGeneration: numberValue(existingWriter, "generation"),
            },
          },
        );
      }

      this.database
        .prepare(
          `INSERT INTO comment_watch_write_reservations(
            lease_id, write_key, task_id, generation, acquired_at
          ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(leaseId, canonicalWriteKey, taskId, generation, new Date().toISOString());
      return { ...authority, leaseId, writeKey: canonicalWriteKey, status: "reserved" };
    });
  }

  releaseCommentWatchWriter(
    taskId: string,
    generation: number,
    leaseId: string,
  ): CommentWatchTaskFence & {
    databaseId: string;
    leaseId: string;
    writeKey: string | null;
    status: "released" | "absent";
  } {
    return this.immediateTransaction(() => {
      const existing = this.database
        .prepare(
          `SELECT lease_id, write_key, task_id, generation
          FROM comment_watch_write_reservations WHERE lease_id = ?`,
        )
        .get(leaseId) as DbRow | undefined;
      if (!existing) {
        return {
          databaseId: this.getCommentWatchDatabaseId(),
          taskId,
          generation,
          leaseId,
          writeKey: null,
          status: "absent",
        };
      }
      if (
        stringValue(existing, "task_id") !== taskId ||
        numberValue(existing, "generation") !== generation
      ) {
        throw new RvwError(
          "WATCH_WRITE_RESERVED",
          "別のcomment watch taskが所有するwriter reservationは解放できません。",
          { details: { taskId, generation, leaseId } },
        );
      }
      const writeKey = stringValue(existing, "write_key");
      this.database
        .prepare("DELETE FROM comment_watch_write_reservations WHERE lease_id = ?")
        .run(leaseId);
      return {
        databaseId: this.getCommentWatchDatabaseId(),
        taskId,
        generation,
        leaseId,
        writeKey,
        status: "released",
      };
    });
  }

  getLatestCommentPostEventSequence(): number {
    const row = this.database
      .prepare("SELECT COALESCE(MAX(sequence), 0) AS sequence FROM comment_post_events")
      .get() as DbRow;
    return numberValue(row, "sequence");
  }

  listCommentPostEvents(afterSequence: number, limit: number): CommentPostEvent[] {
    const rows = this.database
      .prepare(
        `SELECT e.*, CASE WHEN p.id IS NULL THEN 1 ELSE 0 END AS deleted
        FROM comment_post_events e
        LEFT JOIN comment_posts p ON p.id = e.post_id
        WHERE e.sequence > ?
        ORDER BY e.sequence ASC
        LIMIT ?`,
      )
      .all(afterSequence, limit) as DbRow[];
    return rows.map((row) => ({
      sequence: numberValue(row, "sequence"),
      createdAt: stringValue(row, "created_at"),
      postId: stringValue(row, "post_id"),
      commentRef: stringValue(row, "comment_ref"),
      pullRequestUrl: stringValue(row, "pull_request_url"),
      deleted: numberValue(row, "deleted") === 1,
      allowChanges: numberValue(row, "allow_changes") === 1,
      kind: stringValue(row, "kind") as CommentPostEvent["kind"],
    }));
  }

  getThemePreference(): ThemePreference {
    const row = this.database
      .prepare("SELECT value FROM app_meta WHERE key = 'theme_preference'")
      .get() as DbRow | undefined;
    if (!row) {
      throw new RvwError("DATABASE_ERROR", "テーマ設定がDBにありません。");
    }
    const value = stringValue(row, "value");
    if (!isThemePreference(value)) {
      throw new RvwError("DATABASE_ERROR", "DBのテーマ設定が不正です。");
    }
    return value;
  }

  setThemePreference(preference: ThemePreference): ThemePreference {
    const result = this.database
      .prepare("UPDATE app_meta SET value = ? WHERE key = 'theme_preference'")
      .run(preference);
    if (Number(result.changes) !== 1) {
      throw new RvwError("DATABASE_ERROR", "テーマ設定をDBへ保存できませんでした。");
    }
    return this.getThemePreference();
  }

  findPullRequestByIdentity(owner: string, repository: string, number: number): PullRequest | null {
    const row = this.database
      .prepare(
        "SELECT * FROM pull_requests WHERE host = 'github.com' AND lower(owner) = lower(?) AND lower(repository) = lower(?) AND number = ?",
      )
      .get(owner, repository, number) as DbRow | undefined;
    return row ? mapPullRequest(row) : null;
  }

  findPullRequestsByGitCommonDir(gitCommonDir: string): PullRequest[] {
    return (
      this.database
        .prepare("SELECT * FROM pull_requests WHERE git_common_dir = ? ORDER BY updated_at DESC")
        .all(gitCommonDir) as DbRow[]
    ).map(mapPullRequest);
  }

  getPullRequest(id: string): PullRequest | null {
    const row = this.database.prepare("SELECT * FROM pull_requests WHERE id = ?").get(id) as
      DbRow | undefined;
    return row ? mapPullRequest(row) : null;
  }

  listGitHubArtifacts(pullRequestId: string): GitHubArtifactSummary[] {
    return this.database
      .prepare(
        `SELECT ${artifactColumns} FROM github_artifacts WHERE pull_request_id = ? ORDER BY number DESC`,
      )
      .all(pullRequestId)
      .map(mapGitHubArtifactSummary);
  }

  findGitHubArtifact(pullRequestId: string, id: string): GitHubArtifactSummary | undefined {
    if (id.startsWith("file-")) {
      const file = this.getGitHubArtifact(pullRequestId, id);
      return file && artifactSummary(file);
    }
    const row = this.database
      .prepare(
        `SELECT ${artifactColumns} FROM github_artifacts WHERE pull_request_id = ? AND id = ?`,
      )
      .get(pullRequestId, id);
    return row && mapGitHubArtifactSummary(row);
  }

  getGitHubArtifact(pullRequestId: string, id: string): GitHubArtifactDetail | undefined {
    if (id.startsWith("file-")) {
      const pr = this.getPullRequest(pullRequestId);
      return pr ? pullRequestAttachments(pr.latestBody).find((file) => file.id === id) : undefined;
    }
    const row = this.database
      .prepare("SELECT * FROM github_artifacts WHERE pull_request_id = ? AND id = ?")
      .get(pullRequestId, id);
    return row && { ...mapGitHubArtifactSummary(row), body: stringValue(row, "body") };
  }

  replaceGitHubArtifacts(
    pullRequestId: string,
    previous: GitHubArtifactSummary[],
    artifacts: GitHubArtifactDetail[],
  ): void {
    const next = artifacts.map(artifactSummary).sort((a, b) => b.number! - a.number!);
    const fingerprint = (list: GitHubArtifactSummary[]) =>
      JSON.stringify(
        list.map(({ id, hash, name, creator, updatedAt }) => [id, hash, name, creator, updatedAt]),
      );
    this.immediateTransaction(() => {
      const current = fingerprint(this.listGitHubArtifacts(pullRequestId));
      if (current === fingerprint(next)) return;
      if (current !== fingerprint(previous)) {
        throw new RvwError(
          "STALE_CONTENT",
          "別の同期でArtifactsが更新されました。再取得してください。",
          { status: 409 },
        );
      }
      this.database
        .prepare("DELETE FROM github_artifacts WHERE pull_request_id = ?")
        .run(pullRequestId);
      const insert = this.database.prepare(
        `INSERT INTO github_artifacts(pull_request_id, ${artifactColumns}, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const item of artifacts) {
        insert.run(
          pullRequestId,
          item.id,
          item.number,
          item.name,
          item.type,
          item.hash,
          item.commitOid,
          item.creator,
          item.updatedAt,
          item.body,
        );
      }
      this.incrementDomainRevisions(["githubArtifacts"]);
    });
  }

  listPullRequests(): PullRequest[] {
    return (
      this.database.prepare("SELECT * FROM pull_requests ORDER BY updated_at DESC").all() as DbRow[]
    ).map(mapPullRequest);
  }

  listPullRequestsNeedingStatusRefresh(): PullRequest[] {
    return (
      this.database
        .prepare(
          "SELECT * FROM pull_requests WHERE github_state = 'OPEN' OR github_state IS NULL ORDER BY updated_at DESC",
        )
        .all() as DbRow[]
    ).map(mapPullRequest);
  }

  listPullRequestSummaries(
    offset: number,
    limit: number,
    hideClosedOrMerged = true,
    hideArchived = true,
  ): PullRequestSummaryPage {
    const hideClosedOrMergedValue = hideClosedOrMerged ? 1 : 0;
    const rows = this.database
      .prepare(
        `WITH page AS (
           SELECT
             id,
             owner,
             repository,
             number,
             latest_title,
             github_created_at,
             github_updated_at,
             github_state,
             github_is_draft,
             github_approval_count,
             archived_at
           FROM pull_requests
           WHERE (? = 0 OR github_state IS NULL OR github_state = 'OPEN') AND (? = 0 OR archived_at IS NULL)
           ORDER BY github_updated_at DESC, id DESC
           LIMIT ? OFFSET ?
         ), comment_counts AS (
           SELECT
             comments.pull_request_id,
             SUM(CASE WHEN resolved_at IS NULL THEN 1 ELSE 0 END) AS unresolved_count,
             SUM(CASE WHEN resolved_at IS NOT NULL THEN 1 ELSE 0 END) AS resolved_count
           FROM comments
           JOIN page ON page.id = comments.pull_request_id
           GROUP BY comments.pull_request_id
         ), walkthrough_counts AS (
           SELECT walkthroughs.pull_request_id, COUNT(*) AS walkthrough_count
           FROM walkthroughs
           JOIN page ON page.id = walkthroughs.pull_request_id
           GROUP BY walkthroughs.pull_request_id
         ), structure_counts AS (
           SELECT structures.pull_request_id, COUNT(*) AS structure_count
           FROM structures
           JOIN page ON page.id = structures.pull_request_id
           GROUP BY structures.pull_request_id
         )
         SELECT
           pr.id AS pull_request_id,
           pr.owner,
           pr.repository,
           pr.number,
           pr.latest_title,
           pr.github_created_at,
           pr.github_updated_at,
           pr.github_state,
           pr.github_is_draft,
           pr.github_approval_count,
           pr.archived_at,
           COALESCE(comment_counts.unresolved_count, 0) AS unresolved_comment_count,
           COALESCE(comment_counts.resolved_count, 0) AS resolved_comment_count,
           COALESCE(walkthrough_counts.walkthrough_count, 0) AS walkthrough_count,
           COALESCE(structure_counts.structure_count, 0) AS structure_count
         FROM page AS pr
         LEFT JOIN comment_counts ON comment_counts.pull_request_id = pr.id
         LEFT JOIN walkthrough_counts ON walkthrough_counts.pull_request_id = pr.id
         LEFT JOIN structure_counts ON structure_counts.pull_request_id = pr.id
         ORDER BY pr.github_updated_at DESC, pr.id DESC`,
      )
      .all(hideClosedOrMergedValue, hideArchived ? 1 : 0, limit, offset) as DbRow[];
    const totalRow = this.database
      .prepare(
        "SELECT COUNT(*) AS total FROM pull_requests WHERE (? = 0 OR github_state IS NULL OR github_state = 'OPEN') AND (? = 0 OR archived_at IS NULL)",
      )
      .get(hideClosedOrMergedValue, hideArchived ? 1 : 0) as DbRow | undefined;
    if (!totalRow) throw new RvwError("DATABASE_ERROR", "Pull Request件数を取得できません。");
    return {
      items: rows.map((row) => ({
        pullRequestId: stringValue(row, "pull_request_id"),
        owner: stringValue(row, "owner"),
        repository: stringValue(row, "repository"),
        number: numberValue(row, "number"),
        title: stringValue(row, "latest_title"),
        githubCreatedAt: nullableString(row, "github_created_at"),
        githubUpdatedAt: stringValue(row, "github_updated_at"),
        githubState: nullableGitHubPullRequestState(row, "github_state"),
        githubIsDraft: nullableBoolean(row, "github_is_draft"),
        githubApprovalCount: nullableNumber(row, "github_approval_count"),
        archivedAt: nullableString(row, "archived_at"),
        unresolvedCommentCount: numberValue(row, "unresolved_comment_count"),
        resolvedCommentCount: numberValue(row, "resolved_comment_count"),
        walkthroughCount: numberValue(row, "walkthrough_count"),
        structureCount: numberValue(row, "structure_count"),
      })),
      total: numberValue(totalRow, "total"),
    };
  }

  setPullRequestArchived(id: string, archived: boolean): PullRequest {
    return this.immediateTransaction(() => {
      const current = this.getPullRequest(id);
      if (!current)
        throw new RvwError("PR_NOT_FOUND", "Pull Requestが見つかりません。", { status: 404 });
      if ((current.archivedAt !== null) === archived) return current;
      const archivedAt = archived ? new Date().toISOString() : null;
      this.database
        .prepare("UPDATE pull_requests SET archived_at = ? WHERE id = ?")
        .run(archivedAt, id);
      this.incrementDomainRevisions(["pullRequests"]);
      return { ...current, archivedAt };
    });
  }

  updatePullRequestGitHubStatuses(updates: PullRequestGitHubStatusUpdate[]): void {
    if (updates.length === 0) return;
    this.immediateTransaction(() => {
      const statement = this.database.prepare(
        "UPDATE pull_requests SET github_state = ?, github_is_draft = ?, github_approval_count = ? WHERE id = ?",
      );
      let changed = false;
      for (const update of updates) {
        const current = this.getPullRequest(update.pullRequestId);
        if (!current) {
          throw new RvwError(
            "PR_NOT_FOUND",
            `Pull Requestが見つかりません: ${update.pullRequestId}`,
            { status: 404 },
          );
        }
        if (
          current.githubState === update.state &&
          current.githubIsDraft === update.isDraft &&
          current.githubApprovalCount === update.approvalCount
        ) {
          continue;
        }
        const result = statement.run(
          update.state,
          update.isDraft ? 1 : 0,
          update.approvalCount,
          update.pullRequestId,
        );
        if (Number(result.changes) !== 1) {
          throw new RvwError(
            "PR_NOT_FOUND",
            `Pull Requestが見つかりません: ${update.pullRequestId}`,
            { status: 404 },
          );
        }
        changed = true;
      }
      if (changed) this.incrementDomainRevisions(["pullRequests"]);
    });
  }

  updateRepositoryLocation(
    id: string,
    repository: { localRepositoryPath: string; gitCommonDir: string },
  ): PullRequest {
    const existing = this.getPullRequest(id);
    if (!existing) throw new RvwError("PR_NOT_FOUND", "Pull Requestが見つかりません。");
    if (
      existing.localRepositoryPath === repository.localRepositoryPath &&
      existing.gitCommonDir === repository.gitCommonDir
    ) {
      return existing;
    }
    this.immediateTransaction(() => {
      const result = this.database
        .prepare(
          "UPDATE pull_requests SET local_repository_path = ?, git_common_dir = ?, updated_at = ? WHERE id = ?",
        )
        .run(repository.localRepositoryPath, repository.gitCommonDir, new Date().toISOString(), id);
      if (Number(result.changes) === 0)
        throw new RvwError("PR_NOT_FOUND", "Pull Requestが見つかりません。");
      this.incrementDomainRevisions(["pullRequests"]);
    });
    const pullRequest = this.getPullRequest(id);
    if (!pullRequest) throw new RvwError("PR_NOT_FOUND", "Pull Requestが見つかりません。");
    return pullRequest;
  }

  private writePullRequest(
    github: GitHubPullRequest,
    repository: { localRepositoryPath: string; gitCommonDir: string },
    comparisonBaseOid: string,
  ): { id: string; semanticChanged: boolean; contentChanged: boolean } {
    const now = new Date().toISOString();
    const existing = this.findPullRequestByIdentity(github.owner, github.repository, github.number);
    const id = existing?.id ?? randomUUID();
    const contentChanged =
      !existing || existing.latestTitle !== github.title || existing.latestBody !== github.body;
    const semanticChanged =
      !existing ||
      existing.owner !== github.owner ||
      existing.repository !== github.repository ||
      existing.url !== github.url ||
      existing.latestAuthorLogin !== github.authorLogin ||
      existing.latestHeadRepositoryOwner !== github.headRepositoryOwner ||
      existing.latestHeadRepositoryName !== github.headRepositoryName ||
      existing.localRepositoryPath !== repository.localRepositoryPath ||
      existing.gitCommonDir !== repository.gitCommonDir ||
      contentChanged ||
      existing.latestBaseRefName !== github.baseRefName ||
      existing.latestHeadRefName !== github.headRefName ||
      existing.latestBaseOid !== github.baseOid ||
      existing.latestComparisonBaseOid !== comparisonBaseOid ||
      existing.latestHeadOid !== github.headOid ||
      existing.githubCreatedAt !== github.createdAt ||
      existing.githubUpdatedAt !== github.updatedAt ||
      existing.githubState !== github.state ||
      existing.githubIsDraft !== github.isDraft ||
      existing.githubApprovalCount !== github.approvalCount;
    this.database
      .prepare(
        `INSERT INTO pull_requests(
          id, host, owner, repository, number, github_url,
          local_repository_path, git_common_dir,
          latest_author_login, latest_head_repository_owner, latest_head_repository_name,
          latest_title, latest_body, latest_base_ref_name, latest_head_ref_name,
          latest_base_oid, latest_head_oid, github_created_at, github_updated_at,
          github_state, github_is_draft, github_approval_count, fetched_at,
          created_at, updated_at, latest_comparison_base_oid
        ) VALUES (?, 'github.com', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          owner = excluded.owner,
          repository = excluded.repository,
          github_url = excluded.github_url,
          local_repository_path = excluded.local_repository_path,
          git_common_dir = excluded.git_common_dir,
          latest_author_login = excluded.latest_author_login,
          latest_head_repository_owner = excluded.latest_head_repository_owner,
          latest_head_repository_name = excluded.latest_head_repository_name,
          latest_title = excluded.latest_title,
          latest_body = excluded.latest_body,
          latest_base_ref_name = excluded.latest_base_ref_name,
          latest_head_ref_name = excluded.latest_head_ref_name,
          latest_base_oid = excluded.latest_base_oid,
          latest_comparison_base_oid = excluded.latest_comparison_base_oid,
          latest_head_oid = excluded.latest_head_oid,
          github_created_at = excluded.github_created_at,
          github_updated_at = excluded.github_updated_at,
          github_state = excluded.github_state,
          github_is_draft = excluded.github_is_draft,
          github_approval_count = excluded.github_approval_count,
          fetched_at = excluded.fetched_at,
          updated_at = excluded.updated_at`,
      )
      .run(
        id,
        github.owner,
        github.repository,
        github.number,
        github.url,
        repository.localRepositoryPath,
        repository.gitCommonDir,
        github.authorLogin,
        github.headRepositoryOwner,
        github.headRepositoryName,
        github.title,
        github.body,
        github.baseRefName,
        github.headRefName,
        github.baseOid,
        github.headOid,
        github.createdAt,
        github.updatedAt,
        github.state,
        github.isDraft ? 1 : 0,
        github.approvalCount,
        now,
        existing?.createdAt ?? now,
        semanticChanged ? now : existing.updatedAt,
        comparisonBaseOid,
      );
    return { id, semanticChanged, contentChanged };
  }

  upsertPullRequest(
    github: GitHubPullRequest,
    repository: { localRepositoryPath: string; gitCommonDir: string },
    comparisonBaseOid: string,
  ): PullRequest {
    const id = this.immediateTransaction(() => {
      const write = this.writePullRequest(github, repository, comparisonBaseOid);
      const domains: DomainRevision[] = [];
      if (write.semanticChanged) domains.push("pullRequests");
      if (write.contentChanged) domains.push("pullRequestContent");
      if (domains.length > 0) this.incrementDomainRevisions(domains);
      return write.id;
    });
    const pullRequest = this.getPullRequest(id);
    if (!pullRequest)
      throw new RvwError("DATABASE_ERROR", "保存したPull Requestを読み出せません。");
    return pullRequest;
  }

  syncPullRequestAndComments(
    github: GitHubPullRequest,
    repository: { localRepositoryPath: string; gitCommonDir: string },
    comparisonBaseOid: string,
    updates: CommentUpdateInput[],
  ): PullRequest {
    const id = this.immediateTransaction(() => {
      const write = this.writePullRequest(github, repository, comparisonBaseOid);
      const commentsChanged = this.applyCommentUpdates(updates, github.headOid);
      const domains: DomainRevision[] = [];
      if (write.semanticChanged) domains.push("pullRequests");
      if (write.contentChanged) domains.push("pullRequestContent");
      if (commentsChanged) domains.push("comments");
      if (domains.length > 0) this.incrementDomainRevisions(domains);
      return write.id;
    });
    const pullRequest = this.getPullRequest(id);
    if (!pullRequest)
      throw new RvwError("DATABASE_ERROR", "同期したPull Requestを読み出せません。");
    return pullRequest;
  }

  resetPullRequest(
    github: GitHubPullRequest,
    repository: { localRepositoryPath: string; gitCommonDir: string },
    comparisonBaseOid: string,
    gitRefs: number,
  ): { pullRequest: PullRequest; deleted: ResetCounts } {
    const { id, deleted } = this.immediateTransaction(() => {
      const write = this.writePullRequest(github, repository, comparisonBaseOid);
      const deleted = this.getResetCounts(write.id, gitRefs);
      this.deletePullRequestHistory(write.id);
      this.incrementDomainRevisions([
        "pullRequests",
        "pullRequestContent",
        "comments",
        "walkthroughs",
        "structures",
        "githubArtifacts",
      ]);
      return { id: write.id, deleted };
    });
    const pullRequest = this.getPullRequest(id);
    if (!pullRequest)
      throw new RvwError("DATABASE_ERROR", "再構築したPull Requestを読み出せません。");
    return { pullRequest, deleted };
  }

  getResetCounts(pullRequestId: string, gitRefs: number): ResetCounts {
    const comments = this.database
      .prepare("SELECT count(*) AS count FROM comments WHERE pull_request_id = ?")
      .get(pullRequestId) as DbRow;
    const posts = this.database
      .prepare(
        "SELECT count(*) AS count FROM comment_posts WHERE comment_id IN (SELECT id FROM comments WHERE pull_request_id = ?)",
      )
      .get(pullRequestId) as DbRow;
    const commentReferences = this.database
      .prepare(
        `SELECT count(*) AS count
         FROM comment_post_references
         WHERE post_id IN (
           SELECT posts.id
           FROM comment_posts AS posts
           JOIN comments ON comments.id = posts.comment_id
           WHERE comments.pull_request_id = ?
         )`,
      )
      .get(pullRequestId) as DbRow;
    const targets = this.database
      .prepare(
        "SELECT count(*) AS count FROM comment_targets WHERE comment_id IN (SELECT id FROM comments WHERE pull_request_id = ?)",
      )
      .get(pullRequestId) as DbRow;
    const walkthroughs = this.database
      .prepare("SELECT count(*) AS count FROM walkthroughs WHERE pull_request_id = ?")
      .get(pullRequestId) as DbRow;
    const walkthroughReferences = this.database
      .prepare(
        "SELECT count(*) AS count FROM walkthrough_references WHERE walkthrough_id IN (SELECT id FROM walkthroughs WHERE pull_request_id = ?)",
      )
      .get(pullRequestId) as DbRow;
    const structures = this.database
      .prepare("SELECT count(*) AS count FROM structures WHERE pull_request_id = ?")
      .get(pullRequestId) as DbRow;
    const githubArtifacts = this.database
      .prepare("SELECT count(*) AS count FROM github_artifacts WHERE pull_request_id = ?")
      .get(pullRequestId) as DbRow;
    return {
      comments: numberValue(comments, "count"),
      posts: numberValue(posts, "count"),
      commentReferences: numberValue(commentReferences, "count"),
      targets: numberValue(targets, "count"),
      walkthroughs: numberValue(walkthroughs, "count"),
      walkthroughReferences: numberValue(walkthroughReferences, "count"),
      structures: numberValue(structures, "count"),
      githubArtifacts: numberValue(githubArtifacts, "count"),
      gitRefs,
    };
  }

  deletePullRequestHistory(pullRequestId: string): void {
    this.database
      .prepare("DELETE FROM github_artifacts WHERE pull_request_id = ?")
      .run(pullRequestId);
    this.database.prepare("DELETE FROM comments WHERE pull_request_id = ?").run(pullRequestId);
    this.database.prepare("DELETE FROM walkthroughs WHERE pull_request_id = ?").run(pullRequestId);
    this.database
      .prepare(
        `DELETE FROM structure_publish_idempotency
         WHERE structure_id IN (SELECT id FROM structures WHERE pull_request_id = ?)`,
      )
      .run(pullRequestId);
    this.database.prepare("DELETE FROM structures WHERE pull_request_id = ?").run(pullRequestId);
  }

  private mapStructure(row: DbRow): Structure {
    const id = stringValue(row, "id");
    return {
      id,
      ref: formatStructureUri(id),
      pullRequestId: stringValue(row, "pull_request_id"),
      sourceOid: stringValue(row, "source_oid"),
      title: stringValue(row, "title"),
      scope: stringValue(row, "scope"),
      ...structureGraphValue(row),
      createdAt: stringValue(row, "created_at"),
      updatedAt: stringValue(row, "updated_at"),
    };
  }

  getStructure(id: string): Structure | null {
    const row = this.database.prepare("SELECT * FROM structures WHERE id = ?").get(id) as
      DbRow | undefined;
    return row ? this.mapStructure(row) : null;
  }

  listStructures(pullRequestId: string): StructureSummary[] {
    return (
      this.database
        .prepare(
          `SELECT id, pull_request_id, source_oid, title, scope, created_at, updated_at
           FROM structures
           WHERE pull_request_id = ?
           ORDER BY created_at DESC, id DESC`,
        )
        .all(pullRequestId) as DbRow[]
    ).map((row) => ({
      id: stringValue(row, "id"),
      ref: formatStructureUri(stringValue(row, "id")),
      pullRequestId: stringValue(row, "pull_request_id"),
      sourceOid: stringValue(row, "source_oid"),
      title: stringValue(row, "title"),
      scope: stringValue(row, "scope"),
      createdAt: stringValue(row, "created_at"),
      updatedAt: stringValue(row, "updated_at"),
    }));
  }

  createStructure(input: NewStructureInput): Structure {
    let structureId: string | undefined;
    const graphJson = JSON.stringify({
      originNodeId: input.originNodeId,
      nodes: input.nodes,
      edges: input.edges,
      presentation: input.presentation,
    });
    this.immediateTransaction(() => {
      const keyHash = hashIdempotencyKey(input.idempotencyKey);
      const existingRow = this.database
        .prepare("SELECT * FROM structure_publish_idempotency WHERE key_hash = ?")
        .get(keyHash) as DbRow | undefined;
      if (existingRow) {
        const existingRequestHash = stringValue(existingRow, "request_hash");
        if (
          existingRequestHash !== input.idempotencyRequestHash &&
          (input.presentation !== null ||
            existingRequestHash !== input.legacyNullPresentationIdempotencyRequestHash)
        ) {
          throw new RvwError(
            "IDEMPOTENCY_CONFLICT",
            "同じidempotencyKeyが別のStructure publishに使用されています。",
          );
        }
        const existingId = stringValue(existingRow, "structure_id");
        if (!this.getStructure(existingId)) {
          throw new RvwError(
            "IDEMPOTENCY_RESULT_DELETED",
            "このidempotencyKeyで作成したStructureは既に削除されています。",
            { details: { structureId: existingId } },
          );
        }
        structureId = existingId;
        return;
      }
      const id = randomUUID();
      const now = new Date().toISOString();
      this.database
        .prepare(
          `INSERT INTO structures(
             id, pull_request_id, source_oid, title, scope, graph_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.pullRequestId,
          input.sourceOid,
          input.title,
          input.scope,
          graphJson,
          now,
          now,
        );
      if (!this.getStructure(id)) {
        throw new RvwError("DATABASE_ERROR", "保存したStructureを読み出せません。");
      }
      this.database
        .prepare(
          `INSERT INTO structure_publish_idempotency(
             key_hash, request_hash, structure_id, created_at
           ) VALUES (?, ?, ?, ?)`,
        )
        .run(keyHash, input.idempotencyRequestHash, id, now);
      this.incrementDomainRevisions(["structures"]);
      structureId = id;
    });
    if (!structureId) {
      throw new RvwError("DATABASE_ERROR", "保存したStructure IDを確定できません。");
    }
    const structure = this.getStructure(structureId);
    if (!structure) throw new RvwError("DATABASE_ERROR", "保存したStructureを読み出せません。");
    return structure;
  }

  updateStructure(
    id: string,
    expectedUpdatedAt: string,
    input: Omit<
      NewStructureInput,
      | "pullRequestId"
      | "idempotencyKey"
      | "idempotencyRequestHash"
      | "legacyNullPresentationIdempotencyRequestHash"
    >,
  ): Structure {
    const currentUpdatedAt = Date.parse(expectedUpdatedAt);
    const observedNow = Date.now();
    const now = new Date(
      Number.isNaN(currentUpdatedAt) ? observedNow : Math.max(observedNow, currentUpdatedAt + 1),
    ).toISOString();
    const graphJson = JSON.stringify({
      originNodeId: input.originNodeId,
      nodes: input.nodes,
      edges: input.edges,
      presentation: input.presentation,
    });
    this.immediateTransaction(() => {
      const current = this.getStructure(id);
      if (!current) {
        throw new RvwError("NOT_FOUND", "Structureが見つかりません。", { status: 404 });
      }
      if (current.updatedAt !== expectedUpdatedAt) {
        throw new RvwError(
          "STRUCTURE_CONFLICT",
          "Structureが取得後に更新されています。現在値を読み直してください。",
          {
            status: 409,
            details: { expectedUpdatedAt, currentUpdatedAt: current.updatedAt },
          },
        );
      }
      const retiredNodeIds = new Set(
        (
          this.database
            .prepare("SELECT node_id FROM structure_retired_node_ids WHERE structure_id = ?")
            .all(id) as DbRow[]
        ).map((row) => stringValue(row, "node_id")),
      );
      const retiredEdgeIds = new Set(
        (
          this.database
            .prepare("SELECT edge_id FROM structure_retired_edge_ids WHERE structure_id = ?")
            .all(id) as DbRow[]
        ).map((row) => stringValue(row, "edge_id")),
      );
      const reusedNode = input.nodes.find((node) => retiredNodeIds.has(node.id));
      if (reusedNode) {
        throw new RvwError(
          "INVALID_INPUT",
          `削除済みのStructure Node IDは再利用できません: ${reusedNode.id}`,
        );
      }
      const reusedEdge = input.edges.find((edge) => retiredEdgeIds.has(edge.id));
      if (reusedEdge) {
        throw new RvwError(
          "INVALID_INPUT",
          `削除済みのStructure Edge IDは再利用できません: ${reusedEdge.id}`,
        );
      }
      const nextNodeIds = new Set(input.nodes.map((node) => node.id));
      const nextEdgeIds = new Set(input.edges.map((edge) => edge.id));
      const retiredAtThisUpdate = current.nodes
        .map((node) => node.id)
        .filter((nodeId) => !nextNodeIds.has(nodeId));
      const retiredEdgesAtThisUpdate = current.edges
        .map((edge) => edge.id)
        .filter((edgeId) => !nextEdgeIds.has(edgeId));
      const result = this.database
        .prepare(
          `UPDATE structures
           SET source_oid = ?, title = ?, scope = ?, graph_json = ?, updated_at = ?
           WHERE id = ? AND updated_at = ?`,
        )
        .run(input.sourceOid, input.title, input.scope, graphJson, now, id, expectedUpdatedAt);
      if (Number(result.changes) === 0) {
        throw new RvwError(
          "STRUCTURE_CONFLICT",
          "Structureが取得後に更新されています。現在値を読み直してください。",
          {
            status: 409,
            details: { expectedUpdatedAt, currentUpdatedAt: current.updatedAt },
          },
        );
      }
      if (!this.getStructure(id)) {
        throw new RvwError("DATABASE_ERROR", "更新したStructureを読み出せません。");
      }
      const retireNode = this.database.prepare(
        "INSERT OR IGNORE INTO structure_retired_node_ids(structure_id, node_id, retired_at) VALUES (?, ?, ?)",
      );
      for (const nodeId of retiredAtThisUpdate) retireNode.run(id, nodeId, now);
      const retireEdge = this.database.prepare(
        "INSERT OR IGNORE INTO structure_retired_edge_ids(structure_id, edge_id, retired_at) VALUES (?, ?, ?)",
      );
      for (const edgeId of retiredEdgesAtThisUpdate) retireEdge.run(id, edgeId, now);
      this.incrementDomainRevisions(["structures"]);
    });
    const structure = this.getStructure(id);
    if (!structure) throw new RvwError("DATABASE_ERROR", "更新したStructureを読み出せません。");
    return structure;
  }

  getStructureDeleteCounts(id: string): StructureDeleteCounts {
    const structure = this.getStructure(id);
    if (!structure) throw new RvwError("NOT_FOUND", "Structureが見つかりません。", { status: 404 });
    return {
      nodes: structure.nodes.length,
      edges: structure.edges.length,
      anchors:
        structure.nodes.filter((node) => node.anchor !== null).length +
        structure.edges.reduce((count, edge) => count + edge.anchors.length, 0),
    };
  }

  deleteStructure(id: string, expectedUpdatedAt: string): DeletedStructure {
    return this.immediateTransaction(() => {
      const structure = this.getStructure(id);
      if (!structure) {
        throw new RvwError("NOT_FOUND", "Structureが見つかりません。", { status: 404 });
      }
      if (structure.updatedAt !== expectedUpdatedAt) {
        throw new RvwError(
          "STRUCTURE_CONFLICT",
          "Structureがpreview後に更新されています。現在値を読み直してください。",
          {
            status: 409,
            details: { expectedUpdatedAt, currentUpdatedAt: structure.updatedAt },
          },
        );
      }
      const counts = this.getStructureDeleteCounts(id);
      const result = this.database
        .prepare("DELETE FROM structures WHERE id = ? AND updated_at = ?")
        .run(id, expectedUpdatedAt);
      if (Number(result.changes) === 0) {
        throw new RvwError(
          "STRUCTURE_CONFLICT",
          "Structureがpreview後に更新されています。現在値を読み直してください。",
          { status: 409, details: { expectedUpdatedAt } },
        );
      }
      this.incrementDomainRevisions(["structures"]);
      return {
        id: structure.id,
        ref: structure.ref,
        pullRequestId: structure.pullRequestId,
        counts,
      };
    });
  }

  private codeReferenceStorage(kind: "comment-post" | "walkthrough"): {
    table: "comment_post_references" | "walkthrough_references";
    ownerColumn: "post_id" | "walkthrough_id";
  } {
    return kind === "comment-post"
      ? { table: "comment_post_references", ownerColumn: "post_id" }
      : { table: "walkthrough_references", ownerColumn: "walkthrough_id" };
  }

  private listCodeReferences(
    kind: "comment-post" | "walkthrough",
    ownerId: string,
  ): CodeReference[] {
    const { table, ownerColumn } = this.codeReferenceStorage(kind);
    return (
      this.database
        .prepare(`SELECT * FROM ${table} WHERE ${ownerColumn} = ? ORDER BY sort_order ASC`)
        .all(ownerId) as DbRow[]
    ).map(mapCodeReference);
  }

  private insertCodeReferences(
    kind: "comment-post" | "walkthrough",
    ownerId: string,
    references: CodeReference[],
  ): void {
    if (references.length === 0) return;
    const { table, ownerColumn } = this.codeReferenceStorage(kind);
    const insertReference = this.database.prepare(
      `INSERT INTO ${table}(
        ${ownerColumn}, reference_id, label, file_path, start_line, end_line,
        description, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    references.forEach((reference, index) => {
      insertReference.run(
        ownerId,
        reference.id,
        reference.label,
        reference.path,
        reference.startLine,
        reference.endLine,
        reference.description,
        index,
      );
    });
  }

  getWalkthroughAsset(
    id: string,
    path: string,
  ): { mediaType: string; sha256: string; content: Uint8Array } | null {
    const row = this.database
      .prepare(
        "SELECT media_type, sha256, content FROM walkthrough_assets WHERE walkthrough_id = ? AND path = ?",
      )
      .get(id, path) as DbRow | undefined;
    return row
      ? {
          mediaType: stringValue(row, "media_type"),
          sha256: stringValue(row, "sha256"),
          content: row.content as Uint8Array,
        }
      : null;
  }

  listWalkthroughAssets(id: string): WalkthroughAssetMetadata[] {
    // Also permits reading legacy schemas during migration verification.
    if (
      !this.database
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'walkthrough_assets'")
        .get()
    )
      return [];
    return (
      this.database
        .prepare(
          "SELECT path, media_type, byte_length, sha256 FROM walkthrough_assets WHERE walkthrough_id = ? ORDER BY path",
        )
        .all(id) as DbRow[]
    ).map((row) => ({
      path: stringValue(row, "path"),
      mediaType: stringValue(row, "media_type"),
      byteLength: numberValue(row, "byte_length"),
      sha256: stringValue(row, "sha256"),
    }));
  }

  private replaceWalkthroughAssets(id: string, inputs: WalkthroughAssetInput[] | undefined): void {
    if (inputs === undefined) return;
    const assets = validateWalkthroughAssets(inputs);
    this.database.prepare("DELETE FROM walkthrough_assets WHERE walkthrough_id = ?").run(id);
    const insert = this.database.prepare(
      "INSERT INTO walkthrough_assets(walkthrough_id, path, media_type, byte_length, sha256, content) VALUES (?, ?, ?, ?, ?, ?)",
    );
    for (const asset of assets)
      insert.run(id, asset.path, asset.mediaType, asset.byteLength, asset.sha256, asset.bytes);
  }

  private mapWalkthrough(row: DbRow): Walkthrough {
    const id = stringValue(row, "id");
    return {
      id,
      ref: formatWalkthroughUri(id),
      assets: this.listWalkthroughAssets(id),
      pullRequestId: stringValue(row, "pull_request_id"),
      sourceOid: stringValue(row, "source_oid"),
      title: stringValue(row, "title"),
      body: stringValue(row, "body"),
      authorLabel: nullableString(row, "author_label"),
      diagramBindings: stringRecordValue(row, "diagram_bindings_json"),
      references: this.listCodeReferences("walkthrough", id),
      createdAt: stringValue(row, "created_at"),
      updatedAt: stringValue(row, "updated_at"),
    };
  }

  getWalkthrough(id: string): Walkthrough | null {
    const row = this.database.prepare("SELECT * FROM walkthroughs WHERE id = ?").get(id) as
      DbRow | undefined;
    return row ? this.mapWalkthrough(row) : null;
  }

  listWalkthroughs(pullRequestId: string): WalkthroughSummary[] {
    return (
      this.database
        .prepare(
          `SELECT walkthroughs.*, COUNT(walkthrough_references.reference_id) AS reference_count
           FROM walkthroughs
           LEFT JOIN walkthrough_references
             ON walkthrough_references.walkthrough_id = walkthroughs.id
           WHERE walkthroughs.pull_request_id = ?
           GROUP BY walkthroughs.id
           ORDER BY walkthroughs.created_at DESC, walkthroughs.id DESC`,
        )
        .all(pullRequestId) as DbRow[]
    ).map((row) => ({
      id: stringValue(row, "id"),
      pullRequestId: stringValue(row, "pull_request_id"),
      sourceOid: stringValue(row, "source_oid"),
      title: stringValue(row, "title"),
      authorLabel: nullableString(row, "author_label"),
      referenceCount: numberValue(row, "reference_count"),
      createdAt: stringValue(row, "created_at"),
    }));
  }

  listWalkthroughPage(pullRequestId: string, limit: number, offset: number): WalkthroughPage {
    const totalRow = this.database
      .prepare("SELECT COUNT(*) AS total FROM walkthroughs WHERE pull_request_id = ?")
      .get(pullRequestId) as DbRow;
    const walkthroughs = (
      this.database
        .prepare(
          `SELECT id, source_oid, title, author_label, created_at
           FROM walkthroughs
           WHERE pull_request_id = ?
           ORDER BY created_at DESC, id DESC
           LIMIT ? OFFSET ?`,
        )
        .all(pullRequestId, limit, offset) as DbRow[]
    ).map((row) => {
      const id = stringValue(row, "id");
      return {
        id,
        ref: formatWalkthroughUri(id),
        sourceOid: stringValue(row, "source_oid"),
        title: stringValue(row, "title"),
        authorLabel: nullableString(row, "author_label"),
        createdAt: stringValue(row, "created_at"),
      };
    });
    return { walkthroughs, total: numberValue(totalRow, "total") };
  }

  createWalkthrough(input: NewWalkthroughInput): Walkthrough {
    const id = randomUUID();
    const now = new Date().toISOString();
    this.immediateTransaction(() => {
      this.database
        .prepare(
          `INSERT INTO walkthroughs(
            id, pull_request_id, source_oid, title, body, author_label,
            diagram_bindings_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.pullRequestId,
          input.sourceOid,
          input.title,
          input.body,
          input.authorLabel ?? null,
          JSON.stringify(input.diagramBindings),
          now,
          now,
        );
      this.insertCodeReferences("walkthrough", id, input.references);
      this.replaceWalkthroughAssets(id, input.assets);
      this.incrementDomainRevisions(["walkthroughs"]);
    });
    const walkthrough = this.getWalkthrough(id);
    if (!walkthrough) {
      throw new RvwError("DATABASE_ERROR", "保存したwalkthroughを読み出せません。");
    }
    return walkthrough;
  }

  updateWalkthrough(id: string, input: Omit<NewWalkthroughInput, "pullRequestId">): Walkthrough {
    const now = new Date().toISOString();
    this.immediateTransaction(() => {
      const result = this.database
        .prepare(
          `UPDATE walkthroughs
           SET source_oid = ?, title = ?, body = ?, author_label = ?, diagram_bindings_json = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.sourceOid,
          input.title,
          input.body,
          input.authorLabel ?? null,
          JSON.stringify(input.diagramBindings),
          now,
          id,
        );
      if (Number(result.changes) === 0) {
        throw new RvwError("NOT_FOUND", "Walkthroughが見つかりません。", { status: 404 });
      }
      this.database.prepare("DELETE FROM walkthrough_references WHERE walkthrough_id = ?").run(id);
      this.insertCodeReferences("walkthrough", id, input.references);
      this.replaceWalkthroughAssets(id, input.assets);
      this.incrementDomainRevisions(["walkthroughs"]);
    });
    const walkthrough = this.getWalkthrough(id);
    if (!walkthrough) {
      throw new RvwError("DATABASE_ERROR", "更新したwalkthroughを読み出せません。");
    }
    return walkthrough;
  }

  getWalkthroughDeleteCounts(id: string): WalkthroughDeleteCounts {
    const comments = this.database
      .prepare("SELECT count(*) AS count FROM comment_targets WHERE walkthrough_id = ?")
      .get(id) as DbRow;
    const posts = this.database
      .prepare(
        `SELECT count(*) AS count
         FROM comment_posts
         WHERE comment_id IN (
           SELECT comment_id FROM comment_targets WHERE walkthrough_id = ?
         )`,
      )
      .get(id) as DbRow;
    const references = this.database
      .prepare("SELECT count(*) AS count FROM walkthrough_references WHERE walkthrough_id = ?")
      .get(id) as DbRow;
    return {
      comments: numberValue(comments, "count"),
      posts: numberValue(posts, "count"),
      references: numberValue(references, "count"),
    };
  }

  deleteWalkthrough(id: string): DeletedWalkthrough {
    return this.immediateTransaction(() => {
      const walkthrough = this.getWalkthrough(id);
      if (!walkthrough) {
        throw new RvwError("NOT_FOUND", "Walkthroughが見つかりません。", { status: 404 });
      }
      const counts = this.getWalkthroughDeleteCounts(id);
      this.database
        .prepare(
          `DELETE FROM comments
           WHERE id IN (SELECT comment_id FROM comment_targets WHERE walkthrough_id = ?)`,
        )
        .run(id);
      this.database.prepare("DELETE FROM walkthroughs WHERE id = ?").run(id);
      this.incrementDomainRevisions(
        counts.comments === 0 ? ["walkthroughs"] : ["walkthroughs", "comments"],
      );
      return {
        id: walkthrough.id,
        ref: walkthrough.ref,
        pullRequestId: walkthrough.pullRequestId,
        counts,
      };
    });
  }

  createComment(input: NewCommentInput): ReviewComment {
    const now = new Date().toISOString();
    const id = randomUUID();
    const postId = randomUUID();
    const pullRequest = this.getPullRequest(input.pullRequestId);
    if (!pullRequest) throw new RvwError("PR_NOT_FOUND", "Pull Requestが見つかりません。");
    this.immediateTransaction(() => {
      if (input.target.kind === "github-artifact") {
        const artifact = this.findGitHubArtifact(input.pullRequestId, input.target.artifactId);
        if (artifact?.hash !== input.target.sourceDocumentHash) {
          throw new RvwError("STALE_CONTENT", "GitHub Artifactが更新または削除されています。", {
            status: 409,
            suggestions: ["最新のGitHub Artifactを確認してください。"],
          });
        }
      }
      this.database
        .prepare(
          "INSERT INTO comments(id, pull_request_id, created_head_oid, resolved_at, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)",
        )
        .run(id, input.pullRequestId, input.createdHeadOid, now, now);
      this.insertCommentTarget(id, input.target);
      this.database
        .prepare(
          "INSERT INTO comment_posts(id, comment_id, body, related_commit_oid, author_label, last_modified_by, allow_changes, is_root, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
        )
        .run(
          postId,
          id,
          input.body,
          input.relatedCommitOid ?? null,
          input.authorLabel ?? null,
          input.lastModifiedBy ?? null,
          input.allowChanges ? 1 : 0,
          now,
          now,
        );
      this.insertCodeReferences("comment-post", postId, input.references ?? []);
      this.database
        .prepare(
          `INSERT INTO comment_post_events(
            post_id, comment_ref, pull_request_url, created_at, allow_changes
          ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(postId, formatCommentUri(id), pullRequest.url, now, input.allowChanges ? 1 : 0);
      this.incrementDomainRevisions(["comments"]);
    });
    const comment = this.getComment(id);
    if (!comment) throw new RvwError("DATABASE_ERROR", "保存したコメントを読み出せません。");
    return comment;
  }

  private insertCommentTarget(commentId: string, target: CommentTarget): void {
    if (target.kind === "pull-request") {
      this.database
        .prepare("INSERT INTO comment_targets(comment_id, target_kind) VALUES (?, ?)")
        .run(commentId, "pull_request");
      return;
    }
    if (target.kind === "github-artifact") {
      this.database
        .prepare(
          `INSERT INTO comment_targets(
            comment_id, target_kind, artifact_id, artifact_name, source_document_hash
          ) VALUES (?, 'github_artifact', ?, ?, ?)`,
        )
        .run(commentId, target.artifactId, target.artifactName, target.sourceDocumentHash);
      return;
    }
    if (target.kind === "walkthrough") {
      this.database
        .prepare(
          `INSERT INTO comment_targets(
            comment_id, target_kind, walkthrough_id, source_document_hash, quoted_text,
            start_line, end_line${target.htmlAnchor ? ", html_anchor" : ""}
          ) VALUES (?, 'walkthrough', ?, ?, ?, ?, ?${target.htmlAnchor ? ", ?" : ""})`,
        )
        .run(
          commentId,
          target.walkthroughId,
          target.sourceDocumentHash,
          target.quotedText,
          target.startLine,
          target.endLine,
          ...(target.htmlAnchor ? [JSON.stringify(target.htmlAnchor)] : []),
        );
      return;
    }
    if (target.documentKind === "pull-request-markdown") {
      this.database
        .prepare(
          `INSERT INTO comment_targets(
            comment_id, target_kind, document_kind, source_document_hash, quoted_text,
            start_line, end_line
          ) VALUES (?, 'document', 'pull_request_markdown', ?, ?, ?, ?)`,
        )
        .run(
          commentId,
          target.sourceDocumentHash,
          target.quotedText,
          target.startLine,
          target.endLine,
        );
      return;
    }
    this.database
      .prepare(
        `INSERT INTO comment_targets(
          comment_id, target_kind, document_kind, source_oid, file_path, start_line, end_line
        ) VALUES (?, 'document', 'repository_file', ?, ?, ?, ?)`,
      )
      .run(commentId, target.sourceOid, target.path, target.startLine, target.endLine);
  }

  private mapCommentWithoutPosts(row: DbRow): Omit<ReviewComment, "posts"> {
    const id = stringValue(row, "id");
    const targetKind = storedCommentTargetKind(stringValue(row, "target_kind"));
    let target: CommentTarget;
    switch (targetKind) {
      case "pull_request":
        target = { kind: "pull-request" };
        break;
      case "github_artifact":
        target = {
          kind: "github-artifact",
          artifactId: stringValue(row, "artifact_id"),
          artifactName: stringValue(row, "artifact_name"),
          sourceDocumentHash: stringValue(row, "source_document_hash"),
        };
        break;
      case "walkthrough":
        target = {
          kind: "walkthrough",
          walkthroughId: stringValue(row, "walkthrough_id"),
          walkthroughTitle: stringValue(row, "walkthrough_title"),
          ...(row.html_anchor !== undefined && nullableString(row, "html_anchor")
            ? {
                htmlAnchor: htmlCommentAnchorSchema.parse(
                  JSON.parse(stringValue(row, "html_anchor")),
                ),
              }
            : {}),
          sourceDocumentHash: nullableString(row, "source_document_hash"),
          quotedText: nullableString(row, "quoted_text"),
          startLine: nullableNumber(row, "start_line"),
          endLine: nullableNumber(row, "end_line"),
        };
        break;
      case "document": {
        const documentKind = storedDocumentKind(stringValue(row, "document_kind"));
        switch (documentKind) {
          case "pull_request_markdown":
            target = {
              kind: "document",
              documentKind: "pull-request-markdown",
              sourceDocumentHash: stringValue(row, "source_document_hash"),
              quotedText: nullableString(row, "quoted_text"),
              startLine: row.start_line === null ? null : numberValue(row, "start_line"),
              endLine: row.end_line === null ? null : numberValue(row, "end_line"),
            };
            break;
          case "repository_file":
            target = {
              kind: "document",
              documentKind: "repository-file",
              sourceOid: stringValue(row, "source_oid"),
              path: stringValue(row, "file_path"),
              startLine: row.start_line === null ? null : numberValue(row, "start_line"),
              endLine: row.end_line === null ? null : numberValue(row, "end_line"),
            };
            break;
          default: {
            const unexpected: never = documentKind;
            throw new RvwError("DATABASE_ERROR", "DB列 document_kind が不正です。", {
              details: { documentKind: unexpected },
            });
          }
        }
        break;
      }
      default: {
        const unexpected: never = targetKind;
        throw new RvwError("DATABASE_ERROR", "DB列 target_kind が不正です。", {
          details: { targetKind: unexpected },
        });
      }
    }
    return {
      id,
      ref: formatCommentUri(id),
      pullRequestId: stringValue(row, "pull_request_id"),
      createdHeadOid: stringValue(row, "created_head_oid"),
      resolvedAt: nullableString(row, "resolved_at"),
      createdAt: stringValue(row, "created_at"),
      updatedAt: stringValue(row, "updated_at"),
      target,
    };
  }

  private mapComment(row: DbRow): ReviewComment {
    const comment = this.mapCommentWithoutPosts(row);
    return { ...comment, posts: this.listCommentPosts(comment.id) };
  }

  getComment(id: string): ReviewComment | null {
    const row = this.database
      .prepare(
        `SELECT c.*, t.*,
          w.title AS walkthrough_title
        FROM comments c
        JOIN comment_targets t ON t.comment_id = c.id
        LEFT JOIN walkthroughs w ON w.id = t.walkthrough_id
        WHERE c.id = ?`,
      )
      .get(id) as DbRow | undefined;
    return row ? this.mapComment(row) : null;
  }

  listCommentFeed(input: CommentFeedFilter): CommentFeedIndex {
    const parameters: SQLInputValue[] = [
      input.status,
      input.status,
      input.hideClosedOrMerged ? 1 : 0,
      input.repository,
      input.repository,
      input.pullRequestId,
      input.pullRequestId,
      input.search,
      input.search,
    ];
    const matching = `WITH matching AS (
      SELECT c.id, c.pull_request_id,
        (SELECT MAX(p.created_at) FROM comment_posts p WHERE p.comment_id = c.id) AS posted_at
      FROM comments c JOIN pull_requests pr ON pr.id = c.pull_request_id
      WHERE (? = 'all' OR CASE WHEN ? = 'resolved' THEN c.resolved_at IS NOT NULL ELSE c.resolved_at IS NULL END)
        AND (? = 0 OR pr.github_state IS NULL OR pr.github_state = 'OPEN')
        AND (? = '' OR lower(pr.owner || '/' || pr.repository) = lower(?))
        AND (? = '' OR pr.id = ?)
        AND (? = '' OR EXISTS (SELECT 1 FROM comment_posts p WHERE p.comment_id = c.id
          AND instr(lower(p.body), lower(?)) > 0))
    )`;
    const totals = this.database
      .prepare(
        `${matching}
      SELECT COUNT(*) AS comments, COUNT(DISTINCT pull_request_id) AS groups FROM matching`,
      )
      .get(...parameters) as DbRow;
    const rows = this.database
      .prepare(
        `${matching}, page AS (
      SELECT pull_request_id, MAX(posted_at) AS posted_at FROM matching
      GROUP BY pull_request_id ORDER BY posted_at DESC, pull_request_id DESC LIMIT ?
    ) SELECT m.id, m.pull_request_id FROM matching m JOIN page p ON p.pull_request_id = m.pull_request_id
      ORDER BY p.posted_at DESC, p.pull_request_id DESC, m.posted_at DESC, m.id DESC`,
      )
      .all(...parameters, input.limit) as DbRow[];
    const pullRequests = (
      this.database
        .prepare(
          `SELECT id, owner, repository, number, latest_title, github_state, github_is_draft
       FROM pull_requests ORDER BY owner, repository, number DESC`,
        )
        .all() as DbRow[]
    ).map((row) => ({
      id: stringValue(row, "id"),
      owner: stringValue(row, "owner"),
      repository: stringValue(row, "repository"),
      number: numberValue(row, "number"),
      title: stringValue(row, "latest_title"),
      githubState: nullableString(row, "github_state") as GitHubPullRequestState | null,
      githubIsDraft: row.github_is_draft === null ? null : row.github_is_draft === 1,
    }));
    const byId = new Map(pullRequests.map((pr) => [pr.id, pr]));
    const groups: CommentFeedIndex["groups"] = [];
    for (const row of rows) {
      const id = stringValue(row, "pull_request_id");
      let group = groups.at(-1);
      if (group?.pullRequest.id !== id) {
        group = { pullRequest: byId.get(id)!, commentIds: [] };
        groups.push(group);
      }
      group.commentIds.push(stringValue(row, "id"));
    }
    return {
      groups,
      pullRequests,
      totalGroups: numberValue(totals, "groups"),
      totalComments: numberValue(totals, "comments"),
    };
  }

  listComments(pullRequestId: string, resolved?: boolean): ReviewComment[] {
    const where =
      resolved === undefined
        ? ""
        : resolved
          ? " AND c.resolved_at IS NOT NULL"
          : " AND c.resolved_at IS NULL";
    return (
      this.database
        .prepare(
          `SELECT c.*, t.*,
            w.title AS walkthrough_title
          FROM comments c
          JOIN comment_targets t ON t.comment_id = c.id
          LEFT JOIN walkthroughs w ON w.id = t.walkthrough_id
          WHERE c.pull_request_id = ?${where} ORDER BY c.updated_at DESC, c.id DESC`,
        )
        .all(pullRequestId) as DbRow[]
    ).map((row) => this.mapComment(row));
  }

  listCommentPage(
    pullRequestId: string,
    resolved: boolean | undefined,
    limit: number,
    offset: number,
  ): CommentPage {
    const where =
      resolved === undefined
        ? ""
        : resolved
          ? " AND c.resolved_at IS NOT NULL"
          : " AND c.resolved_at IS NULL";
    const totalRow = this.database
      .prepare(`SELECT COUNT(*) AS total FROM comments c WHERE c.pull_request_id = ?${where}`)
      .get(pullRequestId) as DbRow;
    const comments = (
      this.database
        .prepare(
          `SELECT c.*, t.*,
            w.title AS walkthrough_title,
            root.id AS root_id, root.body AS root_body, root.allow_changes AS root_allow_changes,
            root.related_commit_oid AS root_related_commit_oid,
            root.author_label AS root_author_label,
            root.last_modified_by AS root_last_modified_by, root.created_at AS root_created_at,
            root.updated_at AS root_updated_at,
            (SELECT COUNT(*) FROM comment_posts p WHERE p.comment_id = c.id) AS post_count
          FROM comments c
          JOIN comment_targets t ON t.comment_id = c.id
          JOIN comment_posts root ON root.comment_id = c.id AND root.is_root = 1
          LEFT JOIN walkthroughs w ON w.id = t.walkthrough_id
          WHERE c.pull_request_id = ?${where}
          ORDER BY c.updated_at DESC, c.id DESC
          LIMIT ? OFFSET ?`,
        )
        .all(pullRequestId, limit, offset) as DbRow[]
    ).map((row) => {
      const comment = this.mapCommentWithoutPosts(row);
      return {
        comment,
        rootPost: {
          id: stringValue(row, "root_id"),
          commentId: comment.id,
          body: stringValue(row, "root_body"),
          allowChanges: numberValue(row, "root_allow_changes") === 1,
          relatedCommitOid: nullableString(row, "root_related_commit_oid"),
          references: [],
          authorLabel: nullableString(row, "root_author_label"),
          lastModifiedBy: nullableCommentPostModifier(row, "root_last_modified_by"),
          isRoot: true,
          createdAt: stringValue(row, "root_created_at"),
          updatedAt: stringValue(row, "root_updated_at"),
        },
        postCount: numberValue(row, "post_count"),
      };
    });
    return { comments, total: numberValue(totalRow, "total") };
  }

  listCommentPosts(commentId: string): CommentPost[] {
    return (
      this.database
        .prepare(
          "SELECT * FROM comment_posts WHERE comment_id = ? ORDER BY is_root DESC, created_at ASC, id ASC",
        )
        .all(commentId) as DbRow[]
    ).map((row) => {
      const postId = stringValue(row, "id");
      return mapCommentPost(row, this.listCodeReferences("comment-post", postId));
    });
  }

  private getCommentPost(postId: string): CommentPost | null {
    const row = this.database.prepare("SELECT * FROM comment_posts WHERE id = ?").get(postId) as
      DbRow | undefined;
    return row ? mapCommentPost(row, this.listCodeReferences("comment-post", postId)) : null;
  }

  insertReply(
    commentId: string,
    input: {
      body: string;
      allowChanges?: boolean;
      relatedCommitOid?: string | null;
      authorLabel?: string | null;
      lastModifiedBy?: CommentPostModifier;
      references?: CodeReference[];
      idempotencyKey?: string;
      idempotencyRequestHash?: string;
      watchTask?: CommentWatchTaskFence;
    },
    incrementSequence = true,
  ): CommentPost {
    let result: CommentPost | undefined;
    const write = (): void => {
      if (input.watchTask) {
        this.assertCommentWatchTaskAuthority(input.watchTask.taskId, input.watchTask.generation);
      }
      const comment = this.getComment(commentId);
      if (!comment) {
        throw new RvwError("COMMENT_NOT_FOUND", "コメントが見つかりません。");
      }
      if (input.watchTask && comment.resolvedAt !== null) {
        throw new RvwError(
          "COMMENT_NOT_ACTIONABLE",
          "解決済みcommentにはwatch acknowledgementを作成できません。",
          { details: { commentRef: comment.ref } },
        );
      }
      const pullRequest = this.getPullRequest(comment.pullRequestId);
      if (!pullRequest) throw new RvwError("PR_NOT_FOUND", "Pull Requestが見つかりません。");
      const relatedCommitOid = input.relatedCommitOid ?? null;
      const authorLabel = input.authorLabel ?? null;
      const idempotencyKeyHash =
        input.idempotencyKey === undefined ? null : hashIdempotencyKey(input.idempotencyKey);
      const idempotencyRequestHash =
        idempotencyKeyHash === null
          ? null
          : (input.idempotencyRequestHash ??
            hashIdempotencyKey(
              JSON.stringify({
                operation: "comment.reply",
                ...(input.allowChanges ? { allowChanges: true } : {}),
                commentId,
                body: input.body,
                relatedCommitOid,
                authorLabel,
                references: input.references ?? [],
              }),
            ));
      if (idempotencyKeyHash !== null) {
        const existingRow = this.database
          .prepare("SELECT * FROM comment_reply_idempotency WHERE key_hash = ?")
          .get(idempotencyKeyHash) as DbRow | undefined;
        if (existingRow) {
          if (stringValue(existingRow, "request_hash") !== idempotencyRequestHash) {
            throw new RvwError(
              "IDEMPOTENCY_CONFLICT",
              "同じidempotencyKeyが別のcomment replyに使用されています。",
            );
          }
          const postId = stringValue(existingRow, "post_id");
          const existing = this.getCommentPost(postId);
          if (!existing) {
            throw new RvwError(
              "IDEMPOTENCY_RESULT_DELETED",
              "このidempotencyKeyで作成したcomment replyは既に削除されています。",
              { details: { postId } },
            );
          }
          result = existing;
          return;
        }
      }
      const id = randomUUID();
      const now = new Date().toISOString();
      this.database
        .prepare(
          "INSERT INTO comment_posts(id, comment_id, body, related_commit_oid, author_label, last_modified_by, allow_changes, is_root, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)",
        )
        .run(
          id,
          commentId,
          input.body,
          relatedCommitOid,
          authorLabel,
          input.lastModifiedBy ?? null,
          input.allowChanges ? 1 : 0,
          now,
          now,
        );
      this.insertCodeReferences("comment-post", id, input.references ?? []);
      this.database
        .prepare(
          `INSERT INTO comment_post_events(
            post_id, comment_ref, pull_request_url, created_at, allow_changes
          ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(id, comment.ref, pullRequest.url, now, input.allowChanges ? 1 : 0);
      if (idempotencyKeyHash !== null && idempotencyRequestHash !== null) {
        this.database
          .prepare(
            "INSERT INTO comment_reply_idempotency(key_hash, request_hash, post_id, created_at) VALUES (?, ?, ?, ?)",
          )
          .run(idempotencyKeyHash, idempotencyRequestHash, id, now);
      }
      this.database.prepare("UPDATE comments SET updated_at = ? WHERE id = ?").run(now, commentId);
      if (incrementSequence) this.incrementDomainRevisions(["comments"]);
      result = {
        id,
        commentId,
        body: input.body,
        allowChanges: input.allowChanges ?? false,
        relatedCommitOid,
        references: input.references ?? [],
        authorLabel,
        lastModifiedBy: input.lastModifiedBy ?? null,
        isRoot: false,
        createdAt: now,
        updatedAt: now,
      };
    };
    if (incrementSequence) this.immediateTransaction(write);
    else write();
    if (!result) throw new RvwError("DATABASE_ERROR", "返信結果を読み出せません。");
    return result;
  }

  setCommentPostPermission(
    commentId: string,
    postId: string,
    allowChanges: boolean,
  ): ReviewComment {
    this.immediateTransaction(() => {
      const post = this.getCommentPost(postId);
      const comment = this.getComment(commentId);
      if (!post || post.commentId !== commentId || !comment) {
        throw new RvwError("COMMENT_POST_NOT_FOUND", "コメント投稿が見つかりません。", {
          status: 404,
        });
      }
      if (post.allowChanges === allowChanges) return;
      const now = new Date().toISOString();
      this.database
        .prepare("UPDATE comment_posts SET allow_changes = ?, updated_at = ? WHERE id = ?")
        .run(allowChanges ? 1 : 0, now, postId);
      this.database.prepare("UPDATE comments SET updated_at = ? WHERE id = ?").run(now, commentId);
      const pr = this.getPullRequest(comment.pullRequestId)!;
      this.database
        .prepare(
          `INSERT INTO comment_post_events(post_id, comment_ref, pull_request_url, created_at, allow_changes, kind)
        VALUES (?, ?, ?, ?, ?, 'permission-changed')`,
        )
        .run(postId, comment.ref, pr.url, now, allowChanges ? 1 : 0);
      this.incrementDomainRevisions(["comments"]);
    });
    return this.getComment(commentId)!;
  }

  updateCommentPost(
    commentId: string,
    postId: string,
    body: string,
    relatedCommitOid: string | null,
    references: CodeReference[],
    lastModifiedBy: CommentPostModifier | null,
    watchTask?: CommentWatchTaskFence,
  ): CommentPost {
    const now = new Date().toISOString();
    this.immediateTransaction(() => {
      if (watchTask) {
        this.assertCommentWatchTaskAuthority(watchTask.taskId, watchTask.generation);
        const comment = this.getComment(commentId);
        if (!comment) {
          throw new RvwError("COMMENT_NOT_FOUND", "コメントが見つかりません。", { status: 404 });
        }
        if (comment.resolvedAt !== null) {
          throw new RvwError(
            "COMMENT_NOT_ACTIONABLE",
            "解決済みcommentのwatch acknowledgementは復元できません。",
            { details: { commentRef: comment.ref } },
          );
        }
      }
      const result = this.database
        .prepare(
          `UPDATE comment_posts
           SET body = ?, related_commit_oid = ?, last_modified_by = ?, updated_at = ?
           WHERE id = ? AND comment_id = ?`,
        )
        .run(body, relatedCommitOid, lastModifiedBy, now, postId, commentId);
      if (Number(result.changes) === 0) {
        throw new RvwError("COMMENT_POST_NOT_FOUND", "コメント投稿が見つかりません。", {
          status: 404,
        });
      }
      this.database.prepare("DELETE FROM comment_post_references WHERE post_id = ?").run(postId);
      this.insertCodeReferences("comment-post", postId, references);
      this.database.prepare("UPDATE comments SET updated_at = ? WHERE id = ?").run(now, commentId);
      this.incrementDomainRevisions(["comments"]);
    });
    const post = this.getCommentPost(postId);
    if (!post) {
      throw new RvwError("COMMENT_POST_NOT_FOUND", "コメント投稿が見つかりません。", {
        status: 404,
      });
    }
    return post;
  }

  deleteReply(commentId: string, postId: string): { commentId: string; postId: string } {
    const comment = this.getComment(commentId);
    if (!comment) {
      throw new RvwError("COMMENT_NOT_FOUND", "コメントが見つかりません。", { status: 404 });
    }
    const post = comment.posts.find((candidate) => candidate.id === postId);
    if (!post) {
      throw new RvwError("COMMENT_POST_NOT_FOUND", "コメント投稿が見つかりません。", {
        status: 404,
      });
    }
    if (post.isRoot) {
      throw new RvwError(
        "COMMENT_DELETE_NOT_ALLOWED",
        "最初のコメントは返信として削除できません。スレッドの削除を使用してください。",
        { status: 409 },
      );
    }
    const now = new Date().toISOString();
    this.immediateTransaction(() => {
      this.database
        .prepare("DELETE FROM comment_posts WHERE id = ? AND comment_id = ?")
        .run(postId, commentId);
      this.database.prepare("UPDATE comments SET updated_at = ? WHERE id = ?").run(now, commentId);
      this.incrementDomainRevisions(["comments"]);
    });
    return { commentId, postId };
  }

  setCommentResolved(
    commentId: string,
    resolved: boolean,
    incrementSequence = true,
  ): ReviewComment {
    const now = new Date().toISOString();
    const write = (): void => {
      const result = this.database
        .prepare("UPDATE comments SET resolved_at = ?, updated_at = ? WHERE id = ?")
        .run(resolved ? now : null, now, commentId);
      if (Number(result.changes) === 0)
        throw new RvwError("COMMENT_NOT_FOUND", "コメントが見つかりません。");
      if (incrementSequence) this.incrementDomainRevisions(["comments"]);
    };
    if (incrementSequence) this.immediateTransaction(write);
    else write();
    const comment = this.getComment(commentId);
    if (!comment) throw new RvwError("COMMENT_NOT_FOUND", "コメントが見つかりません。");
    return comment;
  }

  deleteComment(commentId: string): { id: string; ref: string } {
    const comment = this.getComment(commentId);
    if (!comment) {
      throw new RvwError("COMMENT_NOT_FOUND", "コメントが見つかりません。", { status: 404 });
    }
    this.immediateTransaction(() => {
      this.database.prepare("DELETE FROM comments WHERE id = ?").run(commentId);
      this.incrementDomainRevisions(["comments"]);
    });
    return { id: comment.id, ref: comment.ref };
  }

  applyCommentUpdates(updates: CommentUpdateInput[], relatedCommitOid: string): boolean {
    let changed = false;
    for (const update of updates) {
      const current = this.getComment(update.commentId);
      if (!current) throw new RvwError("COMMENT_NOT_FOUND", "コメントが見つかりません。");
      if (update.reply.trim().length > 0) {
        const existingPostIds = new Set(current.posts.map(({ id }) => id));
        const reply = this.insertReply(
          update.commentId,
          {
            body: update.reply,
            relatedCommitOid,
            references: update.references ?? [],
            authorLabel: update.authorLabel ?? "Agent",
            lastModifiedBy: update.lastModifiedBy ?? "agent",
            ...(update.idempotencyKey === undefined
              ? {}
              : { idempotencyKey: update.idempotencyKey }),
            ...(update.idempotencyRequestHash === undefined
              ? {}
              : { idempotencyRequestHash: update.idempotencyRequestHash }),
          },
          false,
        );
        if (!existingPostIds.has(reply.id)) changed = true;
      }
      if (update.resolve && current.resolvedAt === null) {
        this.setCommentResolved(update.commentId, true, false);
        changed = true;
      }
    }
    return changed;
  }
}
