import { useState } from "react";
import type { GitHubArtifactSummary } from "../../domain/models.js";

export function ArtifactIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinejoin="round"
    >
      <path d="m8 1 6.5 3.5v7L8 15l-6.5-3.5v-7L8 1ZM1.5 4.5 8 8l6.5-3.5M8 8v7M5 2.6l6.5 3.5v3" />
    </svg>
  );
}

export function GitHubArtifactTree({
  artifacts,
  activeId,
  pending,
  error,
  onRetry,
  onOpen,
}: {
  artifacts: GitHubArtifactSummary[];
  activeId: string | null;
  pending: boolean;
  error: Error | null;
  onRetry: () => void;
  onOpen: (artifact: GitHubArtifactSummary, right: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!artifacts.length && !error) return null;
  return (
    <>
      <button
        type="button"
        className="file-tree-row review-tree-item"
        aria-expanded={expanded}
        aria-label={`Artifacts ${artifacts.length}${error ? " 取得失敗" : ""}`}
        onClick={() => setExpanded(!expanded)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setExpanded(false);
        }}
        title={error?.message ?? "GitHubのPR Artifactsと本文の添付ファイル"}
      >
        <span className="directory-chevron" aria-hidden="true">
          {expanded ? "▾" : "▸"}
        </span>
        <span className="file-tree-icon-group review-tree-artifact-icon">
          <ArtifactIcon />
        </span>
        <span className="file-tree-label">Artifacts</span>
        <span className="review-tree-count">{pending ? "…" : error ? "!" : artifacts.length}</span>
      </button>
      {expanded && (
        <div className="review-tree-artifact-list">
          {error && (
            <div className="artifact-fetch-error" role="status">
              {error.message}{" "}
              {artifacts.some((item) => item.number !== null) &&
                "保存済みのレポートを表示しています。"}
              <button type="button" className="button--quiet" disabled={pending} onClick={onRetry}>
                再取得
              </button>
            </div>
          )}
          {artifacts.map((artifact) => {
            const kind =
              artifact.type === "embedded_html"
                ? "HTML"
                : artifact.type === "generic"
                  ? "MD"
                  : artifact.number === null
                    ? "添付"
                    : "文書";
            const tooltip = [
              artifact.name,
              artifact.creator && `@${artifact.creator}`,
              artifact.commitOid?.slice(0, 8),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <button
                type="button"
                key={artifact.id}
                className={`file-tree-row review-tree-item${artifact.id === activeId ? " active" : ""}`}
                aria-label={artifact.name}
                title={tooltip}
                onMouseDown={(event) => {
                  if (!event.metaKey && !event.ctrlKey) return;
                  event.preventDefault();
                  onOpen(artifact, true);
                }}
                onClick={(event) => {
                  if (!event.metaKey && !event.ctrlKey) onOpen(artifact, false);
                }}
                onContextMenu={(event) => {
                  if (event.ctrlKey || event.metaKey) event.preventDefault();
                }}
              >
                <span className="directory-chevron" aria-hidden="true" />
                <span className="file-tree-icon-group review-tree-artifact-icon">
                  <ArtifactIcon />
                </span>
                <span className="file-tree-label">{artifact.name}</span>
                <span className="artifact-type">{kind}</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
