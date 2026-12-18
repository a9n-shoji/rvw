import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import type { DocumentRef } from "../../domain/models.js";
import { isSupportedImagePath } from "../../shared/image-assets.js";
import { fetchRepositoryPdf } from "../api.js";
import { markdownAssetUrl } from "../markdown-links.js";

const PdfViewer = lazy(() => import("./PdfViewer.js"));
type RepositoryFile = Extract<DocumentRef, { kind: "repository-file" }>;

interface RepositoryAssetSide {
  label: "変更前" | "変更後" | "全文";
  source: RepositoryFile | null;
  action?: ReactNode;
  comments?: ReactNode;
}

function isPdfPath(path: string) {
  return path.toLowerCase().endsWith(".pdf");
}

export function isRepositoryAssetPath(path: string) {
  return isPdfPath(path) || isSupportedImagePath(path);
}

function RepositoryPdf({ source }: { source: RepositoryFile }) {
  const query = useQuery({
    queryKey: ["repository-pdf", source],
    queryFn: ({ signal }) => fetchRepositoryPdf(source, signal),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  if (query.isError) {
    return (
      <div className="repository-image-empty" role="alert">
        {query.error.message}
        <button type="button" onClick={() => void query.refetch()}>
          再試行
        </button>
      </div>
    );
  }
  const loading = <span role="status">PDFを読み込んでいます…</span>;
  if (!query.data) return loading;
  return (
    <Suspense fallback={loading}>
      <PdfViewer blob={query.data} positionKey={JSON.stringify([source.sourceOid, source.path])} />
    </Suspense>
  );
}

type ImageLoadState = "checking" | "loading" | "loaded" | "error" | "too-large" | "unsupported";

function RepositoryImageAsset({ sourceUrl, label }: { sourceUrl: string; label: string }) {
  const [state, setState] = useState<ImageLoadState>("checking");

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setState("checking");
    void fetch(sourceUrl, { method: "HEAD", signal: controller.signal })
      .then((response) => {
        if (!current) return;
        if (response.status === 413) setState("too-large");
        else if (response.status === 415) setState("unsupported");
        else if (!response.ok) setState("error");
        else setState("loading");
      })
      .catch(() => {
        if (current && !controller.signal.aborted) setState("error");
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [sourceUrl]);

  const errorMessage =
    state === "too-large"
      ? "5 MiBを超えるため画像を表示できません。"
      : state === "unsupported"
        ? "画像形式が未対応か、内容が破損しています。"
        : state === "error"
          ? "画像を読み込めませんでした。"
          : null;

  return (
    <div className="repository-image-asset">
      {state === "checking" && <div className="repository-image-status">画像を確認しています…</div>}
      {state === "loading" && (
        <div className="repository-image-status">画像を読み込んでいます…</div>
      )}
      {errorMessage && (
        <div className="repository-image-status repository-image-status--error" role="alert">
          {errorMessage}
        </div>
      )}
      {(state === "loading" || state === "loaded") && (
        <img
          src={sourceUrl}
          alt={label}
          onLoad={() => setState("loaded")}
          onError={() => setState("error")}
        />
      )}
    </div>
  );
}

function RepositoryAssetPane({ side, kind }: { side: RepositoryAssetSide; kind: "画像" | "PDF" }) {
  const { source, label } = side;
  return (
    <section className="repository-image-pane" aria-label={label}>
      <header>
        <strong>{label}</strong>
        <code>{source?.path ?? "—"}</code>
        {side.action}
      </header>
      {source && isPdfPath(source.path) ? (
        <RepositoryPdf key={JSON.stringify(source)} source={source} />
      ) : source && isSupportedImagePath(source.path) ? (
        <RepositoryImageAsset
          sourceUrl={markdownAssetUrl(source.pullRequestId, source.sourceOid, source.path)}
          label={`${label}: ${source.path}`}
        />
      ) : (
        <div className="repository-image-empty">
          {source ? `${label}は対応${kind}ではありません。` : `${label}の${kind}はありません。`}
        </div>
      )}
      {side.comments}
    </section>
  );
}

export function RepositoryAssetViewer({
  oldSide,
  newSide,
}: {
  oldSide: RepositoryAssetSide | null;
  newSide: RepositoryAssetSide;
}) {
  const kind = [oldSide, newSide].some((side) => side?.source && isPdfPath(side.source.path))
    ? "PDF"
    : "画像";
  return (
    <div
      className={`repository-image-viewer repository-image-viewer--${oldSide ? "split" : "full"}`}
    >
      <div className="repository-image-grid">
        {oldSide && <RepositoryAssetPane side={oldSide} kind={kind} />}
        <RepositoryAssetPane side={newSide} kind={kind} />
      </div>
    </div>
  );
}
