import { useQuery } from "@tanstack/react-query";
import type { fromHtml } from "hast-util-from-html";
import { defaultSchema } from "hast-util-sanitize";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState, memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import type { GitHubArtifactDetail } from "../../domain/models.js";
import { canonicalArtifactAttachmentUrl } from "../../shared/image-assets.js";
import { fetchArtifactAttachment } from "../api.js";
import { githubArtifactHtml } from "../github-artifact-html.js";
import { MarkdownImagePlaceholder } from "./MarkdownImagePlaceholder.js";
import { PreviewMarkdownTable } from "./MarkdownTable.js";
import "../styles/github-artifact-preview.css";

const PdfViewer = lazy(() => import("./PdfViewer.js"));

interface TextReview {
  showSource: boolean;
  setSurface: (element: HTMLElement | "unavailable" | null) => void;
}

function HtmlReport({ source, review }: { source: string; review?: TextReview | undefined }) {
  const [nestedSource, setNestedSource] = useState(false);
  const showSource = review?.showSource ?? nestedSource;
  const html = useMemo(() => {
    try {
      return githubArtifactHtml(source);
    } catch {
      return null;
    }
  }, [source]);

  return (
    <span className={`github-artifact-html${review ? " github-artifact-html--standalone" : ""}`}>
      {!html && (
        <span className="github-artifact-note" role="alert">
          HTMLをプレビューできません。
        </span>
      )}
      {html && !review && (
        <span className="github-artifact-html-toolbar" data-pane-find-ignore>
          <span className="github-artifact-note">
            静的プレビュー · スクリプトと外部リソースは無効です
          </span>
          <button
            type="button"
            className="github-artifact-load"
            aria-pressed={showSource}
            onClick={() => setNestedSource(!showSource)}
          >
            {showSource ? "プレビューに戻る" : "HTMLソース"}
          </button>
        </span>
      )}
      {html && !showSource ? (
        <iframe
          ref={review?.setSurface}
          title="HTMLプレビュー"
          sandbox={review ? "allow-same-origin" : ""}
          referrerPolicy="no-referrer"
          data-pane-find-child-document={review ? true : undefined}
          srcDoc={html}
        />
      ) : (
        <code
          ref={review?.setSurface}
          className="github-artifact-source"
          data-artifact-source
          data-has-preview={html ? true : undefined}
          data-pane-find-text
        >
          {source}
        </code>
      )}
    </span>
  );
}

function Media({ blob, label }: { blob: Blob; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // A same-origin blob opened as an SVG document could run script in the viewer's origin.
    if (blob.type.startsWith("image/svg+xml")) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") setSrc(reader.result);
      };
      reader.onerror = () => setFailed(true);
      reader.readAsDataURL(blob);
      return () => reader.abort();
    }
    const url = URL.createObjectURL(blob);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  if (failed) return <span role="alert">{label}をこのブラウザーで表示できません。</span>;
  if (!src) return null;
  const props = { src, onError: () => setFailed(true), className: "github-artifact-media" };
  if (blob.type.startsWith("image/")) return <img {...props} alt={label} />;
  if (blob.type.startsWith("video/"))
    return <video {...props} controls playsInline aria-label={label} />;
  return <audio {...props} controls aria-label={label} />;
}

interface AttachmentScope {
  pullRequestId: string;
  artifactId: string;
  hash: string;
}

function Attachment({
  scope,
  url,
  label,
  auto,
  standalone = false,
  review,
}: {
  scope: AttachmentScope;
  url: string;
  label: string;
  auto: boolean;
  standalone?: boolean;
  review?: TextReview | undefined;
}) {
  const [enabled, setEnabled] = useState(auto);
  const query = useQuery({
    queryKey: ["github-artifact-attachment", scope, url],
    queryFn: async ({ signal }) => {
      const blob = await fetchArtifactAttachment(
        scope.pullRequestId,
        scope.artifactId,
        url,
        signal,
      );
      if (blob.type.startsWith("text/")) return { type: blob.type, text: await blob.text() };
      return { type: blob.type, blob };
    },
    enabled,
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
  const unavailable = query.isError || (query.data && query.data.text === undefined);
  useLayoutEffect(() => {
    if (!unavailable || !review) return;
    review.setSurface("unavailable");
    return () => review.setSurface(null);
  }, [review, unavailable]);
  if (!enabled)
    return (
      <button
        type="button"
        className="github-artifact-load"
        data-pane-find-ignore
        onClick={() => setEnabled(true)}
      >
        {label}を表示
      </button>
    );
  if (query.isError) {
    return (
      <span role="alert">
        {label} · {query.error.message}{" "}
        <button type="button" className="github-artifact-load" onClick={() => void query.refetch()}>
          再試行
        </button>
      </span>
    );
  }
  if (!query.data) return <span role="status">{label}を読み込んでいます…</span>;
  const { type, blob, text } = query.data;
  if (blob && type === "application/pdf") {
    return (
      <Suspense fallback={<span role="status">PDFを読み込んでいます…</span>}>
        <PdfViewer blob={blob} positionKey={JSON.stringify([scope.artifactId, scope.hash, url])} />
      </Suspense>
    );
  }
  if (blob && /^(image|video|audio)\//u.test(type)) return <Media blob={blob} label={label} />;
  if (text !== undefined) {
    if (type.startsWith("text/html")) return <HtmlReport source={text} review={review} />;
    if (standalone && type.startsWith("text/markdown"))
      return <MarkdownReport body={text} review={review} />;
    return (
      <code ref={review?.setSurface} className="github-artifact-source" data-pane-find-text>
        {text}
      </code>
    );
  }
  return <span role="alert">このファイル形式はプレビューに対応していません。</span>;
}

// Keep the GFM allowlist but prevent <picture> from bypassing the attachment loader via srcset.
const markdownSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []).filter((tag) => tag !== "source"), "video", "audio"],
  attributes: { ...defaultSchema.attributes, video: ["src"], audio: ["src"] },
};

function markAttachments() {
  return (tree: ReturnType<typeof fromHtml>) => {
    const nodes = tree.children.slice().reverse();
    let count = 0;
    while (nodes.length) {
      const node = nodes.pop();
      if (node?.type !== "element") continue;
      const { href, src } = node.properties;
      const value = node.tagName === "a" ? href : src;
      const url = canonicalArtifactAttachmentUrl(typeof value === "string" ? value : undefined);
      if (url) {
        const label = node.children[0];
        node.tagName = "img";
        node.properties = {
          src: url,
          alt:
            node.properties.alt ||
            (label?.type === "text" && label.value !== url ? label.value : "添付ファイル"),
          dataAutoLoad: ++count <= 3,
        };
        node.children = [];
      } else {
        for (const child of node.children.slice().reverse()) nodes.push(child);
      }
    }
  };
}

function MarkdownReport({
  body,
  scope,
  review,
}: {
  body: string;
  scope?: AttachmentScope;
  review?: TextReview | undefined;
}) {
  const components = useMemo<Components>(
    () => ({
      table: PreviewMarkdownTable,
      a: ({ href, children }) =>
        href && /^https?:\/\//iu.test(href) ? (
          <a href={href} rel="noopener noreferrer" target="_blank">
            {children}
          </a>
        ) : (
          <span>{children}</span>
        ),
      img: ({ src, alt, title, node }) => {
        const url = canonicalArtifactAttachmentUrl(src);
        return url && scope ? (
          <span data-artifact-attachment>
            <Attachment
              scope={scope}
              url={url}
              label={alt || "添付ファイル"}
              auto={node?.properties.dataAutoLoad === true}
            />
          </span>
        ) : (
          <MarkdownImagePlaceholder alt={alt} title={title} sourceAttributes={{}} />
        );
      },
      video: () => <span>外部動画は読み込みません。</span>,
      audio: () => <span>外部音声は読み込みません。</span>,
    }),
    [scope],
  );

  return (
    <article
      ref={review?.setSurface}
      className="markdown-preview github-artifact-markdown"
      data-pane-find-text
    >
      <ReactMarkdown
        rehypePlugins={[
          rehypeRaw,
          [rehypeSanitize, markdownSchema],
          // Uploaded Markdown cannot authorize more downloads. Preserve its links as links.
          ...(scope ? [markAttachments] : []),
        ]}
        remarkPlugins={[remarkGfm, remarkBreaks]}
        components={components}
      >
        {body}
      </ReactMarkdown>
    </article>
  );
}

export const GitHubArtifactPreview = memo(function GitHubArtifactPreview({
  artifact,
  pullRequestId,
  review,
}: {
  review?: TextReview;
  artifact: GitHubArtifactDetail;
  pullRequestId: string;
}) {
  const { body, type, id, hash } = artifact;
  const scope = useMemo(() => ({ pullRequestId, artifactId: id, hash }), [pullRequestId, id, hash]);
  if (type === "embedded_html") return <HtmlReport source={body} review={review} />;
  if (type === "generic") return <MarkdownReport scope={scope} body={body} review={review} />;
  if (type === "attachment") {
    const url = canonicalArtifactAttachmentUrl(body);
    if (!url) return <span role="alert">添付ファイルのURLが不正です。</span>;
    return (
      <Attachment scope={scope} url={url} label={artifact.name} auto standalone review={review} />
    );
  }
  return (
    <>
      <span className="github-artifact-note">
        未対応の形式（{type}）をテキストで表示しています。
      </span>
      <code ref={review?.setSurface} className="github-artifact-source" data-pane-find-text>
        {body}
      </code>
    </>
  );
});
