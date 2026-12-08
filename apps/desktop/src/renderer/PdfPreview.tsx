import { useI18n } from "./i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FileWarning } from "lucide-react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

export function PdfPreview({
  url,
  pageCount,
  page,
  fitWidth = false,
  duplex = false,
  renderedPage,
  onLoadingChange,
}: {
  url: string;
  pageCount: number;
  page: number;
  fitWidth?: boolean;
  duplex?: boolean;
  renderedPage?: number;
  onLoadingChange?: (loading: boolean) => void;
}) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [zoomPixelWidth, setZoomPixelWidth] = useState(0);
  const renderGeneration = useRef(0);
  const [renderedSheet, setRenderedSheet] = useState<{
    page: number;
    pageCount: number;
  } | null>(null);
  const [error, setError] = useState(false),
    [loading, setLoading] = useState(true);
  const [loadedDocument, setLoadedDocument] = useState<{
    url: string;
    pdf: PDFDocumentProxy;
  } | null>(null);
  const pdfPageNumber =
    renderedPage === undefined ? Math.max(1, Math.min(pageCount, page)) : 1;
  const sheetPage = renderedPage ?? page;
  useEffect(() => {
    const area = viewportRef.current;
    if (!fitWidth || !area) {
      setZoomPixelWidth(0);
      return;
    }
    const measure = () =>
      setZoomPixelWidth(Math.ceil(area.clientWidth * window.devicePixelRatio));
    measure();
    // CSS scales the current sheet throughout a sidebar slide. Rasterize the
    // PDF at the final width once instead of cancelling a render every frame.
    let resizeTimer: ReturnType<typeof setTimeout>;
    const observer = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(measure, 100);
    });
    observer.observe(area);
    return () => {
      clearTimeout(resizeTimer);
      observer.disconnect();
    };
  }, [fitWidth]);
  useLayoutEffect(() => {
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
  }, [renderedSheet?.page, fitWidth]);
  useEffect(() => onLoadingChange?.(loading), [loading, onLoadingChange]);
  useEffect(() => () => onLoadingChange?.(false), [onLoadingChange]);
  useEffect(() => {
    let disposed = false;
    let destroy: (() => void) | undefined;
    setLoading(true);
    setError(false);
    setLoadedDocument(null);
    void (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
        if (disposed) return;
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        const task = pdfjs.getDocument({ url });
        destroy = () => {
          void Promise.resolve(task.destroy()).catch(() => {});
        };
        const loaded = await task.promise;
        if (!disposed) setLoadedDocument({ url, pdf: loaded });
      } catch {
        if (!disposed) {
          setError(true);
          setLoading(false);
        }
      }
    })();
    return () => {
      disposed = true;
      destroy?.();
    };
  }, [url]);
  useEffect(() => {
    if (!loadedDocument || loadedDocument.url !== url) return;
    const version = ++renderGeneration.current;
    let render: RenderTask | undefined;
    let completed = false;
    setLoading(true);
    setError(false);
    void (async () => {
      try {
        const pdfPage = await loadedDocument.pdf.getPage(pdfPageNumber);
        if (version !== renderGeneration.current || !canvas.current) return;
        const target = canvas.current.ownerDocument.createElement("canvas");
        const unscaled = pdfPage.getViewport({ scale: 1 });
        const fitScale = Math.min(2, 1200 / unscaled.width);
        // Keep fine text sharp at the viewing width, within a bounded canvas size.
        const zoomScale = Math.min(
          zoomPixelWidth / unscaled.width,
          4096 / Math.max(unscaled.width, unscaled.height),
        );
        const viewport = pdfPage.getViewport({
          scale: Math.max(fitScale, zoomScale),
        });
        // PDF.js owns this fresh target; its cancellation or document cleanup
        // must never touch either the current sheet or a later render target.
        target.width = viewport.width;
        target.height = viewport.height;
        render = pdfPage.render({ canvas: target, viewport });
        await render.promise;
        completed = true;
        if (version === renderGeneration.current && canvas.current) {
          const presentation = canvas.current;
          const context = presentation.getContext("2d");
          if (!context) throw new Error("Canvas2D is unavailable");
          presentation.width = target.width;
          presentation.height = target.height;
          context.drawImage(target, 0, 0);
          setRenderedSheet({ page: sheetPage, pageCount });
          setLoading(false);
        }
      } catch {
        if (version === renderGeneration.current) {
          setError(true);
          setLoading(false);
        }
      }
    })();
    return () => {
      if (renderGeneration.current === version) renderGeneration.current++;
      if (!completed) render?.cancel?.();
    };
  }, [
    loadedDocument,
    url,
    pdfPageNumber,
    sheetPage,
    pageCount,
    zoomPixelWidth,
  ]);
  return (
    <div className="pdf-preview">
      <div
        className={`pdf-canvas-area${fitWidth ? " fit-width" : ""}`}
        ref={viewportRef}
        tabIndex={fitWidth ? 0 : undefined}
        role={fitWidth ? "region" : undefined}
        aria-label={fitWidth ? t("Увеличенный лист") : undefined}
      >
        {error && (
          <div className="empty-small" role="alert">
            <FileWarning size={28} />
            <p>{t("Не удалось показать лист.")}</p>
            <span>{t("Обновите предпросмотр и попробуйте ещё раз.")}</span>
          </div>
        )}
        <canvas
          ref={canvas}
          role={!error && renderedSheet ? "img" : undefined}
          aria-hidden={error || !renderedSheet}
          aria-label={
            renderedSheet
              ? t("{unit} печати {page} из {total}", { unit: duplex ? t("Сторона") : t("Лист"), page: renderedSheet.page, total: renderedSheet.pageCount })
              : undefined
          }
          style={{ display: !error && renderedSheet ? "block" : "none" }}
        />
      </div>
    </div>
  );
}
