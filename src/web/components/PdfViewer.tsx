import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  getDocument,
  GlobalWorkerOptions,
  PasswordException,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PdfPositions } from "../pdf-positions.js";
import "../styles/github-artifact-preview.css";

GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfViewer({ blob, positionKey }: { blob: Blob; positionKey: string }) {
  const [result, setResult] = useState<
    { blob: Blob; pdf: PDFDocumentProxy } | { blob: Blob; error: string } | null
  >(null);

  useEffect(() => {
    let disposed = false;
    let task: PDFDocumentLoadingTask | undefined;
    async function load() {
      const data = await blob.arrayBuffer();
      if (disposed) return;
      const base = new URL("/pdfjs/", window.location.origin).href;
      task = getDocument({
        data,
        cMapUrl: base + "cmaps/",
        cMapPacked: true,
        standardFontDataUrl: base + "standard_fonts/",
        wasmUrl: base + "wasm/",
        useWorkerFetch: true,
        useSystemFonts: true,
        // Load the packaged JS image decoders without allowing dynamic code in the viewer CSP.
        useWasm: false,
        maxImageSize: 16_000_000,
        stopAtErrors: true,
      });
      const pdf = await task.promise;
      if (!pdf.numPages) throw new Error("Empty PDF");
      if (!disposed) setResult({ blob, pdf });
    }
    void load().catch((reason: unknown) => {
      if (!disposed)
        setResult({
          blob,
          error:
            reason instanceof PasswordException
              ? "パスワードで保護されたPDFは表示できません。"
              : "PDFを読み取れませんでした。",
        });
    });
    return () => {
      disposed = true;
      void task?.destroy();
    };
  }, [blob]);

  if (result?.blob !== blob) return <span role="status">PDFを読み込んでいます…</span>;
  if ("error" in result) return <span role="alert">{result.error}</span>;
  return <PdfPages key={positionKey} pdf={result.pdf} positionKey={positionKey} />;
}

const gap = 12;

// A page's natural height is only known once PDF.js has opened it. Use the
// first page as the estimate for untouched pages, retaining no canvas for them.
function pageLayout(count: number, width: number, ratios: Map<number, number>) {
  const estimate = ratios.get(0) ?? Math.SQRT2;
  // Avoid allocating a slot for every page in an untrusted PDF page tree.
  const differences = Array.from(ratios).filter(([, ratio]) => ratio !== estimate);
  function top(index: number) {
    let offset = index * (width * estimate + gap);
    for (const [page, ratio] of differences) {
      if (page < index) offset += width * (ratio - estimate);
    }
    return offset;
  }
  function indexAt(y: number) {
    let low = 0;
    let high = count;
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (top(mid) <= y) low = mid;
      else high = mid;
    }
    return low;
  }
  return {
    indexAt,
    top,
    height: (index: number) => width * (ratios.get(index) ?? estimate),
    total: top(count) - gap,
  };
}

function PdfPages({ pdf, positionKey }: { pdf: PDFDocumentProxy; positionKey: string }) {
  const sheet = useRef<HTMLSpanElement>(null);
  const positions = useContext(PdfPositions);
  const [initial] = useState(() => positions?.get(positionKey));
  const [zoom, setZoom] = useState(initial?.zoom ?? 100);
  // Seed the saved page's height before the browser can clamp its scroll offset
  // against the shorter estimate used for pages that haven't been opened yet.
  const [ratios, setRatios] = useState(
    () => new Map<number, number>(initial ? [[initial.index, initial.ratio]] : []),
  );
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [scrollTop, setScrollTop] = useState(0);
  const [requestedPage, setRequestedPage] = useState<number | null>(null);
  const width = (size.width * zoom) / 100;
  // Render at 2x in steps, avoiding a new bitmap for every pixel of a pane resize.
  const rasterWidth = Math.min(2048, Math.ceil((2 * width) / 128) * 128);
  const layout = useMemo(() => pageLayout(pdf.numPages, width, ratios), [pdf, width, ratios]);
  const previous = useRef(layout);
  const remember = useCallback(
    (viewport: HTMLSpanElement) => {
      if (!positions || !width) return;
      const index = layout.indexAt(viewport.scrollTop);
      positions.set(positionKey, {
        index,
        ratio: layout.height(index) / width,
        fraction: (viewport.scrollTop - layout.top(index)) / layout.height(index),
        left: viewport.scrollLeft,
        zoom,
      });
    },
    [layout, positionKey, positions, width, zoom],
  );

  useLayoutEffect(() => {
    const viewport = sheet.current!;
    const measure = () => setSize({ width: viewport.clientWidth, height: viewport.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    measure();
    return () => observer.disconnect();
  }, []);

  // Keep the same page and position when zooming, resizing the pane, or
  // discovering a different page size above the viewport.
  useLayoutEffect(() => {
    const viewport = sheet.current!;
    const old = previous.current;
    if (initial && old.height(0) === 0 && layout.height(0) > 0) {
      const index = Math.min(initial.index, pdf.numPages - 1);
      viewport.scrollTop = layout.top(index) + initial.fraction * layout.height(index);
      viewport.scrollLeft = initial.left;
      setScrollTop(viewport.scrollTop);
    } else if (old !== layout && old.height(0) > 0) {
      const index = old.indexAt(scrollTop);
      const fraction = (scrollTop - old.top(index)) / old.height(index);
      viewport.scrollTop =
        requestedPage === null
          ? layout.top(index) + fraction * layout.height(index)
          : layout.top(requestedPage);
      setScrollTop(viewport.scrollTop);
    }
    previous.current = layout;
    remember(viewport);
  }, [initial, layout, pdf.numPages, remember, scrollTop, requestedPage]);

  const measurePage = useCallback((index: number, ratio: number) => {
    setRatios((current) =>
      current.get(index) === ratio ? current : new Map(current).set(index, ratio),
    );
  }, []);
  const navigate = (index: number) => {
    const viewport = sheet.current!;
    viewport.scrollTop = layout.top(index);
    setScrollTop(viewport.scrollTop);
    setRequestedPage(index);
  };
  const bottom = scrollTop + size.height;
  const current =
    requestedPage ??
    (scrollTop <= 0
      ? 0
      : bottom >= layout.total - 1
        ? pdf.numPages - 1
        : layout.indexAt(scrollTop + size.height / 3));
  const first = Math.max(0, layout.indexAt(scrollTop) - 1);
  const last = Math.min(pdf.numPages - 1, layout.indexAt(bottom) + 1);
  return (
    <span className="github-artifact-pdf" data-pane-find-ignore>
      <span role="group" aria-label="PDFの操作">
        <button
          type="button"
          aria-label="前のページ"
          disabled={current <= 0}
          onClick={() => navigate(current - 1)}
        >
          ‹
        </button>
        <span aria-live="polite">
          {current + 1} / {pdf.numPages}
        </span>
        <button
          type="button"
          aria-label="次のページ"
          disabled={current >= pdf.numPages - 1}
          onClick={() => navigate(current + 1)}
        >
          ›
        </button>
        <button
          type="button"
          aria-label="縮小"
          disabled={zoom <= 50}
          onClick={() => setZoom(zoom - 25)}
        >
          −
        </button>
        <span>{zoom}%</span>
        <button
          type="button"
          aria-label="拡大"
          disabled={zoom >= 250}
          onClick={() => setZoom(zoom + 25)}
        >
          ＋
        </button>
      </span>
      <span
        className="github-artifact-pdf-sheet"
        role="region"
        aria-label="PDFのページ"
        tabIndex={0}
        ref={sheet}
        onScroll={(event) => {
          remember(event.currentTarget);
          const top = event.currentTarget.scrollTop;
          if (top !== scrollTop) {
            setRequestedPage(null);
            setScrollTop(top);
          }
        }}
      >
        <span className="github-artifact-pdf-pages" style={{ width, height: layout.total }}>
          {width > 0 &&
            Array.from({ length: last - first + 1 }, (_, offset) => {
              const index = first + offset;
              return (
                <span
                  className="github-artifact-pdf-page"
                  data-pdf-page={index + 1}
                  key={index}
                  style={{ top: layout.top(index), height: layout.height(index) }}
                >
                  <PdfPage
                    key={rasterWidth}
                    pdf={pdf}
                    index={index}
                    rasterWidth={rasterWidth}
                    onMeasure={measurePage}
                  />
                </span>
              );
            })}
        </span>
      </span>
    </span>
  );
}

function PdfPage({
  pdf,
  index,
  rasterWidth,
  onMeasure,
}: {
  pdf: PDFDocumentProxy;
  index: number;
  rasterWidth: number;
  onMeasure: (index: number, ratio: number) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | { error: string }>("loading");
  useEffect(() => {
    const target = canvas.current!;
    let disposed = false;
    let page: PDFPageProxy | undefined;
    let renderTask: RenderTask | undefined;
    async function render() {
      page = await pdf.getPage(index + 1);
      if (disposed) return;
      const size = page.getViewport({ scale: 1 });
      const ratio = size.height / size.width;
      if (!Number.isFinite(ratio) || ratio <= 0) throw new Error("Invalid PDF page size");
      onMeasure(index, ratio);
      const viewport = page.getViewport({
        scale: Math.min(rasterWidth / size.width, 3072 / size.height),
      });
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      renderTask = page.render({ canvas: target, viewport });
      await renderTask.promise;
      if (!disposed) setStatus("ready");
    }
    void render().catch((reason: unknown) => {
      if (disposed) return;
      const message = reason instanceof Error ? reason.message : "";
      if (message.includes("Image exceeded maximum allowed size")) {
        setStatus({ error: "1,600万画素を超える画像があるため、このページを表示できません。" });
      } else if (message.includes("Missing CJK fallback glyph")) {
        setStatus({
          error: "文字を描画できません。端末に対応するフォントをインストールしてください。",
        });
      } else {
        setStatus({ error: "ページを正しく描画できませんでした。" });
      }
    });
    return () => {
      disposed = true;
      renderTask?.cancel();
      page?.cleanup();
      target.width = target.height = 0;
    };
  }, [pdf, index, rasterWidth, onMeasure]);

  return (
    <>
      {status === "loading" && <span role="status">描画中…</span>}
      {typeof status === "object" && (
        <span role="alert">
          {index + 1}ページ目 {status.error}
        </span>
      )}
      <canvas
        ref={canvas}
        hidden={status !== "ready"}
        role="img"
        aria-label={`PDF ${index + 1}ページ目`}
      />
    </>
  );
}
