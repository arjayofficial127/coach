import { type ReactNode, useCallback, useEffect, useState } from "react";
import {
  type CoachCanvasFileNode,
  type CoachCanvasLinkNode,
  canvasNodeKind,
  desktopRelativeVaultPath,
} from "../shared/coach-canvas";
import type { WorkspaceDirectoryEntry, WorkspaceFileDocument } from "../shared/contracts";
import { Icon } from "./icon";
import { notePreview, workspaceEntryTitle } from "./local-workspace-model";
import { useWorkspaceAsset } from "./workspace-asset-cache";
import { WorkspaceMarkdown } from "./workspace-markdown";
import { PdfPage, type PdfPageInfo } from "./workspace-pdf";

const siteIcons = new Map<string, Promise<string | null>>();

/** Favicon for a link card, fetched once per host through the main process. */
export function useSiteIcon(url: string): string | null {
  const [icon, setIcon] = useState<string | null>(null);
  useEffect(() => {
    let host = "";
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return;
    }
    if (!host) return;
    let request = siteIcons.get(host);
    if (!request) {
      request = window.lattice.browser
        .loadSiteIcons([url])
        .then((icons) => icons[host] ?? null)
        .catch(() => null);
      siteIcons.set(host, request);
    }
    let current = true;
    void request.then((value) => {
      if (current) setIcon(value);
    });
    return () => {
      current = false;
    };
  }, [url]);
  return icon;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export interface FileCardContext {
  desktopId: string;
  folderName: string;
  entries: readonly WorkspaceDirectoryEntry[];
  documents: Record<string, WorkspaceFileDocument>;
  /** Stage zoom, so raster content can be drawn sharp at the current scale. */
  zoom: number;
  onOpenEntry: (entry: WorkspaceDirectoryEntry) => void;
  onNatural: (nodeId: string, size: { width: number; height: number }) => void;
  onRelink: (nodeId: string, vaultPath: string) => void;
  onCopyAgain: (nodeId: string, origin: string) => void;
  onChooseFile: (nodeId: string) => void;
  onPage: (nodeId: string, page: number) => void;
  selected: boolean;
  fullNote?: boolean;
  onOpenUrl?: (url: string) => void;
}

/** Where a file node points inside this desktop, when it does. */
export function fileNodeEntry(
  node: CoachCanvasFileNode,
  context: Pick<FileCardContext, "folderName" | "entries">,
): { relativePath: string | null; entry: WorkspaceDirectoryEntry | null } {
  const relativePath = desktopRelativeVaultPath(context.folderName, node.file);
  const entry = relativePath
    ? (context.entries.find((candidate) => candidate.relativePath === relativePath) ?? null)
    : null;
  return { relativePath, entry };
}

export function missingFileCandidates(
  node: CoachCanvasFileNode,
  entries: readonly WorkspaceDirectoryEntry[],
): WorkspaceDirectoryEntry[] {
  const name = (node.file.split("/").pop() ?? "").toLocaleLowerCase();
  if (!name) return [];
  return entries
    .filter((entry) => entry.kind === "file" && entry.name.toLocaleLowerCase() === name)
    .slice(0, 5);
}

function MissingFileCard({
  node,
  context,
}: {
  node: CoachCanvasFileNode;
  context: FileCardContext;
}) {
  const candidates = missingFileCandidates(node, context.entries);
  const origin = node.coach?.source?.origin;
  const name = node.file.split("/").pop() ?? node.file;
  return (
    <div className="cv-card cv-card-missing" data-kind="missing">
      <header>
        <Icon name="file" />
        <strong>{name}</strong>
        <small>Missing file</small>
      </header>
      <p className="cv-muted" title={node.file}>
        Expected at {node.file}
      </p>
      {context.selected && (
        <div className="cv-repair">
          {candidates.length > 0 && (
            <div>
              <small>Same name elsewhere in this desktop</small>
              {candidates.map((candidate) => (
                <button
                  type="button"
                  key={candidate.id}
                  onClick={() =>
                    context.onRelink(
                      node.id,
                      `Desktops/${context.folderName}/${candidate.relativePath}`,
                    )
                  }
                >
                  <Icon name="folder" />
                  {candidate.relativePath}
                </button>
              ))}
            </div>
          )}
          {origin && (
            <button
              type="button"
              title={origin}
              onClick={() => context.onCopyAgain(node.id, origin)}
            >
              <Icon name="reload" />
              Copy again from where it was added
            </button>
          )}
          <button type="button" onClick={() => context.onChooseFile(node.id)}>
            <Icon name="plus" />
            Choose a file…
          </button>
        </div>
      )}
    </div>
  );
}

function ImageCard({ node, context }: { node: CoachCanvasFileNode; context: FileCardContext }) {
  const { asset, error, loading } = useWorkspaceAsset({
    desktopId: context.desktopId,
    path: node.file,
    scope: "vault",
  });
  const title = node.file.split("/").pop() ?? node.file;
  if (error) return <MissingFileCard node={node} context={context} />;
  return (
    <div className="cv-card cv-card-image" data-kind="image">
      {asset ? (
        <img
          src={asset.dataUrl}
          alt={title}
          draggable={false}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            if (!node.coach?.natural && naturalWidth && naturalHeight)
              context.onNatural(node.id, { width: naturalWidth, height: naturalHeight });
          }}
        />
      ) : (
        <div className="cv-card-placeholder">
          <Icon name="image" />
          <span>{loading ? "Loading…" : title}</span>
        </div>
      )}
    </div>
  );
}

function PdfCard({ node, context }: { node: CoachCanvasFileNode; context: FileCardContext }) {
  const { asset, error, loading } = useWorkspaceAsset({
    desktopId: context.desktopId,
    path: node.file,
    scope: "vault",
  });
  const [info, setInfo] = useState<PdfPageInfo | null>(null);
  const [renderError, setRenderError] = useState("");
  const page = node.coach?.page ?? 1;
  const title = node.file.split("/").pop() ?? node.file;
  const handleInfo = useCallback(
    (next: PdfPageInfo) => {
      setInfo(next);
      if (!node.coach?.natural)
        context.onNatural(node.id, { width: next.width, height: next.height });
    },
    [context, node.coach?.natural, node.id],
  );
  if (error) return <MissingFileCard node={node} context={context} />;
  // Raster width is quantised so panning and zooming do not re-render the page continuously.
  const rasterWidth = Math.max(128, Math.ceil((node.width * context.zoom) / 128) * 128);
  return (
    <div className="cv-card cv-card-pdf" data-kind="pdf">
      {asset && !renderError ? (
        <PdfPage
          dataUrl={asset.dataUrl}
          page={page}
          width={rasterWidth}
          className="cv-pdf-page"
          onInfo={handleInfo}
          onError={setRenderError}
        />
      ) : (
        <div className="cv-card-placeholder">
          <Icon name="papers" />
          <span>{loading ? "Loading…" : renderError || title}</span>
        </div>
      )}
      <footer className="cv-pdf-footer">
        <span title={title}>{title}</span>
        {info && info.pageCount > 1 && (
          <span className="cv-pdf-pager">
            <button
              type="button"
              aria-label="Previous page"
              disabled={page <= 1}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => context.onPage(node.id, page - 1)}
            >
              <Icon name="arrow-left" />
            </button>
            {page} / {info.pageCount}
            <button
              type="button"
              aria-label="Next page"
              disabled={page >= info.pageCount}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => context.onPage(node.id, page + 1)}
            >
              <Icon name="arrow-right" />
            </button>
          </span>
        )}
      </footer>
    </div>
  );
}

function NoteCard({ node, context }: { node: CoachCanvasFileNode; context: FileCardContext }) {
  const { relativePath, entry } = fileNodeEntry(node, context);
  const document = relativePath ? context.documents[relativePath] : undefined;
  const [loaded, setLoaded] = useState<WorkspaceFileDocument | null>(null);
  useEffect(() => {
    if (
      !context.fullNote ||
      document ||
      !relativePath ||
      !entry ||
      !["markdown", "text"].includes(entry.fileType)
    )
      return;
    let current = true;
    void window.lattice.localWorkspace
      .readFile({ desktopId: context.desktopId, relativePath })
      .then((file) => {
        if (current) setLoaded(file);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [context.desktopId, context.fullNote, document, entry, relativePath]);
  const fullText =
    document?.content ??
    (loaded?.relativePath === relativePath && loaded?.desktopId === context.desktopId
      ? loaded.content
      : undefined);
  const title = entry ? workspaceEntryTitle(entry) : (node.file.split("/").pop() ?? node.file);
  if (relativePath && !entry) return <MissingFileCard node={node} context={context} />;
  const preview = document ? notePreview(document.content, title) : "";
  return (
    <div className="cv-card cv-card-note" data-kind="note">
      <header>
        <Icon name={entry?.fileType === "coach" ? "grid" : "file"} />
        <strong>{title}</strong>
      </header>
      {context.fullNote && fullText !== undefined && entry?.fileType === "markdown" ? (
        <WorkspaceMarkdown
          content={fullText}
          onLink={(target) => {
            if (/^https?:\/\//i.test(target)) context.onOpenUrl?.(target);
          }}
        />
      ) : context.fullNote && fullText !== undefined && entry?.fileType === "text" ? (
        <p className="cv-study-plain">{fullText}</p>
      ) : preview ? (
        <p>{preview}</p>
      ) : (
        <p className="cv-muted">{node.file}</p>
      )}
      {entry && (
        <button
          type="button"
          className="cv-card-action"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => context.onOpenEntry(entry)}
        >
          Open <Icon name="arrow-right" />
        </button>
      )}
    </div>
  );
}

function GenericFileCard({
  node,
  context,
}: {
  node: CoachCanvasFileNode;
  context: FileCardContext;
}) {
  const { relativePath, entry } = fileNodeEntry(node, context);
  if (relativePath && !entry) return <MissingFileCard node={node} context={context} />;
  const name = node.file.split("/").pop() ?? node.file;
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toUpperCase() : "";
  return (
    <div className="cv-card cv-card-file" data-kind="file">
      <span className="cv-file-badge">{extension || "FILE"}</span>
      <strong title={node.file}>{name}</strong>
      <small className="cv-muted">{relativePath ?? node.file}</small>
    </div>
  );
}

export function FileNodeCard({
  node,
  context,
}: {
  node: CoachCanvasFileNode;
  context: FileCardContext;
}) {
  const kind = canvasNodeKind(node);
  if (kind === "image") return <ImageCard node={node} context={context} />;
  if (kind === "pdf") return <PdfCard node={node} context={context} />;
  if (kind === "note") return <NoteCard node={node} context={context} />;
  return <GenericFileCard node={node} context={context} />;
}

export function LinkNodeCard({
  node,
  desktopId,
  selected,
  capturing,
  onOpen,
  onCapture,
}: {
  node: CoachCanvasLinkNode;
  desktopId: string;
  selected: boolean;
  capturing: boolean;
  onOpen: (url: string) => void;
  onCapture: (nodeId: string) => void;
}) {
  const icon = useSiteIcon(node.url);
  const snapshot = useWorkspaceAsset(
    node.coach?.snapshot ? { desktopId, path: node.coach.snapshot, scope: "vault" } : null,
  );
  const title = node.coach?.title?.trim() || hostOf(node.url);
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation();
  let body: ReactNode;
  if (snapshot.asset) body = <img src={snapshot.asset.dataUrl} alt="" draggable={false} />;
  else
    body = (
      <div className="cv-card-placeholder">
        <Icon name="globe" />
        <span>{capturing ? "Capturing preview…" : node.url}</span>
      </div>
    );
  return (
    <div className="cv-card cv-card-link" data-kind="link">
      <header>
        {icon ? <img className="cv-favicon" src={icon} alt="" /> : <Icon name="globe" />}
        <strong title={node.url}>{title}</strong>
        <small>{hostOf(node.url)}</small>
      </header>
      <div className="cv-link-body">{body}</div>
      {selected && (
        <footer className="cv-link-actions">
          <button type="button" onPointerDown={stop} onClick={() => onOpen(node.url)}>
            <Icon name="globe" /> Open
          </button>
          <button
            type="button"
            disabled={capturing}
            onPointerDown={stop}
            onClick={() => onCapture(node.id)}
          >
            <Icon name="camera" /> {snapshot.asset ? "Refresh preview" : "Capture preview"}
          </button>
        </footer>
      )}
    </div>
  );
}
