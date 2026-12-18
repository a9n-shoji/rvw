import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import type {
  GitHubArtifactDetail,
  GitHubArtifactSummary,
  PullRequest,
  ReviewComment,
} from "../../domain/models.js";
import { api, jsonRequest } from "../api.js";
import {
  commentDraftContextKey,
  commentReplyDraftScope,
  currentCommentDraftRevision,
  deleteCommentDraft,
  readCommentDraft,
  writeCommentDraft,
  type CommentDraftState,
} from "../comment-draft-store.js";
import {
  cancelCommentQuery,
  invalidateCommentQuery,
  putCommentInCache,
} from "../comment-query-cache.js";
import type { ActiveDocument, DocumentPaneId } from "../document-workspace.js";
import { CommentIcon, InlineCommentComposer } from "./CommentComposer.js";
import { CommentThread } from "./CommentThread.js";
import { ErrorNotice } from "./ErrorNotice.js";
import { GitHubArtifactPreview } from "./GitHubArtifactPreview.js";
import { ArtifactIcon } from "./GitHubArtifactTree.js";

type ViewerProps = {
  document: Extract<ActiveDocument, { kind: "github-artifact" }>;
  paneId: DocumentPaneId;
  pullRequest: PullRequest;
  summary: GitHubArtifactSummary | undefined;
  loading: boolean;
  comments: ReviewComment[];
  activeCommentId: string | null;
  navigationRequestId: number | undefined;
  onNavigationApplied: (id: number) => void;
} & Pick<
  ComponentProps<typeof CommentThread>,
  "themePreference" | "onActiveChange" | "onOpenCodeReference" | "onOpenRepositoryLink"
>;

export function GitHubArtifactViewer({
  document,
  paneId,
  pullRequest,
  summary,
  loading,
  comments,
  activeCommentId,
  navigationRequestId,
  onNavigationApplied,
  ...threadProps
}: ViewerProps) {
  const pullRequestId = pullRequest.id;
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["github-artifact", pullRequestId, document.id, summary?.hash],
    queryFn: async ({ signal }) => {
      const { artifact } = await api<{ artifact: GitHubArtifactDetail }>(
        `/api/pull-requests/${pullRequestId}/artifacts/${encodeURIComponent(document.id)}`,
        { signal },
      );
      if (artifact.hash !== summary?.hash) {
        void queryClient.invalidateQueries({ queryKey: ["github-artifacts", pullRequestId] });
        throw new Error("Artifactが更新されました。再取得してください。");
      }
      return artifact;
    },
    enabled: Boolean(summary),
    staleTime: Infinity,
  });
  const draftKey = commentDraftContextKey({
    activeDocument: document,
    pane: paneId,
    selectedOid: "",
    oldOid: null,
    displayMode: "full",
  });
  const revision = useRef(currentCommentDraftRevision(pullRequestId)).current;
  const [draft, setDraft] = useState(() => readCommentDraft(pullRequestId, draftKey));
  const changeDraft = (body: string) => {
    if (!summary) return;
    const next = {
      body,
      selection: null,
      markdownComposerOpen: false,
      fileComposerOpen: true,
      sourceDocumentHash: summary.hash,
    };
    setDraft(next);
    writeCommentDraft(pullRequestId, draftKey, revision, next);
  };
  const clearDraft = () => {
    deleteCommentDraft(pullRequestId, draftKey, revision);
    setDraft(undefined);
  };
  const createComment = useMutation({
    mutationFn: async (input: { draft: CommentDraftState; allowChanges: boolean }) =>
      await api<{ comment: ReviewComment }>(
        "/api/comments",
        jsonRequest({
          pullRequestId,
          target: {
            kind: "github-artifact",
            artifactId: document.id,
            sourceDocumentHash: input.draft.sourceDocumentHash,
          },
          body: input.draft.body,
          allowChanges: input.allowChanges,
          authorLabel: "You",
        }),
      ),
    onMutate: async () => await cancelCommentQuery(queryClient, pullRequestId),
    onError: () => {
      invalidateCommentQuery(queryClient, pullRequestId);
      void queryClient.invalidateQueries({ queryKey: ["github-artifacts", pullRequestId] });
    },
    onSuccess: ({ comment }, submitted) => {
      // Edits and explicit rebases replace the stored draft even while the request is in flight.
      if (readCommentDraft(pullRequestId, draftKey) === submitted.draft) clearDraft();
      putCommentInCache(queryClient, pullRequestId, comment);
    },
  });
  const threads = comments.filter(
    ({ target }) => target.kind === "github-artifact" && target.artifactId === document.id,
  );
  const unresolved = threads.filter((comment) => !comment.resolvedAt).length;
  const root = useRef<HTMLDivElement>(null);
  const applied = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (
      !root.current ||
      navigationRequestId === undefined ||
      applied.current === navigationRequestId
    )
      return;
    const target = activeCommentId
      ? root.current.querySelector(`[data-comment-id="${CSS.escape(activeCommentId)}"]`)
      : null;
    (target ?? root.current).scrollIntoView({ block: target ? "center" : "start" });
    applied.current = navigationRequestId;
    onNavigationApplied(navigationRequestId);
  }, [activeCommentId, navigationRequestId, onNavigationApplied, loading]);
  if (!summary && loading) return <div className="viewer-loading">Artifactを読み込んでいます…</div>;
  const stale = Boolean(draft && draft.sourceDocumentHash !== summary?.hash);
  const oldCommit = summary?.commitOid && summary.commitOid !== pullRequest.latestHeadOid;
  const source = summary?.number
    ? `${pullRequest.url}/artifacts/${summary.number}`
    : pullRequest.url;
  const commentLabel = "Artifact全体へコメント";
  return (
    <div className="github-artifact-viewer" ref={root}>
      <header className="walkthrough-viewer-header">
        <div className="walkthrough-viewer-title">
          <span className="walkthrough-viewer-icon">
            <ArtifactIcon />
          </span>
          <div className="walkthrough-viewer-heading-copy">
            <span className="walkthrough-kicker">
              <a href={source} target="_blank" rel="noreferrer">
                {summary?.number ? `GitHub Artifact #${summary.number}` : "GitHub PR"}
              </a>
              {summary?.creator && ` · @${summary.creator}`}
              {summary?.commitOid && (
                <span className={oldCommit ? "artifact-old-commit" : ""} title={summary.commitOid}>
                  {" · "}
                  {summary.commitOid.slice(0, 8)}
                  {oldCommit ? "（最新HEADと異なります）" : " · HEAD"}
                </span>
              )}
              {summary?.updatedAt && (
                <time dateTime={summary.updatedAt}>
                  {" "}
                  · {new Date(summary.updatedAt).toLocaleString("ja-JP")}
                </time>
              )}
            </span>
            <h2 title={summary?.name ?? document.title}>{summary?.name ?? document.title}</h2>
          </div>
        </div>
        {summary && (
          <button
            type="button"
            className="comment-icon-button walkthrough-comment-button"
            aria-label={commentLabel}
            title={commentLabel}
            aria-pressed={Boolean(draft)}
            disabled={createComment.isPending}
            onClick={() => {
              createComment.reset();
              if (draft) clearDraft();
              else changeDraft("");
              root.current?.scrollIntoView({ block: "start" });
            }}
          >
            <CommentIcon />
            {unresolved > 0 && <span>{unresolved}</span>}
          </button>
        )}
      </header>
      {!summary && (
        <p className="empty-document-viewer">このArtifactは現在のPRに見つかりません。</p>
      )}
      {(draft || threads.length > 0) && (
        <div className="walkthrough-comment-area">
          {stale && summary && (
            <p role="status">
              下書きの作成後にArtifactが更新されました。
              <button type="button" onClick={() => changeDraft(draft?.body ?? "")}>
                最新の内容にコメントする
              </button>
            </p>
          )}
          {draft && (
            <InlineCommentComposer
              key={`${draft.sourceDocumentHash}:${createComment.data?.comment.id ?? ""}`}
              label={commentLabel}
              placement="file"
              body={draft.body}
              disabled={stale || !summary}
              pending={createComment.isPending}
              error={createComment.error}
              validationError={undefined}
              onBodyChange={(body) => {
                const updated = { ...draft, body };
                setDraft(updated);
                writeCommentDraft(pullRequestId, draftKey, revision, updated);
              }}
              onCancel={clearDraft}
              onSubmit={(allowChanges) => {
                if (summary && !stale) createComment.mutate({ draft, allowChanges });
              }}
            />
          )}
          {threads.map((comment) => (
            <CommentThread
              {...threadProps}
              key={comment.id}
              comment={comment}
              variant="inline"
              draftScope={commentReplyDraftScope(paneId, document)}
              placement={{
                outdated:
                  comment.target.kind === "github-artifact" &&
                  comment.target.sourceDocumentHash !== summary?.hash,
                range: null,
                path: null,
              }}
            />
          ))}
        </div>
      )}
      <ErrorNotice error={query.error} />
      {summary && query.isPending && (
        <div className="viewer-loading">Artifactを読み込んでいます…</div>
      )}
      {summary && query.data && (
        <div data-pane-find-surface>
          <GitHubArtifactPreview
            key={summary.hash}
            artifact={query.data}
            pullRequestId={pullRequestId}
          />
        </div>
      )}
    </div>
  );
}
