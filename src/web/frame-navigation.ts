export interface FrameNavigationTarget<Document> {
  readonly contentDocument: Document | null;
  addEventListener(type: "load", listener: () => void): void;
  removeEventListener(type: "load", listener: () => void): void;
}

/** A navigation request scrolls until that request id has been applied. Later layout does not. */
export function shouldScrollPreviewNavigation(
  appliedRequestId: number | null,
  requestId: number | null,
): boolean {
  return requestId !== null && requestId !== appliedRequestId;
}

/**
 * Apply navigation when the frame document exists, and again when it finishes loading.
 * A line requested while the frame is still empty must not be dropped.
 */
export function subscribeFrameNavigation<Document>(
  frame: FrameNavigationTarget<Document>,
  apply: (document: Document) => void,
): () => void {
  const onReady = (): void => {
    const document = frame.contentDocument;
    if (document) apply(document);
  };
  onReady();
  frame.addEventListener("load", onReady);
  return () => frame.removeEventListener("load", onReady);
}

export function relayPreviewShortcut(event: KeyboardEvent): void {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  const isPaneFind = key === "f" && !event.shiftKey;
  const isQuickOpen = key === "p" && !event.shiftKey;
  const isFullTextSearch = key === "f" && event.shiftKey;
  if (!isPaneFind && !isQuickOpen && !isFullTextSearch) return;
  const relayed = new KeyboardEvent("keydown", {
    key: event.key,
    code: event.code,
    location: event.location,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    repeat: event.repeat,
    bubbles: true,
    cancelable: true,
  });
  if (!window.document.dispatchEvent(relayed)) event.preventDefault();
}
