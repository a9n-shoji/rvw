import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { GitHubArtifactSelection, ReviewComment } from "../../src/domain/models.js";
import { CommentThread } from "../../src/web/components/CommentThread.js";

function renderThread(
  variant: "inline" | "sidebar",
  selection?: GitHubArtifactSelection,
  outdated = false,
) {
  const timestamp = "2026-12-21T01:00:00Z";
  const comment: ReviewComment = {
    id: "c1",
    ref: "rvw://comment/c1",
    pullRequestId: "pr",
    createdHeadOid: "a".repeat(40),
    resolvedAt: null,
    createdAt: timestamp,
    updatedAt: timestamp,
    posts: [],
    target: {
      kind: "github-artifact",
      artifactId: "pr-3",
      artifactName: "Build report",
      sourceDocumentHash: "1".repeat(64),
      ...(selection && { selection }),
    },
  };
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <CommentThread
        comment={comment}
        variant={variant}
        themePreference="system"
        placement={{ outdated, path: null, range: null }}
        onOpenTarget={() => {}}
      />
    </QueryClientProvider>,
  );
}

test("distinguishes selected preview text from whole-artifact comments", () => {
  const html = renderThread("inline", { view: "preview", start: 1, quotedText: "Build passed" });
  expect(html).toContain("プレビューの選択範囲");
  expect(html).toContain("Build passed");
  expect(html).not.toContain("Artifact全体");
  const whole = renderThread("sidebar");
  expect(whole).toContain("Build report · Artifact全体");
  expect(whole).not.toContain("<blockquote");
});

test("keeps the original source selection as plain text after an update", () => {
  const html = renderThread(
    "sidebar",
    {
      view: "source",
      start: 0,
      quotedText: '<img src="/image">\n**raw**',
    },
    true,
  );
  expect(html).toContain("Build report · HTMLソースの選択範囲");
  expect(html).toContain("Outdated");
  expect(html).toContain("&lt;img src=&quot;/image&quot;&gt;\n**raw**");
  expect(html).not.toContain("<img");
  expect(html).toContain("コメント対象を開く");
});
