import { useLayoutEffect, useState } from "react";
import type { GitHubArtifactSelection } from "../domain/models.js";
import { relayPreviewShortcut, subscribeFrameNavigation } from "./frame-navigation.js";
import { rangeAtOffsets } from "./pane-find.js";

// Keep offsets independent of attachment loading states and of the review controls.
export function artifactTextIndex(root: HTMLElement | null) {
  const nodes: Text[] = [];
  if (!root) return { nodes, text: "" };
  const doc = root.ownerDocument;
  const frame = doc.defaultView?.frameElement;
  // Ignore presentation-only alternatives such as print-only text. A collapsed
  // details element still owns its text so saved comments can open it on demand.
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const element = node as Element;
        if (element.matches("style, [hidden], [data-artifact-attachment]"))
          return NodeFilter.FILTER_REJECT;
        if (frame && getComputedStyle(element).display === "none") return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_SKIP;
      }
      if (
        !node.nodeValue ||
        (frame &&
          node.parentElement &&
          getComputedStyle(node.parentElement).visibility !== "visible")
      )
        return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push(node as Text);
  }
  return { nodes, text: nodes.map((node) => node.data).join("") };
}

export function readArtifactSelection(root: HTMLElement, nodes: Text[]) {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;

  let offset = 0;
  let start: number | undefined;
  let quotedText = "";
  for (const node of nodes) {
    if (range.intersectsNode(node)) {
      const from = range.startContainer === node ? range.startOffset : 0;
      const to = range.endContainer === node ? range.endOffset : node.length;
      start ??= offset + from;
      quotedText += node.data.slice(from, to);
    } else if (start !== undefined) break;
    offset += node.length;
  }
  if (start === undefined || !quotedText.trim()) return null;
  const target: GitHubArtifactSelection = {
    view: root.hasAttribute("data-artifact-source") ? "source" : "preview",
    start,
    quotedText,
  };
  return { range, target };
}

export function resolveArtifactSelection(
  index: ReturnType<typeof artifactTextIndex>,
  selection: GitHubArtifactSelection,
) {
  const { start, quotedText } = selection;
  // An attachment may no longer contain the saved text. Never jump to a different occurrence.
  return index.text.startsWith(quotedText, start)
    ? rangeAtOffsets(index.nodes, start, start + quotedText.length)
    : null;
}

// Measure from the CSS minimum to avoid growth loops for viewport-relative
// content. Temporary shrinking must not clamp the outer pane's reading position.
function sizeArtifactFrame(frame: HTMLIFrameElement, doc: Document) {
  const pane = frame.closest(".document-pane");
  if (!pane) return;
  const top = pane.scrollTop;
  frame.style.height = "";
  const height = doc.documentElement.scrollHeight;
  if (height > frame.clientHeight) frame.style.height = Math.min(20_000, height) + "px";
  pane.scrollTop = top;
}

export function revealArtifactSelection(range: Range) {
  const start = range.startContainer.parentElement;
  if (!start?.closest("details:not([open])")) return;
  for (let ancestor: Element | null = start; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor.localName === "details") ancestor.setAttribute("open", "");
  }
  // The native toggle event arrives after navigation. Measure before scrolling.
  const frame = start.ownerDocument.defaultView?.frameElement;
  if (frame instanceof HTMLIFrameElement) sizeArtifactFrame(frame, start.ownerDocument);
}

export function useArtifactTextRoot(surface: HTMLElement | null) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!(surface instanceof HTMLIFrameElement)) return;
    const detach = subscribeFrameNavigation(surface, (doc) => {
      if (doc.URL === "about:blank" || !doc.body || doc.readyState !== "complete") return;
      doc.body.setAttribute("data-pane-find-text", "");
      setBody(doc.body);
    });
    return () => {
      detach();
      setBody(null);
    };
  }, [surface]);
  useLayoutEffect(() => {
    if (!body || !(surface instanceof HTMLIFrameElement)) return;
    const doc = body.ownerDocument;
    const pane = surface.closest(".document-pane");
    if (!pane) return;
    const resize = () => sizeArtifactFrame(surface, doc);
    let width = pane.clientWidth;
    let height = pane.clientHeight;
    const observer = new ResizeObserver(() => {
      if (width === pane.clientWidth && height === pane.clientHeight) return;
      width = pane.clientWidth;
      height = pane.clientHeight;
      resize();
    });
    observer.observe(pane);
    resize();
    doc.addEventListener("toggle", resize, true);
    doc.addEventListener("keydown", relayPreviewShortcut);
    return () => {
      observer.disconnect();
      doc.removeEventListener("toggle", resize, true);
      doc.removeEventListener("keydown", relayPreviewShortcut);
    };
  }, [surface, body]);
  return surface instanceof HTMLIFrameElement ? body : surface;
}
