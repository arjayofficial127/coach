import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { isCoachBoard, parseCoachObject, writeCoachObject } from "../shared/coach-board";
import { parseCoachCanvas } from "../shared/coach-canvas";
import type {
  WorkspaceDirectoryEntry,
  WorkspaceFileDocument,
  WorkspaceFileRevision,
} from "../shared/contracts";
import {
  DEFAULT_ZOOM_PERCENT,
  MAX_ZOOM_PERCENT,
  MIN_ZOOM_PERCENT,
  nextZoomPercent,
  type ZoomCommand,
  zoomCommandForShortcut,
} from "../shared/zoom";
import { Icon } from "./icon";
import {
  extendTextToLine,
  parseWorkspaceEditorMode,
  type WorkspaceTab,
  workspaceDisplayName,
  workspaceDocumentTitle,
  workspaceEditorModeStorageKey,
  workspaceTitle,
} from "./local-workspace-model";
import { MarkdownLocalImage } from "./markdown-local-image";
import { WorkspaceBoard } from "./workspace-board";
import { WorkspaceCanvas } from "./workspace-canvas";
import { type MarkdownDocumentEdit, WorkspaceCommandEditor } from "./workspace-command-editor";
import { WorkspaceMarkdown } from "./workspace-markdown";
import { parseWorkspaceMarkdown } from "./workspace-markdown-syntax";
import { addNoteHeading, noteViewLayout } from "./workspace-page-model";
import { WorkspacePortal } from "./workspace-portal";
import { WorkspaceImageViewer, WorkspacePdfViewer } from "./workspace-viewers";
import "./workspace-document.css";

/** What a board needs from the studio to resolve references and open things. */
export interface CanvasDocumentContext {
  folderName: string;
  entries: readonly WorkspaceDirectoryEntry[];
  documents: Record<string, WorkspaceFileDocument>;
  onOpenEntry: (entry: WorkspaceDirectoryEntry) => void;
  onOpenUrl: (url: string) => void;
  onMessage: (message: string) => void;
}

const storedEditorMode = (key: string) => {
  try {
    return parseWorkspaceEditorMode(
      typeof localStorage === "undefined" ? null : localStorage.getItem(key),
    );
  } catch {
    return "view" as const;
  }
};

function storedFullWidth(key: string): boolean {
  try {
    return localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

export function WorkspaceDocument({
  tab,
  saving,
  onChange,
  onSave,
  onSaveAs,
  onLink,
  onSplit,
  onReload,
  onRenameTitle,
  onEmbed,
  onResearch,
  toolbarTarget = null,
  onRefresh,
  onReveal,
  onConnections,
  onToolsOpen,
  disabled = false,
  hidden = false,
  canvasContext,
}: {
  tab: WorkspaceTab;
  saving: boolean;
  onChange: (value: string) => void;
  onSave?: () => void;
  onSaveAs?: () => void;
  onLink: (target: string) => void;
  onSplit: () => void;
  onReload: () => void;
  onRename?: () => void;
  onRenameTitle?: (title: string) => Promise<string | null>;
  onEmbed?: (target: string) => ReactNode;
  onResearch?: () => void;
  toolbarTarget?: HTMLElement | null;
  onRefresh?: () => void;
  onReveal?: () => void;
  onConnections?: () => void;
  onToolsOpen?: (path: string, open: boolean) => void;
  disabled?: boolean;
  hidden?: boolean;
  canvasContext?: CanvasDocumentContext;
}) {
  const editorModeKey = workspaceEditorModeStorageKey(
    tab.document.desktopId,
    tab.document.relativePath,
  );
  const [mode, setMode] = useState<"code" | "view">(() => storedEditorMode(editorModeKey));
  const widthKey = `coach.workspace.full-width.v1:${editorModeKey}`;
  const [fullWidth, setFullWidth] = useState(() => storedFullWidth(widthKey));
  const [raw, setRaw] = useState(false);
  const [findRequest, setFindRequest] = useState(0);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [documentEdit, setDocumentEdit] = useState<MarkdownDocumentEdit>();
  const [textZoom, setTextZoom] = useState(DEFAULT_ZOOM_PERCENT);
  const [history, setHistory] = useState(false);
  const [revisions, setRevisions] = useState<WorkspaceFileRevision[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const [snapshotLabel, setSnapshotLabel] = useState("");
  const [snapshotBusy, setSnapshotBusy] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const documentRef = useRef<HTMLElement>(null);
  const menu = useRef<HTMLFieldSetElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const outline = useRef<HTMLElement>(null);
  const outlineButton = useRef<HTMLButtonElement>(null);
  const outlineId = useId();
  const renameDialog = useRef<HTMLDialogElement>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  const activeDocumentKey = useRef(editorModeKey);
  const input = useRef<HTMLTextAreaElement>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const cancelTitleCommit = useRef(false);
  const coach = tab.document.fileType === "coach" ? parseCoachObject(tab.draft) : null;
  const isCanvas = tab.document.fileType === "canvas" || tab.document.fileType === "study";
  const canvas = isCanvas ? parseCoachCanvas(tab.draft) : null;
  const viewable = tab.document.fileType === "image" || tab.document.fileType === "pdf";
  const native = tab.native || tab.nativeUntitled;
  const hasHistory = !viewable && !native;
  const dirty = tab.draft !== tab.document.content;
  const unsaved = dirty || tab.nativeUntitled;
  const displayName = workspaceDisplayName(tab.document.name);
  const displayTitle = workspaceDocumentTitle(tab.document, tab.draft);
  const savedTitle = workspaceTitle(tab.document.name);
  const [titleDraft, setTitleDraft] = useState(savedTitle);
  const [titleError, setTitleError] = useState("");
  const [headingDraft, setHeadingDraft] = useState("");
  const [renaming, setRenaming] = useState(false);
  const isMarkdownPage = tab.document.fileType === "markdown";
  const markdownLayout = useMemo(() => {
    if (!isMarkdownPage) return null;
    const layout = noteViewLayout(tab.draft);
    const syntax = parseWorkspaceMarkdown(tab.draft.slice(layout.viewStart));
    const headings = [...syntax.headings].filter(([, heading]) => heading.label);
    const hasTitle = headings.some(
      ([line, heading]) => heading.depth === 1 && !syntax.containers.get(line)?.length,
    );
    return { ...layout, syntax, headings, hasTitle };
  }, [isMarkdownPage, tab.draft]);
  const showHeadingInput = markdownLayout && !markdownLayout.hasTitle && mode === "view";
  const textZoomStyle: CSSProperties & { "--ws-markdown-text-zoom": number } = {
    "--ws-markdown-text-zoom": textZoom / 100,
  };
  const changeTextZoom = (command: ZoomCommand) =>
    setTextZoom((current) => nextZoomPercent(current, command));
  useEffect(() => {
    setTitleDraft(savedTitle);
    setTitleError("");
  }, [savedTitle]);
  useEffect(() => {
    if (!hasHistory || !history || !window.lattice.localWorkspace.listFileRevisions) return;
    let current = true;
    setHistoryLoading(true);
    setHistoryError("");
    void window.lattice.localWorkspace
      .listFileRevisions({
        desktopId: tab.document.desktopId,
        relativePath: tab.document.relativePath,
      })
      .then((items) => {
        if (current) setRevisions(items);
      })
      .catch(() => {
        if (current) setHistoryError("Version history could not be loaded.");
      })
      .finally(() => {
        if (current) setHistoryLoading(false);
      });
    return () => {
      current = false;
    };
  }, [hasHistory, history, tab.document.desktopId, tab.document.relativePath]);
  const saveSnapshot = async () => {
    const label = snapshotLabel.trim();
    const snapshot = window.lattice.localWorkspace.snapshotFile;
    if (!label || snapshotBusy) return;
    setSnapshotBusy(true);
    setHistoryError("");
    try {
      await snapshot({
        desktopId: tab.document.desktopId,
        relativePath: tab.document.relativePath,
        label,
      });
      setSnapshotLabel("");
      const listRevisions = window.lattice.localWorkspace.listFileRevisions;
      if (listRevisions)
        setRevisions(
          await listRevisions({
            desktopId: tab.document.desktopId,
            relativePath: tab.document.relativePath,
          }),
        );
    } catch (error) {
      setHistoryError(
        error instanceof Error && /snapshots|Name the snapshot/.test(error.message)
          ? (error.message.split("Error: ").at(-1) ?? "The snapshot could not be saved.")
          : "The snapshot could not be saved.",
      );
    } finally {
      setSnapshotBusy(false);
    }
  };
  const commitTitle = async () => {
    const next = titleDraft.trim();
    if (!next || next === savedTitle || !onRenameTitle) {
      setTitleDraft(savedTitle);
      return;
    }
    const error = await onRenameTitle(next);
    if (error) {
      setTitleDraft(savedTitle);
      setTitleError(error);
    } else {
      setTitleError("");
    }
  };
  const commitHeading = () => {
    if (!showHeadingInput || disabled || !headingDraft.trim()) return;
    const next = addNoteHeading(tab.draft, headingDraft);
    setHeadingDraft("");
    setDocumentEdit({
      content: next.content,
      selection: { start: next.bodyStart, end: next.bodyStart },
    });
  };
  const openFileRename = () => {
    setTitleDraft(savedTitle);
    setTitleError("");
    const dialog = renameDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
    renameInput.current?.select();
  };
  const renameMarkdownFile = async () => {
    const next = titleDraft.trim();
    if (!next || !onRenameTitle || renaming) return;
    if (next === savedTitle) {
      renameDialog.current?.close();
      return;
    }
    setRenaming(true);
    setTitleError("");
    try {
      const error = await onRenameTitle(next);
      if (error) setTitleError(error);
      else renameDialog.current?.close();
    } catch {
      setTitleError("The file could not be renamed.");
    } finally {
      setRenaming(false);
    }
  };
  const selectMode = (next: typeof mode) => {
    setMode(next);
    try {
      localStorage.setItem(editorModeKey, next);
    } catch {
      // The mode still changes for this session when persistent storage is unavailable.
    }
  };
  const selectHeading = (line: number, offset: number) => {
    setOutlineOpen(false);
    if (mode === "view") {
      const heading = documentRef.current?.querySelector<HTMLElement>(
        `[data-block-start="${line}"] .ws-view-heading :is(h1, h2, h3, h4, h5, h6)`,
      );
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
        heading.scrollIntoView({ block: "center", inline: "nearest" });
        return;
      }
    }
    const position = (markdownLayout?.viewStart ?? 0) + offset;
    setDocumentEdit({ selection: { start: position, end: position } });
  };
  const toggleFullWidth = () => {
    const next = !fullWidth;
    setFullWidth(next);
    try {
      localStorage.setItem(widthKey, String(next));
    } catch {
      // The current document still uses the selected width.
    }
  };
  useEffect(() => {
    if (!outlineOpen) return;
    const panel = outline.current;
    panel?.querySelector<HTMLButtonElement>("[data-md-outline-heading]")?.focus();
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !panel?.contains(event.target) &&
        !outlineButton.current?.contains(event.target)
      ) {
        setOutlineOpen(false);
      }
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOutlineOpen(false);
      const trigger = outlineButton.current;
      (trigger?.getClientRects().length ? trigger : menuButton.current)?.focus();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismissOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismissOnEscape, true);
    };
  }, [outlineOpen]);
  useEffect(() => {
    if (activeDocumentKey.current === editorModeKey) return;
    activeDocumentKey.current = editorModeKey;
    setMode(storedEditorMode(editorModeKey));
    setFullWidth(storedFullWidth(widthKey));
  }, [editorModeKey, widthKey]);
  useEffect(() => {
    onToolsOpen?.(tab.document.relativePath, toolsOpen || commandsOpen || outlineOpen);
    return () => onToolsOpen?.(tab.document.relativePath, false);
  }, [toolsOpen, commandsOpen, outlineOpen, onToolsOpen, tab.document.relativePath]);
  useEffect(() => {
    if (!toolsOpen) return;
    if (toolsOpen) menu.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menu.current?.contains(event.target) &&
        !menuButton.current?.contains(event.target)
      ) {
        setToolsOpen(false);
      }
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setToolsOpen(false);
        if (toolsOpen) menuButton.current?.focus();
        else input.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", dismissOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", dismissOnEscape, true);
    };
  }, [toolsOpen]);
  const action = (run: () => void) => {
    setToolsOpen(false);
    menuButton.current?.focus();
    run();
  };
  const restoreRevision = async (revision: WorkspaceFileRevision) => {
    const readRevision = window.lattice.localWorkspace.readFileRevision;
    if (!readRevision) return;
    setHistoryError("");
    try {
      const restored = await readRevision({
        desktopId: tab.document.desktopId,
        relativePath: tab.document.relativePath,
        revisionId: revision.id,
      });
      onChange(restored.content);
      setHistory(false);
      requestAnimationFrame(() => input.current?.focus());
    } catch {
      setHistoryError("That saved version could not be opened.");
    }
  };
  const sourceEditor = (
    <textarea
      ref={input}
      className={`ws-source ${tab.document.fileType === "text" ? "ws-page-input" : ""}`}
      aria-label={`Edit ${displayName}`}
      value={tab.draft}
      disabled={disabled}
      placeholder="Continue your thought…"
      onChange={(event) => onChange(event.target.value)}
      onPointerDown={(event) => {
        if (event.button !== 0 || disabled || tab.document.fileType !== "text") return;
        const target = event.currentTarget;
        const style = window.getComputedStyle(target);
        const lineHeight = Number.parseFloat(style.lineHeight);
        if (!Number.isFinite(lineHeight) || lineHeight <= 0) return;
        const targetLine = Math.floor(
          Math.max(
            0,
            event.clientY -
              target.getBoundingClientRect().top +
              target.scrollTop -
              Number.parseFloat(style.paddingTop || "0"),
          ) / lineHeight,
        );
        const expanded = extendTextToLine(target.value, targetLine);
        if (!expanded) return;
        event.preventDefault();
        onChange(expanded.content);
        requestAnimationFrame(() => {
          input.current?.focus();
          input.current?.setSelectionRange(expanded.cursor, expanded.cursor);
        });
      }}
      spellCheck={tab.document.fileType !== "coach"}
      onKeyDown={(event) => {
        if (
          event.key === "ArrowUp" &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          event.currentTarget.selectionStart === event.currentTarget.selectionEnd &&
          event.currentTarget.selectionStart <=
            (() => {
              const firstBreak = event.currentTarget.value.search(/\r?\n/);
              return firstBreak < 0 ? event.currentTarget.value.length : firstBreak;
            })()
        ) {
          event.preventDefault();
          const column = event.currentTarget.selectionStart;
          titleInput.current?.focus();
          const titleColumn = Math.min(column, titleDraft.length);
          titleInput.current?.setSelectionRange(titleColumn, titleColumn);
          return;
        }
      }}
    />
  );
  return (
    <section
      ref={documentRef}
      className="ws-document"
      data-workspace-editor
      hidden={hidden}
      data-workspace-file={tab.document.relativePath}
      data-document-name={tab.document.name}
      data-file-type={tab.document.fileType}
      data-md-full-width={isMarkdownPage && fullWidth ? "true" : undefined}
      style={isMarkdownPage ? textZoomStyle : undefined}
      onKeyDownCapture={(event) => {
        if (!isMarkdownPage || disabled || event.nativeEvent.isComposing) return;
        const command = zoomCommandForShortcut({
          key: event.key,
          code: event.code,
          control: event.ctrlKey,
          meta: event.metaKey,
          alt: event.altKey,
        });
        if (!command) return;
        event.preventDefault();
        event.stopPropagation();
        changeTextZoom(command);
      }}
    >
      <WorkspacePortal target={toolbarTarget}>
        <fieldset
          className="ws-note-toolbar"
          data-md-note-toolbar={isMarkdownPage || undefined}
          disabled={disabled}
          data-workspace-file={tab.document.relativePath}
        >
          <span
            className={`ws-document-status ${unsaved ? "ws-unsaved" : "ws-saved"}`}
            role="status"
          >
            <Icon name={viewable ? "lock" : unsaved ? "edit" : "check"} />
            {viewable
              ? "Read-only"
              : saving
                ? "Saving…"
                : dirty
                  ? "Unsaved changes"
                  : tab.nativeUntitled
                    ? "Not saved yet"
                    : "Saved locally"}
          </span>
          {isMarkdownPage && (
            <>
              {native && unsaved && onSave && (
                <button type="button" className="ws-note-save" disabled={saving} onClick={onSave}>
                  Save
                </button>
              )}
              <fieldset className="ws-editor-mode-switch" aria-label="Editor mode">
                <button
                  type="button"
                  aria-pressed={mode === "view"}
                  onClick={() => selectMode("view")}
                >
                  Inline
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "code"}
                  onClick={() => selectMode("code")}
                >
                  Source
                </button>
              </fieldset>
              {mode === "view" && (
                <button
                  type="button"
                  className="ws-note-width"
                  aria-label="Full width"
                  aria-pressed={fullWidth}
                  title="Full width"
                  onMouseDown={(event) => {
                    const focused = document.activeElement;
                    if (
                      focused instanceof HTMLTextAreaElement &&
                      documentRef.current?.contains(focused)
                    )
                      event.preventDefault();
                  }}
                  onClick={toggleFullWidth}
                >
                  <Icon name="fit" />
                  <span>Full width</span>
                </button>
              )}
              <button
                type="button"
                className="ws-note-find"
                aria-label="Find and replace"
                title="Find and replace"
                onClick={() => {
                  setOutlineOpen(false);
                  setFindRequest((request) => request + 1);
                }}
              >
                <Icon name="search" />
                <span>Find</span>
              </button>
              <button
                ref={outlineButton}
                type="button"
                className="ws-note-outline-trigger"
                aria-label="Outline"
                aria-expanded={outlineOpen}
                aria-controls={outlineOpen ? outlineId : undefined}
                onClick={() => {
                  setToolsOpen(false);
                  setOutlineOpen(!outlineOpen);
                }}
              >
                <Icon name="bookmark" />
                Outline
              </button>
            </>
          )}
          <button
            ref={menuButton}
            type="button"
            aria-label={`Note tools for ${displayTitle}`}
            aria-expanded={toolsOpen}
            onClick={() => {
              setOutlineOpen(false);
              setToolsOpen(!toolsOpen);
            }}
          >
            <Icon name="more" />
          </button>
          {toolsOpen && (
            <fieldset
              className="ws-document-tools"
              ref={menu}
              aria-label="Note tools"
              onBlur={(event) => {
                if (
                  event.relatedTarget instanceof Node &&
                  !event.currentTarget.contains(event.relatedTarget) &&
                  event.relatedTarget !== menuButton.current
                )
                  setToolsOpen(false);
              }}
            >
              {(tab.document.fileType === "coach" || (isCanvas && canvas)) && (
                <button type="button" onClick={() => action(() => setRaw(!raw))}>
                  {raw ? "Visual editor" : "View JSON"}
                </button>
              )}
              {onResearch && (
                <button type="button" onClick={() => action(onResearch)}>
                  Research beside
                </button>
              )}
              <button type="button" onClick={() => action(onSplit)}>
                Open beside
              </button>
              {isMarkdownPage && (
                <>
                  <button
                    type="button"
                    className="ws-note-outline-in-menu"
                    onClick={() => action(() => setOutlineOpen(true))}
                  >
                    Outline
                  </button>
                  {onRenameTitle && (
                    <button type="button" onClick={() => action(openFileRename)}>
                      Rename file…
                    </button>
                  )}
                  <fieldset className="ws-note-zoom">
                    <legend>Text zoom</legend>
                    <button
                      type="button"
                      aria-label="Decrease editor text zoom"
                      disabled={textZoom <= MIN_ZOOM_PERCENT}
                      onClick={() => changeTextZoom("zoom-out")}
                    >
                      −
                    </button>
                    <button
                      type="button"
                      aria-label={`Reset editor text zoom, currently ${textZoom}%`}
                      onClick={() => changeTextZoom("zoom-reset")}
                    >
                      {textZoom}%
                    </button>
                    <button
                      type="button"
                      aria-label="Increase editor text zoom"
                      disabled={textZoom >= MAX_ZOOM_PERCENT}
                      onClick={() => changeTextZoom("zoom-in")}
                    >
                      +
                    </button>
                  </fieldset>
                </>
              )}
              {onSave && !viewable && (
                <button type="button" disabled={saving} onClick={() => action(onSave)}>
                  Save
                </button>
              )}
              {onSaveAs && isMarkdownPage && (
                <button type="button" disabled={saving} onClick={() => action(onSaveAs)}>
                  Save As…
                </button>
              )}
              {hasHistory && (
                <button type="button" onClick={() => action(() => setHistory(!history))}>
                  Version history
                </button>
              )}
              <button type="button" onClick={() => action(() => setDetailsOpen(!detailsOpen))}>
                File details
              </button>
              {onConnections && (
                <button type="button" onClick={() => action(onConnections)}>
                  Connections
                </button>
              )}
              {!tab.nativeUntitled && (
                <button type="button" disabled={saving} onClick={() => action(onReload)}>
                  Reload saved file
                </button>
              )}
              {onRefresh && (
                <button type="button" onClick={() => action(onRefresh)}>
                  Refresh files
                </button>
              )}
              {onReveal && (
                <button type="button" onClick={() => action(onReveal)}>
                  Open in Explorer
                </button>
              )}
            </fieldset>
          )}
          {outlineOpen && markdownLayout && (
            <nav
              ref={outline}
              id={outlineId}
              className="ws-note-outline"
              aria-label="Document outline"
            >
              <header>
                <strong>Outline</strong>
                <button
                  type="button"
                  aria-label="Close outline"
                  onClick={() => {
                    setOutlineOpen(false);
                    const trigger = outlineButton.current;
                    (trigger?.getClientRects().length ? trigger : menuButton.current)?.focus();
                  }}
                >
                  <Icon name="close" />
                </button>
              </header>
              {markdownLayout.headings.length ? (
                <ol>
                  {markdownLayout.headings.map(([line, heading]) => (
                    <li key={line} data-heading-level={heading.depth}>
                      <button
                        type="button"
                        data-md-outline-heading
                        onClick={() => selectHeading(line, heading.offset)}
                      >
                        {heading.label}
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p>No headings yet.</p>
              )}
            </nav>
          )}
        </fieldset>
      </WorkspacePortal>
      {showHeadingInput && (
        <header className="ws-document-header ws-markdown-title-draft">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              commitHeading();
            }}
          >
            <input
              ref={titleInput}
              className="ws-inline-title"
              aria-label="Document title"
              placeholder="Add a title"
              value={headingDraft}
              disabled={disabled}
              onChange={(event) => setHeadingDraft(event.target.value)}
              onBlur={commitHeading}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setHeadingDraft("");
                }
              }}
            />
          </form>
        </header>
      )}
      {!isMarkdownPage && (
        <header className="ws-document-header">
          <div className="ws-inline-title-wrap">
            <input
              ref={titleInput}
              className="ws-inline-title"
              aria-label="Document title"
              value={titleDraft}
              maxLength={120}
              disabled={disabled}
              readOnly={!onRenameTitle}
              spellCheck
              onChange={(event) => {
                setTitleDraft(event.target.value);
                setTitleError("");
              }}
              onBlur={() => {
                if (cancelTitleCommit.current) {
                  cancelTitleCommit.current = false;
                  return;
                }
                void commitTitle();
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  cancelTitleCommit.current = true;
                  setTitleDraft(savedTitle);
                  setTitleError("");
                  input.current?.focus();
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.blur();
                  input.current?.focus();
                } else if (
                  event.key === "ArrowDown" &&
                  !event.altKey &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  !event.shiftKey &&
                  event.currentTarget.selectionStart === event.currentTarget.selectionEnd
                ) {
                  event.preventDefault();
                  const column = event.currentTarget.selectionStart ?? 0;
                  event.currentTarget.blur();
                  input.current?.focus();
                  const bodyColumn = Math.min(column, input.current?.value.length ?? 0);
                  input.current?.setSelectionRange(bodyColumn, bodyColumn);
                }
              }}
            />
            {titleError && <small role="alert">{titleError}</small>}
          </div>
        </header>
      )}
      {isMarkdownPage && onRenameTitle && (
        <dialog
          ref={renameDialog}
          className="ws-save-dialog ws-note-rename"
          aria-label="Rename file"
          onClose={() => menuButton.current?.focus()}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void renameMarkdownFile();
            }}
          >
            <h2>Rename file</h2>
            <label>
              File name
              <input
                ref={renameInput}
                value={titleDraft}
                maxLength={120}
                onChange={(event) => {
                  setTitleDraft(event.target.value);
                  setTitleError("");
                }}
              />
            </label>
            {titleError && <p role="alert">{titleError}</p>}
            <div>
              <button
                type="button"
                disabled={renaming}
                onClick={() => renameDialog.current?.close()}
              >
                Cancel
              </button>
              <button type="submit" disabled={renaming || !titleDraft.trim()}>
                {renaming ? "Renaming…" : "Rename"}
              </button>
            </div>
          </form>
        </dialog>
      )}
      {detailsOpen && (
        <section className="ws-file-details" aria-label="File details">
          <header>
            <strong>File details</strong>
            <button
              type="button"
              aria-label="Close file details"
              onClick={() => setDetailsOpen(false)}
            >
              <Icon name="close" />
            </button>
          </header>
          <dl>
            <dt>Filename</dt>
            <dd>{tab.document.name}</dd>
            <dt>{native ? "Location on this device" : "Location in this desktop"}</dt>
            <dd>
              {tab.native?.path ??
                (tab.nativeUntitled
                  ? "Not saved yet"
                  : tab.document.relativePath.split("/").slice(0, -1).join(" / ") ||
                    "Desktop root")}
            </dd>
            {!native && (
              <>
                <dt>Last saved</dt>
                <dd>
                  <time dateTime={tab.document.updatedAt}>
                    {new Date(tab.document.updatedAt).toLocaleString()}
                  </time>
                </dd>
              </>
            )}
            <dt>Format</dt>
            <dd>{tab.document.fileType}</dd>
            <dt>Source length</dt>
            <dd>{tab.draft.length.toLocaleString()} characters</dd>
          </dl>
          {!native && (
            <small>
              Local file. Display names are simplified; generated headings and metadata remain in
              Markdown source. Notes are never deleted here.
            </small>
          )}
        </section>
      )}
      {hasHistory && history && (
        <div className="ws-history">
          <strong>Version history</strong>
          <button type="button" onClick={() => setHistory(false)}>
            Close history
          </button>
          <p>
            Every distinct save is kept locally, up to 100 versions or 50 MB per file. Named
            snapshots are kept until you remove them.
          </p>
          {!viewable && (
            <form
              className="ws-snapshot-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveSnapshot();
              }}
            >
              <input
                aria-label="Snapshot name"
                value={snapshotLabel}
                maxLength={80}
                placeholder="Name this version, e.g. Before client review"
                onChange={(event) => setSnapshotLabel(event.target.value)}
              />
              <button type="submit" disabled={!snapshotLabel.trim() || snapshotBusy || dirty}>
                <Icon name="camera" /> {snapshotBusy ? "Saving…" : "Save snapshot"}
              </button>
              {dirty && <small>Wait for the automatic save, then name the snapshot.</small>}
            </form>
          )}
          {historyError && <small role="alert">{historyError}</small>}
          {historyLoading ? (
            <small>Loading saved versions…</small>
          ) : revisions.length ? (
            revisions.map((revision) => (
              <button
                type="button"
                key={revision.id}
                data-snapshot={revision.label ? "true" : undefined}
                onClick={() => void restoreRevision(revision)}
              >
                {revision.label ? (
                  <>
                    <Icon name="camera" /> {revision.label} ·{" "}
                    {new Date(revision.savedAt).toLocaleString()}
                  </>
                ) : (
                  <>Restore {new Date(revision.savedAt).toLocaleString()} as draft</>
                )}
              </button>
            ))
          ) : !window.lattice.localWorkspace.listFileRevisions && tab.history.length ? (
            tab.history.map((revision) => (
              <button
                type="button"
                key={revision.savedAt}
                onClick={() => onChange(revision.content)}
              >
                Restore {new Date(revision.savedAt).toLocaleString()} as draft
              </button>
            ))
          ) : (
            <small>No earlier saved versions yet.</small>
          )}
        </div>
      )}
      {tab.document.fileType === "image" ? (
        <WorkspaceImageViewer document={tab.document} />
      ) : tab.document.fileType === "pdf" ? (
        <WorkspacePdfViewer document={tab.document} />
      ) : isCanvas && canvas && canvasContext && !raw ? (
        <WorkspaceCanvas
          tab={tab}
          desktopId={tab.document.desktopId}
          folderName={canvasContext.folderName}
          entries={canvasContext.entries}
          documents={canvasContext.documents}
          onChange={onChange}
          onOpenEntry={canvasContext.onOpenEntry}
          onOpenUrl={canvasContext.onOpenUrl}
          onMessage={canvasContext.onMessage}
          disabled={disabled}
        />
      ) : markdownLayout ? (
        <WorkspaceCommandEditor
          key={editorModeKey}
          content={tab.draft}
          onChange={onChange}
          viewStart={markdownLayout.viewStart}
          hiddenViewLines={markdownLayout.hiddenViewLines}
          hiddenSourceRange={markdownLayout.hiddenSourceRange}
          preparedSyntax={markdownLayout.syntax}
          documentEdit={documentEdit}
          findRequest={findRequest}
          mode={mode}
          onSwitchMode={selectMode}
          sourceRef={input}
          disabled={disabled}
          onEmbed={onEmbed}
          onLink={onLink}
          renderAsset={(target, alt) => (
            <MarkdownLocalImage
              target={target}
              alt={alt}
              nativeId={tab.native?.id}
              desktopId={native ? undefined : tab.document.desktopId}
              documentPath={tab.document.relativePath}
            />
          )}
          onMenuOpen={setCommandsOpen}
          availableActions={[
            ...(hasHistory ? ["history"] : []),
            ...(onRenameTitle ? ["rename"] : []),
            ...(onConnections ? ["connections"] : []),
          ]}
          onAction={(id) => {
            if (id === "history") setHistory(true);
            else if (id === "connections") onConnections?.();
            else if (id === "rename") openFileRename();
          }}
        />
      ) : tab.document.fileType === "coach" && !raw && isCoachBoard(coach) ? (
        <WorkspaceBoard
          board={coach}
          onChange={(value) => onChange(writeCoachObject(value))}
          onLink={onLink}
        />
      ) : tab.document.fileType === "coach" &&
        !raw &&
        coach?.kind === "document" &&
        typeof coach.title === "string" &&
        typeof coach.content === "string" ? (
        <div className="ws-coach-document">
          <label>
            Title
            <input
              value={coach.title}
              maxLength={200}
              onChange={(event) =>
                onChange(writeCoachObject({ ...coach, title: event.target.value }))
              }
            />
          </label>
          <label>
            Content
            <textarea
              value={coach.content}
              onChange={(event) =>
                onChange(writeCoachObject({ ...coach, content: event.target.value }))
              }
            />
          </label>
          <WorkspaceMarkdown content={coach.content} onLink={onLink} />
        </div>
      ) : (
        <>
          {tab.document.fileType === "coach" && (
            <p className="ws-notice">
              {!coach || coach.kind === "board"
                ? "This object needs JSON repair before the visual editor can open it."
                : "This object uses the JSON editor. Unknown fields are preserved."}{" "}
              No code is executed.
            </p>
          )}
          {isCanvas && !canvas && (
            <p className="ws-notice">
              This board needs JSON repair before the visual editor can open it. It must follow the
              JSON Canvas format: a nodes array and an edges array.
            </p>
          )}
          {sourceEditor}
        </>
      )}
      <footer className="ws-writing-hint">
        {viewable
          ? "Local file · shown as is"
          : native
            ? "Ctrl+S to save"
            : isCanvas
              ? "Saved automatically · V select · H pan · T text · F frame · Ctrl+Z undo"
              : "Saved automatically"}
        {tab.document.fileType === "markdown" && mode === "code" && " · Ctrl+/ for blocks"}
      </footer>
    </section>
  );
}
