import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkspaceFileDocument } from "../shared/contracts";
import { Icon } from "./icon";
import { measureImage, useWorkspaceAsset } from "./workspace-asset-cache";
import { PdfPage, type PdfPageInfo } from "./workspace-pdf";
import "./workspace-viewers.css";

const ZOOM_LEVELS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];

function formatBytes(size: number | undefined): string {
  if (!size) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function ZoomControls({
  zoom,
  fit,
  onZoom,
  onFit,
}: {
  zoom: number;
  fit: boolean;
  onZoom: (zoom: number) => void;
  onFit: () => void;
}) {
  const step = (direction: 1 | -1) => {
    const next =
      direction > 0
        ? (ZOOM_LEVELS.find((level) => level > zoom + 0.001) ?? 4)
        : ([...ZOOM_LEVELS].reverse().find((level) => level < zoom - 0.001) ?? 0.25);
    onZoom(next);
  };
  return (
    <fieldset className="ws-viewer-zoom">
      <legend className="sr-only">Zoom</legend>
      <button type="button" aria-label="Zoom out" onClick={() => step(-1)}>
        <Icon name="minus" />
      </button>
      <span>{fit ? "Fit" : `${Math.round(zoom * 100)}%`}</span>
      <button type="button" aria-label="Zoom in" onClick={() => step(1)}>
        <Icon name="plus" />
      </button>
      <button type="button" aria-pressed={fit} onClick={onFit}>
        <Icon name="fit" /> Fit
      </button>
    </fieldset>
  );
}

export function WorkspaceImageViewer({ document }: { document: WorkspaceFileDocument }) {
  const { asset, error, loading } = useWorkspaceAsset({
    desktopId: document.desktopId,
    path: document.relativePath,
    scope: "desktop",
  });
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(true);
  useEffect(() => {
    if (!asset) return;
    let current = true;
    void measureImage(asset.dataUrl)
      .then((size) => {
        if (current) setNatural(size);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [asset]);
  return (
    <section className="ws-viewer ws-viewer-image" aria-label={`Image ${document.name}`}>
      <header className="ws-viewer-bar">
        <span className="ws-viewer-meta">
          {natural ? `${natural.width} × ${natural.height}` : ""}
          {natural && asset ? " · " : ""}
          {formatBytes(asset?.size ?? document.size)}
          {asset ? ` · ${asset.mime}` : ""}
        </span>
        <ZoomControls
          zoom={zoom}
          fit={fit}
          onZoom={(next) => {
            setZoom(next);
            setFit(false);
          }}
          onFit={() => setFit(true)}
        />
      </header>
      <div className="ws-viewer-stage" data-fit={fit ? "true" : undefined}>
        {asset ? (
          <img
            src={asset.dataUrl}
            alt={document.name}
            draggable={false}
            style={
              fit
                ? undefined
                : {
                    width: natural ? natural.width * zoom : undefined,
                    maxWidth: "none",
                    maxHeight: "none",
                  }
            }
          />
        ) : (
          <p className="ws-viewer-empty">
            {loading ? "Loading image…" : error || "This image could not be opened."}
          </p>
        )}
      </div>
    </section>
  );
}

export function WorkspacePdfViewer({ document }: { document: WorkspaceFileDocument }) {
  const { asset, error, loading } = useWorkspaceAsset({
    desktopId: document.desktopId,
    path: document.relativePath,
    scope: "desktop",
  });
  const [info, setInfo] = useState<PdfPageInfo | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(true);
  const [renderError, setRenderError] = useState("");
  const stage = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState(720);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setStageWidth(Math.max(240, element.clientWidth - 48));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const handleInfo = useCallback((next: PdfPageInfo) => setInfo(next), []);
  const pageCount = info?.pageCount ?? 1;
  const width = fit ? stageWidth : (info?.width ?? 612) * 1.5 * zoom;
  return (
    <section className="ws-viewer ws-viewer-pdf" aria-label={`PDF ${document.name}`}>
      <header className="ws-viewer-bar">
        <fieldset className="ws-viewer-pager">
          <legend className="sr-only">Pages</legend>
          <button
            type="button"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            <Icon name="arrow-left" />
          </button>
          <span>
            Page {page} / {pageCount}
          </span>
          <button
            type="button"
            aria-label="Next page"
            disabled={page >= pageCount}
            onClick={() => setPage(page + 1)}
          >
            <Icon name="arrow-right" />
          </button>
        </fieldset>
        <span className="ws-viewer-meta">{formatBytes(asset?.size ?? document.size)}</span>
        <ZoomControls
          zoom={zoom}
          fit={fit}
          onZoom={(next) => {
            setZoom(next);
            setFit(false);
          }}
          onFit={() => setFit(true)}
        />
      </header>
      <div className="ws-viewer-stage" ref={stage}>
        {asset && !renderError ? (
          <div className="ws-viewer-page" style={{ width }}>
            <PdfPage
              dataUrl={asset.dataUrl}
              page={page}
              width={width}
              onInfo={handleInfo}
              onError={setRenderError}
            />
          </div>
        ) : (
          <p className="ws-viewer-empty">
            {loading ? "Loading PDF…" : renderError || error || "This PDF could not be opened."}
          </p>
        )}
      </div>
    </section>
  );
}
