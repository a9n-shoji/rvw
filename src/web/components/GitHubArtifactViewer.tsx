import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import type {
  GitHubArtifactDetail,
  GitHubArtifactSummary,
  GitHubArtifactSelection,
  PullRequest,
  ReviewComment,
} from "../../domain/models.js";
import { MAX_GITHUB_ARTIFACT_QUOTE_LENGTH } from "../../shared/constants.js";
import {
  artifactTextIndex,
  resolveArtifactSelection,
  revealArtifactSelection,
  useArtifactTextRoot,
} from "../github-artifact-selection.js";
import { ArtifactTextOverlay, artifactSelectionLabel } from "./ArtifactTextOverlay.js";
import { ArtifactSelectionQuote } from "./ArtifactSelectionQuote.js";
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
  onActivateComment: (id: string) => void;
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
  onActivateComment,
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
  const changeDraft = (body: string, artifactSelection?: GitHubArtifactSelection) => {
    if (!summary) return;
    const next = {
      body,
      selection: null,
      markdownComposerOpen: false,
      fileComposerOpen: !artifactSelection,
      ...(artifactSelection && { artifactSelection }),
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
            selection: input.draft.artifactSelection,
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
      if (submitted.draft.artifactSelection) threadProps.onActiveChange?.(comment.id, true);
    },
  });
  const threads = useMemo(
    () =>
      comments.filter(
        ({ target }) => target.kind === "github-artifact" && target.artifactId === document.id,
      ),
    [comments, document.id],
  );
  const unresolved = threads.filter((comment) => !comment.resolvedAt).length;
  const root = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const stale = Boolean(draft && draft.sourceDocumentHash !== summary?.hash);
  const selection = draft?.artifactSelection;
  const [showSource, setShowSource] = useState(() => !stale && selection?.view === "source");
  const [surface, setSurface] = useState<HTMLElement | "unavailable" | null>(null);
  const review = useMemo(() => ({ showSource, setSurface }), [showSource]);
  const unavailable = query.isError || surface === "unavailable";
  const textRoot = useArtifactTextRoot(surface === "unavailable" ? null : surface);
  const canToggle =
    surface instanceof HTMLIFrameElement ||
    (surface instanceof HTMLElement && surface.hasAttribute("data-has-preview"));
  const view = textRoot?.hasAttribute("data-artifact-source") ? "source" : "preview";
  const index = useMemo(() => artifactTextIndex(textRoot), [textRoot]);
  const placements = useMemo(() => {
    const resolved = new Map<string, Range>();
    for (const { id, target } of threads) {
      if (
        target.kind !== "github-artifact" ||
        target.sourceDocumentHash !== summary?.hash ||
        target.selection?.view !== view
      )
        continue;
      const range = resolveArtifactSelection(index, target.selection);
      if (range) resolved.set(id, range);
    }
    return resolved;
  }, [index, view, threads, summary?.hash]);
  const draftRange = useMemo(
    () =>
      selection && !stale && selection.view === view
        ? resolveArtifactSelection(index, selection)
        : null,
    [selection, stale, view, index],
  );
  useLayoutEffect(() => {
    if (draftRange) revealArtifactSelection(draftRange);
  }, [draftRange]);
  const applied = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (
      !root.current ||
      navigationRequestId === undefined ||
      applied.current === navigationRequestId
    )
      return;
    const target = threads.find(({ id }) => id === activeCommentId)?.target;
    if (
      target?.kind === "github-artifact" &&
      target.selection &&
      target.sourceDocumentHash === summary?.hash &&
      !unavailable
    ) {
      if (!textRoot) return;
      if (canToggle && target.selection.view !== view) {
        setShowSource(target.selection.view === "source");
        return;
      }
    }
    const range = activeCommentId && placements.get(activeCommentId);
    if (range) {
      const start = range.startContainer.parentElement;
      revealArtifactSelection(range);
      start?.scrollIntoView({ block: "nearest", inline: "nearest" });
      const pane = root.current.closest(".document-pane");
      const rect = range.getBoundingClientRect();
      const frame = range.startContainer.ownerDocument?.defaultView?.frameElement;
      if (pane)
        pane.scrollTop +=
          (frame?.getBoundingClientRect().top ?? 0) +
          rect.top -
          pane.getBoundingClientRect().top -
          pane.clientHeight / 2;
      if (textRoot?.classList.contains("github-artifact-source")) {
        textRoot.scrollLeft +=
          rect.left - textRoot.getBoundingClientRect().left - textRoot.clientWidth / 2;
      }
    } else {
      const card = activeCommentId
        ? root.current.querySelector(`[data-comment-id="${CSS.escape(activeCommentId)}"]`)
        : null;
      (card ?? root.current).scrollIntoView({ block: card ? "center" : "start" });
    }
    applied.current = navigationRequestId;
    onNavigationApplied(navigationRequestId);
  }, [
    activeCommentId,
    navigationRequestId,
    onNavigationApplied,
    loading,
    threads,
    summary?.hash,
    textRoot,
    canToggle,
    view,
    placements,
    unavailable,
  ]);
  if (!summary && loading) return <div className="viewer-loading">Artifactを読み込んでいます…</div>;
  const oldCommit = summary?.commitOid && summary.commitOid !== pullRequest.latestHeadOid;
  const source = summary?.number
    ? `${pullRequest.url}/artifacts/${summary.number}`
    : pullRequest.url;
  const commentLabel = "Artifact全体へコメント";
  const origin = summary?.number ? `GitHub Artifact #${summary.number}` : "GitHub PR";
  const commit =
    summary?.commitOid &&
    summary.commitOid.slice(0, 8) + (oldCommit ? "（最新HEADと異なります）" : " · HEAD");
  const creator = summary?.creator && `@${summary.creator}`;
  const date = summary?.updatedAt && new Date(summary.updatedAt).toLocaleString("ja-JP");
  const metadata = [origin, commit, creator, date].filter(Boolean).join(" · ");
  const tooLong = selection && selection.quotedText.length > MAX_GITHUB_ARTIFACT_QUOTE_LENGTH;
  const composer = draft && (
    <>
      {selection && <ArtifactSelectionQuote selection={selection} />}
      <InlineCommentComposer
        key={`${draft.sourceDocumentHash}:${createComment.data?.comment.id ?? ""}`}
        label={selection ? artifactSelectionLabel : commentLabel}
        placement={draftRange ? "line" : "file"}
        body={draft.body}
        disabled={stale || !summary || Boolean(selection && (!draftRange || tooLong))}
        pending={createComment.isPending}
        error={createComment.error}
        validationError={
          tooLong
            ? `選択範囲を${MAX_GITHUB_ARTIFACT_QUOTE_LENGTH}文字以内に短くしてください。`
            : undefined
        }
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
    </>
  );
  const renderThread = (comment: ReviewComment) => (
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
  );
  const topThreads = threads.filter(
    ({ id, target }) =>
      target.kind === "github-artifact" &&
      (!target.selection ||
        target.sourceDocumentHash !== summary?.hash ||
        unavailable ||
        (textRoot && (!canToggle || target.selection.view === view) && !placements.has(id))),
  );
  return (
    <div className="github-artifact-viewer" ref={root}>
      <header className="walkthrough-viewer-header">
        <div className="walkthrough-viewer-title">
          <span className="walkthrough-viewer-icon">
            <ArtifactIcon />
          </span>
          <div className="walkthrough-viewer-heading-copy">
            <span className="walkthrough-kicker" title={metadata}>
              <a href={source} target="_blank" rel="noreferrer">
                {origin}
              </a>
              {commit && (
                <span
                  className={oldCommit ? "artifact-old-commit" : ""}
                  title={summary?.commitOid ?? undefined}
                >
                  {" · "}
                  {commit}
                </span>
              )}
              {creator && ` · ${creator}`}
              {date && summary?.updatedAt && <time dateTime={summary.updatedAt}> · {date}</time>}
            </span>
            <h2 title={summary?.name ?? document.title}>{summary?.name ?? document.title}</h2>
          </div>
        </div>
        {summary && (
          <div className="walkthrough-viewer-actions">
            {canToggle && (
              <button
                type="button"
                className="github-artifact-load"
                aria-pressed={showSource}
                title="静的プレビューではスクリプトと外部リソースは無効です"
                onClick={() => setShowSource(!showSource)}
              >
                {showSource ? "プレビューに戻る" : "HTMLソース"}
              </button>
            )}
            <button
              type="button"
              className="comment-icon-button walkthrough-comment-button"
              aria-label={commentLabel}
              title={commentLabel}
              aria-pressed={Boolean(draft && !selection)}
              disabled={createComment.isPending || Boolean(selection)}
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
          </div>
        )}
      </header>
      {!summary && (
        <p className="empty-document-viewer">このArtifactは現在のPRに見つかりません。</p>
      )}
      {((draft && !draftRange) || topThreads.length > 0) && (
        <div className="walkthrough-comment-area">
          {stale && summary && (
            <p role="status">
              下書きの作成後にArtifactが更新されました。
              {selection ? (
                "最新の内容で対象のテキストを選択し直してください。"
              ) : (
                <button type="button" onClick={() => changeDraft(draft?.body ?? "")}>
                  最新の内容にコメントする
                </button>
              )}
            </p>
          )}
          {!stale && selection && !draftRange && textRoot && (
            <p role="status">
              {view !== selection.view
                ? "下書きの対象を表示するには、表示を切り替えてください。"
                : "選択箇所が見つかりません。テキストを選択し直してください。"}
            </p>
          )}
          {!draftRange && composer}
          {topThreads.map(renderThread)}
        </div>
      )}
      <ErrorNotice error={query.error} />
      {summary && query.isPending && (
        <div className="viewer-loading">Artifactを読み込んでいます…</div>
      )}
      {summary && query.data && (
        <div ref={host} data-pane-find-surface>
          <GitHubArtifactPreview
            key={summary.hash}
            artifact={query.data}
            review={review}
            pullRequestId={pullRequestId}
          />
          {textRoot && (
            <ArtifactTextOverlay
              host={host}
              root={textRoot}
              nodes={index.nodes}
              placements={placements}
              activeCommentId={activeCommentId}
              draftRange={draftRange}
              composer={draftRange ? composer : null}
              canSelect={
                !draft ||
                Boolean(selection && (stale || tooLong || (!draftRange && view === selection.view)))
              }
              onSelect={(target) => {
                createComment.reset();
                changeDraft(draft?.body ?? "", target);
              }}
              onActivateComment={onActivateComment}
              renderCommentThread={(id) => {
                const thread = threads.find((item) => item.id === id);
                return thread && renderThread(thread);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
