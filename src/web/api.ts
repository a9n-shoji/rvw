import type {
  ChangedFile,
  CommitSummary,
  CommentPlacement,
  CommentPlacementBatchResult,
  CommentPlacementDestination,
  CommentTarget,
  DeletedWalkthrough,
  DeletedStructure,
  DocumentContent,
  DocumentRef,
  FileStructureReference,
  FileStructureReferenceIndex,
  PullRequest,
  PullRequestSummary,
  ReviewComment,
  SearchResponse,
  Structure,
  StructureSourceResolution,
  StructureSummary,
  TreeEntry,
  Walkthrough,
  SourceReferenceResolution,
  WalkthroughSummary,
} from "../domain/models.js";
import type { ThemePreference } from "../shared/preferences.js";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly details?: unknown,
    readonly suggestions: string[] = [],
  ) {
    super(message);
  }
}

const localServerUnavailableMessage =
  "rvwのローカルサーバーに接続できません。表示済みの内容はそのまま保持されています。`rvw open`から起動し直してください。";

function isLocalServerConnectionError(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  const message = error.message.toLowerCase();
  return (
    message.includes("failed to fetch") ||
    message.includes("load failed") ||
    message.includes("networkerror")
  );
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (isLocalServerConnectionError(error)) {
      throw new ApiError(localServerUnavailableMessage, "LOCAL_SERVER_UNAVAILABLE");
    }
    throw error;
  }
  const body = (await response.json()) as {
    ok: boolean;
    error?: { code: string; message: string; details?: unknown; suggestions?: string[] };
  } & T;
  if (!response.ok || !body.ok) {
    throw new ApiError(
      body.error?.message ?? `HTTP ${response.status}`,
      body.error?.code ?? "HTTP_ERROR",
      body.error?.details,
      body.error?.suggestions ?? [],
    );
  }
  return body;
}

export function jsonRequest(value: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(value),
  };
}

export function documentUrl(
  ref: DocumentRef,
  expectedPullRequestContentFingerprint?: string,
): string {
  const search = new URLSearchParams({ kind: ref.kind, pullRequestId: ref.pullRequestId });
  if (ref.kind === "repository-file") {
    search.set("sourceOid", ref.sourceOid);
    search.set("path", ref.path);
  }
  if (expectedPullRequestContentFingerprint !== undefined) {
    search.set("expectedPullRequestContentFingerprint", expectedPullRequestContentFingerprint);
  }
  return `/api/pull-requests/${ref.pullRequestId}/document?${search.toString()}`;
}

export interface PullRequestResponse {
  pullRequest: PullRequest;
  pullRequestContentFingerprint: string;
  comparisonBaseOid: string;
  headOid: string;
  commits: CommitSummary[];
  changeSequence: number;
  revisions: ChangeSequenceResponse["revisions"];
}

export interface PullRequestListResponse {
  items: PullRequestSummary[];
  pagination: {
    offset: number;
    limit: number;
    returned: number;
    total: number;
    hasMore: boolean;
    nextOffset: number | null;
  };
}

export interface PullRequestStatusRefreshResponse {
  attempted: number;
  updated: number;
  failures: Array<{
    pullRequestId: string;
    owner: string;
    repository: string;
    number: number;
    error: { code: string; message: string; suggestions: string[]; details?: unknown };
  }>;
}

export interface ThemePreferenceResponse {
  themePreference: ThemePreference;
}

export interface ChangeSequenceResponse {
  changeSequence: number;
  revisions: {
    pullRequests: number;
    pullRequestContent: number;
    comments: number;
    walkthroughs: number;
    structures: number;
    githubArtifacts: number;
  };
}

export interface PullRequestRefreshResponse extends PullRequestResponse, ChangeSequenceResponse {}

export interface TreeResponse {
  virtual: "Pull Request.md";
  entries: TreeEntry[];
}

export interface ChangedFilesResponse {
  oldOid: string;
  newOid: string;
  files: ChangedFile[];
}

export interface DocumentResponse {
  document: DocumentContent;
  pullRequestContentFingerprint: string | null;
}

export interface DiffResponse {
  diff: {
    old: DocumentContent | null;
    new: DocumentContent | null;
  };
}

export interface CommentsResponse {
  comments: ReviewComment[];
}

export interface WalkthroughsResponse {
  walkthroughs: WalkthroughSummary[];
}

export interface WalkthroughResponse {
  walkthrough: Walkthrough;
}

export interface WalkthroughReferenceResolutionResponse {
  resolution: SourceReferenceResolution;
}

export interface DeleteWalkthroughResponse {
  deleted: DeletedWalkthrough;
}

export interface StructuresResponse {
  structures: StructureSummary[];
}

export interface FileStructureReferencesResponse {
  references: FileStructureReference[];
}

export interface FileStructureReferenceIndexResponse {
  index: FileStructureReferenceIndex;
}

export interface StructureResponse {
  structure: Structure;
}

export interface StructureSourceResolutionResponse {
  resolution: StructureSourceResolution;
}

export interface DeleteStructureResponse {
  deleted: DeletedStructure;
}

export interface PlacementResponse {
  placement: CommentPlacement;
}

export interface CodeReferencePlacementResponse {
  placement: CommentPlacement;
}

export type CommentPlacementBatchResponse = CommentPlacementBatchResult;

export async function resolveCommentPlacements(
  pullRequestId: string,
  commentIds: readonly string[],
  destinations: readonly CommentPlacementDestination[],
  signal?: AbortSignal,
  expectedPullRequestContentFingerprint?: string,
): Promise<CommentPlacementBatchResponse> {
  const response = await api<CommentPlacementBatchResponse>(
    `/api/pull-requests/${pullRequestId}/comment-placements/resolve`,
    {
      ...jsonRequest({
        commentIds,
        destinations,
        ...(expectedPullRequestContentFingerprint === undefined
          ? {}
          : { expectedPullRequestContentFingerprint }),
      }),
      ...(signal ? { signal } : {}),
    },
  );
  if (
    expectedPullRequestContentFingerprint !== undefined &&
    response.pullRequestContentFingerprint !== expectedPullRequestContentFingerprint
  ) {
    throw new ApiError("Pull Request本文が更新されています。", "STALE_CONTENT");
  }
  return response;
}

export type { CommentTarget, SearchResponse };

export async function fetchArtifactAttachment(
  pullRequestId: string,
  artifactId: string,
  url: string,
  signal: AbortSignal,
): Promise<Blob> {
  const response = await fetch(
    `/api/pull-requests/${pullRequestId}/artifacts/${encodeURIComponent(artifactId)}/attachment`,
    { ...jsonRequest({ url }), signal },
  );
  return previewBlob(response, "添付ファイルを取得できませんでした。");
}

export async function fetchRepositoryPdf(
  { pullRequestId, sourceOid, path }: Extract<DocumentRef, { kind: "repository-file" }>,
  signal: AbortSignal,
): Promise<Blob> {
  const search = new URLSearchParams({ sourceOid, path });
  const response = await fetch(`/api/pull-requests/${pullRequestId}/repository-pdf?${search}`, {
    signal,
  });
  return previewBlob(response, "PDFを読み込めませんでした。");
}

async function previewBlob(response: Response, errorMessage: string): Promise<Blob> {
  const contentType = response.headers.get("x-rvw-preview-type");
  if (!response.ok || !contentType) {
    const result = (await response.json()) as { error?: { message?: string } };
    throw new Error(result.error?.message ?? errorMessage);
  }
  const blob = await response.blob();
  return blob.slice(0, blob.size, contentType);
}
