import type { WalkthroughAssetMetadata } from "../shared/walkthrough-assets.js";
import type { SerializedRvwError } from "../shared/errors.js";

export interface PullRequestIdentity {
  host: "github.com";
  owner: string;
  repository: string;
  number: number;
  url: string;
}

export type GitHubPullRequestState = "OPEN" | "CLOSED" | "MERGED";

export interface GitHubArtifact {
  number: number;
  name: string;
  type: string;
  body: string;
  commitOid: string | null;
  creator: string | null;
  updatedAt: string | null;
}

export interface GitHubArtifactSummary extends Omit<GitHubArtifact, "number" | "body"> {
  id: string;
  number: number | null;
  hash: string;
}

export interface GitHubArtifactDetail extends GitHubArtifactSummary {
  body: string;
}

export interface GitHubPullRequest extends PullRequestIdentity {
  authorLogin: string | null;
  headRepositoryOwner: string | null;
  headRepositoryName: string | null;
  title: string;
  body: string;
  baseRefName: string;
  baseOid: string;
  headRefName: string;
  headOid: string;
  createdAt: string;
  updatedAt: string;
  state: GitHubPullRequestState;
  isDraft: boolean;
  approvalCount: number;
}

export interface PullRequest extends PullRequestIdentity {
  id: string;
  latestAuthorLogin: string | null;
  latestHeadRepositoryOwner: string | null;
  latestHeadRepositoryName: string | null;
  localRepositoryPath: string;
  gitCommonDir: string;
  latestTitle: string;
  latestBody: string;
  latestBaseRefName: string;
  latestHeadRefName: string;
  latestBaseOid: string;
  latestComparisonBaseOid: string;
  latestHeadOid: string;
  githubCreatedAt: string | null;
  githubUpdatedAt: string;
  githubState: GitHubPullRequestState | null;
  githubIsDraft: boolean | null;
  githubApprovalCount: number | null;
  archivedAt: string | null;
  fetchedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface PullRequestSummary {
  pullRequestId: string;
  owner: string;
  repository: string;
  number: number;
  title: string;
  githubCreatedAt: string | null;
  githubUpdatedAt: string;
  githubState: GitHubPullRequestState | null;
  githubIsDraft: boolean | null;
  githubApprovalCount: number | null;
  archivedAt: string | null;
  unresolvedCommentCount: number;
  resolvedCommentCount: number;
  walkthroughCount: number;
  structureCount: number;
}

export interface CommitSummary {
  oid: string;
  parentOids: string[];
  subject: string;
  authorName: string;
  authoredAt: string;
}

export type DocumentRef =
  | {
      kind: "pull-request-markdown";
      pullRequestId: string;
    }
  | {
      kind: "repository-file";
      pullRequestId: string;
      sourceOid: string;
      path: string;
    };

export interface DiffDocumentRef {
  kind: "diff";
  old: DocumentRef | null;
  new: DocumentRef | null;
}

export type TreeEntryKind = "file" | "symlink" | "submodule";

export interface TreeEntry {
  mode: string;
  type: "blob" | "commit";
  oid: string;
  size: number | null;
  path: string;
  kind: TreeEntryKind;
}

export type ChangeKind = "added" | "deleted" | "modified" | "renamed" | "type-changed";

export interface ChangedFile {
  kind: ChangeKind;
  status: string;
  similarity: number | null;
  oldPath: string | null;
  newPath: string | null;
}

export type DocumentAvailability = "available" | "binary" | "too-large" | "missing";

export interface DocumentContent {
  ref: DocumentRef;
  availability: DocumentAvailability;
  text: string | null;
  byteLength: number | null;
  entryKind: TreeEntryKind | "virtual";
  normalizedLineEndings: boolean;
  oid: string | null;
}

export interface SearchResult {
  document: DocumentRef;
  path: string;
  line: number;
  text: string;
  matches: SearchMatch[];
}

export interface SearchMatch {
  start: number;
  end: number;
}

export interface SearchOptions {
  matchCase: boolean;
  wholeWord: boolean;
}

export interface SearchResponse {
  results: SearchResult[];
  matchCount: number;
  truncated: boolean;
  limits: {
    queryBytes: number;
    resultCount: number;
    stdoutBytes: number;
  };
}

export interface CodeReference {
  id: string;
  label: string;
  path: string;
  startLine: number | null;
  endLine: number | null;
  description: string | null;
}

export type WalkthroughReference = CodeReference;

export interface Walkthrough {
  assets?: WalkthroughAssetMetadata[];
  id: string;
  ref: string;
  pullRequestId: string;
  sourceOid: string;
  title: string;
  body: string;
  authorLabel: string | null;
  diagramBindings: Record<string, string>;
  references: WalkthroughReference[];
  createdAt: string;
  updatedAt: string;
}

export interface WalkthroughSummary {
  id: string;
  pullRequestId: string;
  sourceOid: string;
  title: string;
  authorLabel: string | null;
  referenceCount: number;
  createdAt: string;
}

export interface WalkthroughListItem {
  id: string;
  ref: string;
  sourceOid: string;
  title: string;
  authorLabel: string | null;
  createdAt: string;
}

export interface SourceAnchor {
  path: string;
  startLine: number | null;
  endLine: number | null;
}

export const STRUCTURE_NODE_NOTATIONS = [
  "plain",
  "class",
  "database",
  "interface",
  "component",
  "external",
  "concept",
] as const;

export type StructureNodeNotation = (typeof STRUCTURE_NODE_NOTATIONS)[number];

export interface StructureNode {
  id: string;
  label: string;
  description: string | null;
  kind: string | null;
  notation: StructureNodeNotation;
  anchor: SourceAnchor | null;
}

export interface StructureEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  directed: boolean;
  anchors: SourceAnchor[];
}

export interface StructurePresentationBackbone {
  edgeIds: string[];
}

export interface StructurePresentation {
  thesis: string;
  startNodeId: string;
  primaryBackbone: StructurePresentationBackbone | null;
}

export type StructureSourceLocator =
  { kind: "node"; nodeId: string } | { kind: "edge"; edgeId: string; anchorIndex: number };

export interface Structure {
  id: string;
  ref: string;
  pullRequestId: string;
  sourceOid: string;
  title: string;
  scope: string;
  originNodeId: string;
  nodes: StructureNode[];
  edges: StructureEdge[];
  presentation: StructurePresentation | null;
  createdAt: string;
  updatedAt: string;
}

export interface StructureSummary {
  id: string;
  ref: string;
  pullRequestId: string;
  sourceOid: string;
  title: string;
  scope: string;
  createdAt: string;
  updatedAt: string;
}

export interface FileStructureReference {
  structure: StructureSummary;
  targetNodeId: string;
  targetNodeLabel: string;
  matchingNodeCount: number;
}

export interface FileStructureReferenceIndexEntry {
  path: string;
  references: FileStructureReference[];
}

export interface FileStructureReferenceIndex {
  sourceOid: string;
  entries: FileStructureReferenceIndexEntry[];
}

export interface StructureDeleteCounts {
  nodes: number;
  edges: number;
  anchors: number;
}

export interface DeletedStructure {
  id: string;
  ref: string;
  pullRequestId: string;
  counts: StructureDeleteCounts;
}

export interface SourceReferenceFileTarget {
  sourceOid: string;
  path: string;
  diffBaseOid: string | null;
  oldPath: string | null;
  newPath: string | null;
  hasDiff: boolean;
}

export interface SourceReferenceTarget extends SourceReferenceFileTarget {
  startLine: number | null;
  endLine: number | null;
}

export interface SourceReferenceResolution {
  outcome: "latest" | "source-fallback";
  anchorSourceOid: string;
  latestHeadOid: string;
  referenceFingerprint: string;
  target: SourceReferenceTarget;
  latestFile: SourceReferenceFileTarget | null;
  document: DocumentContent;
}

export interface StructureSourceResolution extends SourceReferenceResolution {
  resolvedAnchor: SourceAnchor;
}

export interface WalkthroughDeleteCounts {
  comments: number;
  posts: number;
  references: number;
}

export interface DeletedWalkthrough {
  id: string;
  ref: string;
  pullRequestId: string;
  counts: WalkthroughDeleteCounts;
}

export interface HtmlCommentAnchor {
  fenceStartLine: number;
  path: number[];
  startOffset?: number | undefined;
  endPath?: number[] | undefined;
  endOffset?: number | undefined;
}

export type CommentTarget =
  | { kind: "pull-request" }
  | {
      kind: "github-artifact";
      artifactId: string;
      artifactName: string;
      sourceDocumentHash: string;
    }
  | {
      kind: "walkthrough";
      walkthroughId: string;
      walkthroughTitle: string;
      htmlAnchor?: HtmlCommentAnchor;
      sourceDocumentHash: string | null;
      quotedText: string | null;
      startLine: number | null;
      endLine: number | null;
    }
  | {
      kind: "document";
      documentKind: "pull-request-markdown";
      sourceDocumentHash: string;
      quotedText: string | null;
      startLine: number | null;
      endLine: number | null;
    }
  | {
      kind: "document";
      documentKind: "repository-file";
      sourceOid: string;
      path: string;
      startLine: number | null;
      endLine: number | null;
    };

export interface CommentPost {
  allowChanges: boolean;
  id: string;
  commentId: string;
  body: string;
  relatedCommitOid: string | null;
  references: CodeReference[];
  authorLabel: string | null;
  lastModifiedBy: CommentPostModifier | null;
  isRoot: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CommentPostModifier = "human" | "agent";

export interface CommentPostEvent {
  allowChanges: boolean;
  kind: "posted" | "permission-changed";
  sequence: number;
  createdAt: string;
  postId: string;
  commentRef: string;
  pullRequestUrl: string;
  deleted: boolean;
}

export interface ReviewComment {
  id: string;
  ref: string;
  pullRequestId: string;
  createdHeadOid: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  target: CommentTarget;
  posts: CommentPost[];
}

export interface MappedRange {
  startLine: number;
  endLine: number;
}

export type CommentPlacement =
  | { outdated: false; range: MappedRange | null; path: string | null }
  | { outdated: true; range: null; path: string | null };

export type CommentPlacementDestination =
  | { kind: "document"; ref: DocumentRef }
  | { kind: "commit"; oid: string }
  | { kind: "walkthrough"; walkthroughId: string };

export interface ResolvedCommentPlacement {
  destination: CommentPlacementDestination;
  placement: CommentPlacement;
}

export interface FailedCommentPlacement {
  destination: CommentPlacementDestination;
  error: SerializedRvwError;
}

export interface CommentPlacementResolution {
  commentId: string;
  placements: ResolvedCommentPlacement[];
  failures: FailedCommentPlacement[];
}

export interface CommentPlacementBatchResult {
  pullRequestContentFingerprint: string;
  comments: CommentPlacementResolution[];
  missingCommentIds: string[];
}

export interface ResetCounts {
  comments: number;
  posts: number;
  commentReferences: number;
  targets: number;
  walkthroughs: number;
  walkthroughReferences: number;
  structures: number;
  githubArtifacts: number;
  gitRefs: number;
}

/** SQLite-only index; thread bodies are fetched only for displayed PR groups. */
export interface CommentFeedPullRequest {
  id: string;
  owner: string;
  repository: string;
  number: number;
  title: string;
  githubState: GitHubPullRequestState | null;
  githubIsDraft: boolean | null;
}

export interface CommentFeedGroup {
  pullRequest: CommentFeedPullRequest;
  commentIds: string[];
}

export interface CommentFeedIndex {
  groups: CommentFeedGroup[];
  pullRequests: CommentFeedPullRequest[];
  totalGroups: number;
  totalComments: number;
}

export interface CommentFeedFilter {
  status: "unresolved" | "resolved" | "all";
  hideClosedOrMerged: boolean;
  repository: string;
  pullRequestId: string;
  search: string;
  limit: number;
}
