import { ChangePermissionCheckbox } from "./CommentComposer.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  CodeReference,
  CommentPlacement,
  ReviewComment,
  WalkthroughSummary,
} from "../../domain/models.js";
import type { SerializedRvwError } from "../../shared/errors.js";
import { api, jsonRequest, resolveCommentPlacements } from "../api.js";
import {
  cancelCommentQuery,
  invalidateCommentQuery,
  putCommentInCache,
} from "../comment-query-cache.js";
import type { ThemePreference } from "../theme.js";
import { artifactCommentLabel } from "./ArtifactSelectionQuote.js";
import { handleCommentSubmitShortcut } from "./CommentComposer.js";
import { CommentThread } from "./CommentThread.js";
import { ErrorNotice } from "./ErrorNotice.js";

function selectionLabel(comment: ReviewComment): string {
  if (comment.target.kind === "pull-request") return "Pull Request全体";
  if (comment.target.kind === "github-artifact")
    return comment.target.selection
      ? artifactCommentLabel(comment.target)
      : comment.target.artifactName;
  if (comment.target.kind === "walkthrough") return comment.target.walkthroughTitle;
  return comment.target.documentKind === "pull-request-markdown"
    ? "Pull Request.md"
    : comment.target.path;
}

function CommentCard({
  comment,
  placement,
  placementError,
  onRetryPlacement,
  selected,
  markdownSourceOid,
  themePreference,
  onSelect,
  onCommentActiveChange,
  onOpenCodeReference,
  onOpenTarget,
  onOpenRepositoryLink,
  onDeleted,
}: {
  comment: ReviewComment;
  placement: CommentPlacement | null;
  placementError: SerializedRvwError | null;
  onRetryPlacement: () => void;
  selected: boolean;
  markdownSourceOid?: string | undefined;
  themePreference: ThemePreference;
  onSelect: (selected: boolean) => void;
  onCommentActiveChange: (commentId: string, active: boolean) => void;
  onOpenCodeReference: (
    sourceOid: string,
    reference: CodeReference,
    openInRightPane: boolean,
  ) => Promise<string | null>;
  onOpenTarget: (placement: CommentPlacement | null, openInRightPane: boolean) => void;
  onOpenRepositoryLink: (path: string, sourceOid: string, openInRightPane: boolean) => void;
  onDeleted: () => void;
}) {
  return (
    <div
      className={`comment-list-item${selected ? " is-selected" : ""}`}
      onClick={(event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest("button, input, textarea, select, a, label, [role='menuitem']")) return;
        if (!target.closest(".comment-thread")) return;
        if (!window.getSelection()?.isCollapsed) return;
        onSelect(!selected);
      }}
    >
      <label className="comment-select-toggle">
        <input
          type="checkbox"
          checked={selected}
          aria-label={`${selectionLabel(comment)}のコメントを選択`}
          onChange={(event) => onSelect(event.target.checked)}
        />
      </label>
      <div className="comment-list-item-content">
        <ErrorNotice error={placementError} />
        {placementError && (
          <button className="button--quiet placement-retry" onClick={onRetryPlacement}>
            配置を再試行
          </button>
        )}
        <CommentThread
          comment={comment}
          variant="sidebar"
          placement={placement}
          markdownSourceOid={markdownSourceOid}
          themePreference={themePreference}
          onActiveChange={onCommentActiveChange}
          onOpenCodeReference={onOpenCodeReference}
          onOpenTarget={(openInRightPane) => onOpenTarget(placement, openInRightPane)}
          onOpenRepositoryLink={onOpenRepositoryLink}
          onDeleted={onDeleted}
        />
      </div>
    </div>
  );
}

export function CommentSidebar({
  comments,
  linkedCommentId,
  walkthroughs,
  expanded,
  pullRequestId,
  selectedOid,
  pullRequestContentFingerprint,
  walkthroughRevision,
  artifactFingerprint,
  themePreference,
  onCommentActiveChange,
  onOpenCodeReference,
  onOpenTarget,
  onOpenRepositoryLink,
}: {
  comments: ReviewComment[];
  linkedCommentId?: string | null;
  walkthroughs: WalkthroughSummary[];
  expanded: boolean;
  pullRequestId: string;
  selectedOid: string;
  pullRequestContentFingerprint: string | undefined;
  walkthroughRevision: number | undefined;
  artifactFingerprint: string | undefined;
  themePreference: ThemePreference;
  onCommentActiveChange: (commentId: string, active: boolean) => void;
  onOpenCodeReference: (
    sourceOid: string,
    reference: CodeReference,
    openInRightPane: boolean,
  ) => Promise<string | null>;
  onOpenTarget: (
    comment: ReviewComment,
    placement: CommentPlacement | null,
    openInRightPane: boolean,
  ) => void;
  onOpenRepositoryLink: (path: string, sourceOid: string, openInRightPane: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [showResolved, setShowResolved] = useState(false);
  const lastLinkedComment = useRef<string | null>(null);
  useEffect(() => {
    if (!linkedCommentId || lastLinkedComment.current === linkedCommentId) return;
    const linked = comments.find((comment) => comment.id === linkedCommentId);
    if (!linked) return;
    lastLinkedComment.current = linkedCommentId;
    setShowResolved(linked.resolvedAt !== null);
    const frame = window.requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(
          `.comment-sidebar [data-comment-id="${CSS.escape(linkedCommentId)}"]`,
        )
        ?.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [linkedCommentId, comments]);

  const [selected, setSelected] = useState(() => new Set<string>());
  const [prComposerOpen, setPrComposerOpen] = useState(false);
  const [allowChanges, setAllowChanges] = useState(false);
  const [prComment, setPrComment] = useState("");
  const [copyFeedback, setCopyFeedback] = useState(false);
  const walkthroughTitles = useMemo(
    () => new Map(walkthroughs.map((walkthrough) => [walkthrough.id, walkthrough.title])),
    [walkthroughs],
  );
  const displayComments = useMemo(
    () =>
      comments.map((comment) => {
        if (comment.target.kind !== "walkthrough") return comment;
        const currentTitle = walkthroughTitles.get(comment.target.walkthroughId);
        if (!currentTitle || currentTitle === comment.target.walkthroughTitle) return comment;
        return {
          ...comment,
          target: { ...comment.target, walkthroughTitle: currentTitle },
        };
      }),
    [comments, walkthroughTitles],
  );
  const unresolvedCount = displayComments.filter((comment) => comment.resolvedAt === null).length;
  const resolvedCount = displayComments.length - unresolvedCount;
  const visible = useMemo(
    () =>
      displayComments.filter((comment) =>
        showResolved ? comment.resolvedAt !== null : comment.resolvedAt === null,
      ),
    [displayComments, showResolved],
  );
  const selectedComments = visible.filter((comment) => selected.has(comment.id));
  const placementComments = useMemo(
    () =>
      comments
        .filter(
          ({ target }) =>
            target.kind !== "pull-request" &&
            (target.kind !== "github-artifact" || artifactFingerprint !== undefined),
        )
        .sort((left, right) => left.id.localeCompare(right.id)),
    [comments, artifactFingerprint],
  );
  const visibleTargetFingerprint = useMemo(
    () => placementComments.map((comment) => [comment.id, comment.target]),
    [placementComments],
  );
  const placementWalkthroughRevision = placementComments.some(
    (comment) => comment.target.kind === "walkthrough",
  )
    ? walkthroughRevision
    : null;
  const placementContentFingerprint = placementComments.some(
    (comment) =>
      comment.target.kind === "document" && comment.target.documentKind === "pull-request-markdown",
  )
    ? pullRequestContentFingerprint
    : null;
  const placementQuery = useQuery({
    queryKey: [
      "comment-placements",
      "sidebar",
      pullRequestId,
      selectedOid,
      placementContentFingerprint,
      placementWalkthroughRevision,
      visibleTargetFingerprint,
      placementComments.some((comment) => comment.target.kind === "github-artifact")
        ? artifactFingerprint
        : null,
    ],
    queryFn: async ({ signal }) =>
      await resolveCommentPlacements(
        pullRequestId,
        placementComments.map(({ id }) => id),
        [{ kind: "commit", oid: selectedOid }],
        signal,
        placementContentFingerprint ?? undefined,
      ),
    enabled: expanded && placementComments.length > 0 && placementContentFingerprint !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const placements = useMemo(
    () =>
      new Map(
        placementQuery.data?.comments.map(({ commentId, placements: resolved }) => [
          commentId,
          resolved[0]?.placement ?? null,
        ]) ?? [],
      ),
    [placementQuery.data],
  );
  const placementFailures = useMemo(
    () =>
      new Map(
        placementQuery.data?.comments.flatMap(({ commentId, failures }) =>
          failures[0] ? [[commentId, failures[0].error] as const] : [],
        ) ?? [],
      ),
    [placementQuery.data],
  );
  const walkthroughSourceOids = useMemo(
    () => new Map(walkthroughs.map((walkthrough) => [walkthrough.id, walkthrough.sourceOid])),
    [walkthroughs],
  );
  const allSelected = visible.length > 0 && selectedComments.length === visible.length;
  const someSelected = selectedComments.length > 0 && !allSelected;

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected;
  }, [someSelected]);

  const createPrComment = useMutation({
    mutationFn: async () =>
      await api<{ comment: ReviewComment }>(
        "/api/comments",
        jsonRequest({
          pullRequestId,
          target: { kind: "pull-request" },
          body: prComment,
          allowChanges,
          authorLabel: "You",
        }),
      ),
    onMutate: async () => await cancelCommentQuery(queryClient, pullRequestId),
    onError: () => invalidateCommentQuery(queryClient, pullRequestId),
    onSuccess: ({ comment }) => {
      setPrComment("");
      setAllowChanges(false);
      setPrComposerOpen(false);
      putCommentInCache(queryClient, pullRequestId, comment);
    },
  });

  const copySelectedReferences = async (): Promise<void> => {
    await navigator.clipboard.writeText(
      `rvw Skillを使って、次のコメントを確認してください。\n\n${selectedComments.map((comment) => comment.ref).join("\n")}`,
    );
    setCopyFeedback(true);
    window.setTimeout(() => setCopyFeedback(false), 1600);
  };
  const changeStateFilter = (resolved: boolean): void => {
    setShowResolved(resolved);
    setSelected(new Set());
  };
  const closePrComposer = (): void => {
    setAllowChanges(false);
    setPrComment("");
    setPrComposerOpen(false);
    createPrComment.reset();
  };

  return (
    <section className="comment-sidebar">
      <div className="segmented comment-state-filter">
        <button className={!showResolved ? "active" : ""} onClick={() => changeStateFilter(false)}>
          未解決 <span>{unresolvedCount}</span>
        </button>
        <button className={showResolved ? "active" : ""} onClick={() => changeStateFilter(true)}>
          解決済み <span>{resolvedCount}</span>
        </button>
      </div>
      <div className="comment-list-toolbar">
        {visible.length > 0 && (
          <label className="comment-select-all">
            <input
              ref={selectAllRef}
              type="checkbox"
              checked={allSelected}
              onChange={(event) =>
                setSelected(
                  event.target.checked ? new Set(visible.map((comment) => comment.id)) : new Set(),
                )
              }
            />
            すべて選択
          </label>
        )}
        <button
          className="button--quiet comment-pr-create"
          aria-expanded={prComposerOpen}
          onClick={() => setPrComposerOpen((open) => !open)}
        >
          ＋ PR全体
        </button>
      </div>
      {prComposerOpen && (
        <div className="pr-comment-composer">
          <label>Pull Request全体へコメント</label>
          <ChangePermissionCheckbox
            checked={allowChanges}
            onChange={setAllowChanges}
            disabled={createPrComment.isPending}
          />
          <textarea
            autoFocus
            rows={3}
            value={prComment}
            onChange={(event) => setPrComment(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                closePrComposer();
                return;
              }
              handleCommentSubmitShortcut(
                event,
                Boolean(prComment.trim()) && !createPrComment.isPending,
                () => createPrComment.mutate(),
              );
            }}
            placeholder="Pull Request全体へのコメント"
          />
          <div className="pr-comment-actions">
            <button
              className="button--quiet"
              disabled={createPrComment.isPending}
              onClick={closePrComposer}
            >
              キャンセル
            </button>
            <button
              disabled={!prComment.trim() || createPrComment.isPending}
              onClick={() => createPrComment.mutate()}
            >
              コメント
            </button>
          </div>
          <ErrorNotice error={createPrComment.error} />
        </div>
      )}
      {expanded && (
        <div className="comment-list">
          <ErrorNotice error={placementQuery.error} />
          {visible.length === 0 && <p className="empty-state">コメントはありません。</p>}
          {visible.map((comment) => (
            <CommentCard
              key={comment.id}
              comment={comment}
              placement={
                comment.target.kind === "pull-request"
                  ? { outdated: false, range: null, path: null }
                  : (placements.get(comment.id) ?? null)
              }
              placementError={placementFailures.get(comment.id) ?? null}
              onRetryPlacement={() => void placementQuery.refetch()}
              selected={selected.has(comment.id)}
              markdownSourceOid={
                comment.target.kind === "walkthrough"
                  ? walkthroughSourceOids.get(comment.target.walkthroughId)
                  : undefined
              }
              themePreference={themePreference}
              onCommentActiveChange={onCommentActiveChange}
              onOpenCodeReference={onOpenCodeReference}
              onSelect={(checked) => {
                const next = new Set(selected);
                if (checked) next.add(comment.id);
                else next.delete(comment.id);
                setSelected(next);
              }}
              onOpenTarget={(placement, openInRightPane) =>
                onOpenTarget(comment, placement, openInRightPane)
              }
              onOpenRepositoryLink={onOpenRepositoryLink}
              onDeleted={() => {
                setSelected((current) => {
                  const next = new Set(current);
                  next.delete(comment.id);
                  return next;
                });
              }}
            />
          ))}
        </div>
      )}
      {selectedComments.length > 0 && (
        <button
          className="button--wide comment-copy-selection"
          onClick={() => void copySelectedReferences()}
        >
          {copyFeedback ? "コピーしました" : `選択した${selectedComments.length}件の参照をコピー`}
        </button>
      )}
    </section>
  );
}
