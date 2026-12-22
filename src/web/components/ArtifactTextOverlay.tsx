import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import type { GitHubArtifactSelection } from "../../domain/models.js";
import { readArtifactSelection } from "../github-artifact-selection.js";
import {
  HtmlPreviewOverlay,
  type HtmlPreviewOverlayAction,
  type HtmlPreviewOverlayMarker,
} from "../html-preview-overlay.js";

export const artifactSelectionLabel = "選択したテキストへコメント";

export function ArtifactTextOverlay({
  host,
  root,
  nodes,
  placements,
  activeCommentId,
  composer,
  draftRange,
  canSelect,
  onSelect,
  onActivateComment,
  renderCommentThread,
}: {
  host: RefObject<HTMLDivElement | null>;
  root: HTMLElement;
  nodes: Text[];
  placements: Map<string, Range>;
  activeCommentId: string | null;
  composer: ReactNode;
  draftRange: Range | null;
  canSelect: boolean;
  onSelect: (selection: GitHubArtifactSelection) => void;
  onActivateComment: (commentId: string) => void;
  renderCommentThread: (commentId: string) => ReactNode;
}) {
  const [action, setAction] = useState<HtmlPreviewOverlayAction<GitHubArtifactSelection> | null>(
    null,
  );
  const [markers, setMarkers] = useState<HtmlPreviewOverlayMarker[]>([]);
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const container = host.current;
    if (!container) return;
    const doc = root.ownerDocument;
    const frame = doc.defaultView?.frameElement;
    const pane = container.closest(".document-pane");
    const update = () => {
      const bounds = container.getBoundingClientRect();
      const frameRect = frame?.getBoundingClientRect();
      const dx = (frameRect?.left ?? 0) - bounds.left;
      const dy = (frameRect?.top ?? 0) - bounds.top;
      const clamp = (x: number, inset: number) =>
        Math.max(inset, Math.min(bounds.width - inset, dx + x));
      const next: HtmlPreviewOverlayMarker[] = [];
      for (const [id, range] of placements) {
        const rect = range.getBoundingClientRect();
        if (!rect.height || (frameRect && (rect.bottom < 0 || rect.top > frameRect.height)))
          continue;
        const left = clamp(rect.right + 22, 20);
        let top = dy + rect.top;
        while (next.some((m) => Math.abs(m.left - left) < 26 && Math.abs(m.top - top) < 26))
          top += 26;
        next.push({
          id,
          left,
          top,
          active: id === activeCommentId,
          label: "選択範囲のコメントを開く",
        });
      }
      setMarkers(next);
      if (draftRange) {
        const rect = draftRange.getBoundingClientRect();
        setAnchor({
          left: clamp(rect.left + rect.width / 2, Math.min(222, bounds.width / 2)),
          top: dy + rect.bottom,
        });
      } else setAnchor(null);
      const selection = canSelect && readArtifactSelection(root, nodes);
      if (!selection) {
        setAction(null);
        return;
      }
      const rect = selection.range.getBoundingClientRect();
      const bottom = (pane?.getBoundingClientRect().bottom ?? window.innerHeight) - bounds.top;
      setAction({
        label: artifactSelectionLabel,
        range: selection.target,
        left: clamp(rect.left + rect.width / 2, 18),
        top:
          dy + rect.bottom + 36 > bottom ? Math.max(0, dy + rect.top - 32) : dy + rect.bottom + 4,
      });
    };
    const observer = new ResizeObserver(update);
    observer.observe(container);
    observer.observe(root);
    doc.addEventListener("selectionchange", update);
    // Outer pane scrolling moves the overlay together with the text.
    const scrollRoot = frame ? doc : root;
    scrollRoot.addEventListener("scroll", update, true);
    doc.addEventListener("toggle", update, true);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Element && !container.contains(event.target)) {
        if (frame) doc.getSelection()?.removeAllRanges();
        setAction(null);
      }
    };
    document.addEventListener("pointerdown", outside);
    update();
    return () => {
      observer.disconnect();
      doc.removeEventListener("selectionchange", update);
      scrollRoot.removeEventListener("scroll", update, true);
      doc.removeEventListener("toggle", update, true);
      document.removeEventListener("pointerdown", outside);
    };
  }, [host, root, nodes, placements, draftRange, canSelect, activeCommentId]);

  useLayoutEffect(() => {
    const view = root.ownerDocument.defaultView;
    const name =
      "rvw-artifact-" + host.current?.closest(".document-pane")?.getAttribute("data-pane");
    const range = draftRange ?? (activeCommentId && placements.get(activeCommentId));
    if (!view?.CSS.highlights || !view.Highlight || !range) return;
    view.CSS.highlights.set(name, new view.Highlight(range));
    return () => {
      view.CSS.highlights.delete(name);
    };
  }, [host, root, placements, activeCommentId, draftRange]);

  return (
    <HtmlPreviewOverlay
      action={action}
      markers={markers}
      composer={composer}
      composerAnchor={anchor}
      onComment={({ range }) => {
        root.ownerDocument.getSelection()?.removeAllRanges();
        setAction(null);
        onSelect(range);
      }}
      onActivateComment={onActivateComment}
      renderCommentThread={renderCommentThread}
      threadLabel="Artifact上のコメント"
    />
  );
}
