import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { dataUrlBase64 } from "./workspace-asset-cache";

type PdfjsModule = typeof import("pdfjs-dist");

let pdfjsPromise: Promise<PdfjsModule> | null = null;

/**
 * pdf.js is loaded on first use so boards without PDFs never pay for it. The worker file is
 * served from the shell's own origin; where a worker cannot start, pdf.js falls back to parsing
 * on the main thread with the same module, so rendering never depends on the CSP allowing workers.
 */
export function loadPdfjs(): Promise<PdfjsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const [pdfjs, worker] = await Promise.all([
        import("pdfjs-dist"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
      ]);
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    })();
  }
  return pdfjsPromise;
}

const documents = new Map<string, Promise<PDFDocumentProxy>>();

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** One parsed document per data URL, shared by every card and viewer showing it. */
export function openPdfDocument(dataUrl: string): Promise<PDFDocumentProxy> {
  const existing = documents.get(dataUrl);
  if (existing) return existing;
  const opened = loadPdfjs().then(
    (pdfjs) =>
      pdfjs.getDocument({
        data: base64ToBytes(dataUrlBase64(dataUrl)),
        disableAutoFetch: true,
      }).promise,
  );
  documents.set(dataUrl, opened);
  opened.catch(() => documents.delete(dataUrl));
  return opened;
}

export interface PdfPageInfo {
  pageCount: number;
  /** Size of the requested page at scale 1 (PDF points). */
  width: number;
  height: number;
}

export function PdfPage({
  dataUrl,
  page,
  width,
  className,
  onInfo,
  onError,
}: {
  dataUrl: string;
  page: number;
  /** CSS pixel width to render at; the canvas is rasterised for the device pixel ratio. */
  width: number;
  className?: string;
  onInfo?: (info: PdfPageInfo) => void;
  onError?: (message: string) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  const targetWidth = Math.max(32, Math.round(width));
  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel(): void } | null = null;
    (async () => {
      try {
        const pdf = await openPdfDocument(dataUrl);
        const pageNumber = Math.min(Math.max(1, Math.floor(page)), pdf.numPages);
        const pdfPage = await pdf.getPage(pageNumber);
        if (cancelled) return;
        const base = pdfPage.getViewport({ scale: 1 });
        onInfo?.({ pageCount: pdf.numPages, width: base.width, height: base.height });
        setRatio(base.height / base.width);
        const canvas = canvasRef.current;
        if (!canvas) return;
        const pixelRatio = Math.min(3, window.devicePixelRatio || 1);
        const scale = (targetWidth / base.width) * pixelRatio;
        const viewport = pdfPage.getViewport({ scale });
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const task = pdfPage.render({ canvas, viewport });
        renderTask = task;
        await task.promise;
      } catch (error) {
        if (cancelled || (error as { name?: string })?.name === "RenderingCancelledException")
          return;
        onError?.("This PDF could not be rendered.");
      }
    })();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [dataUrl, page, targetWidth, onInfo, onError]);
  return (
    <canvas
      ref={canvasRef}
      className={className}
      aria-label={`PDF page ${page}`}
      style={{
        width: "100%",
        height: ratio ? undefined : "100%",
        aspectRatio: ratio ? `1 / ${ratio}` : undefined,
        display: "block",
      }}
    />
  );
}
