import type { CommentTarget, GitHubArtifactSelection } from "../../domain/models.js";
import "../styles/artifact-selection-quote.css";

export function artifactCommentScope(selection?: GitHubArtifactSelection): string {
  if (!selection) return "Artifact全体";
  return selection.view === "source" ? "HTMLソースの選択範囲" : "プレビューの選択範囲";
}

export function artifactCommentLabel(target: Extract<CommentTarget, { kind: "github-artifact" }>) {
  return `${target.artifactName} · ${artifactCommentScope(target.selection)}`;
}

export function ArtifactSelectionQuote({ selection }: { selection: GitHubArtifactSelection }) {
  return (
    <blockquote className="artifact-selection-quote" data-pane-find-ignore>
      {selection.quotedText}
    </blockquote>
  );
}
