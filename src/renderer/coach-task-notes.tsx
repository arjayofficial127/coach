import { type MouseEvent, type ReactNode, useRef, useState } from "react";
import { MAX_COACH_NOTE_LENGTH } from "../shared/coach-task-history";
import { type CoachTask, updateTaskFields } from "../shared/coach-tracker";
import type { WorkspaceDirectoryEntry } from "../shared/contracts";
import type { CoachStore } from "./coach-tracker-store";
import { Icon } from "./icon";
import { MarkdownLocalImage } from "./markdown-local-image";
import { type MarkdownDocumentEdit, WorkspaceCommandEditor } from "./workspace-command-editor";
import { desktopAreaFolders, ensureWorkspaceFolder } from "./workspace-folders";
import { WorkspaceMarkdownEditor } from "./workspace-markdown-editor";
import { markdownRenderedOffset, parseWorkspaceMarkdown } from "./workspace-markdown-syntax";

export type TaskNoteDrafts = Map<string, { base: string; content: string }>;
const startOfNote = { selection: { start: 0, end: 0 } };
const ignoreChange = () => {};
const imageAttachment = /\.(?:png|jpe?g|gif|webp|svg|avif|ico)$/i;

function encodeNotePath(path: string): string {
  return encodeURIComponent(path).replace(/[()]/g, (char) => (char === "(" ? "%28" : "%29"));
}

function clickedNoteOffset(event: MouseEvent<HTMLDivElement>, notes: string): number {
  const caret = document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const text = caret?.startContainer;
  const token = text?.parentElement?.closest<HTMLElement>("[data-md-text-start]");
  if (!caret || !token || !event.currentTarget.contains(token)) {
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-md-preview-start]")
        : null;
    return row ? Number(row.dataset.mdPreviewStart) : notes.length;
  }
  const from = Number(token.dataset.mdTextStart);
  const to = Number(token.dataset.mdTextEnd ?? from);
  const displayOffset = text?.nodeType === Node.TEXT_NODE ? caret.startOffset : 0;
  return Math.min(
    notes.length,
    from + markdownRenderedOffset(notes.slice(from, to), token.textContent ?? "", displayOffset),
  );
}

export function CoachTaskNotes({
  item,
  store,
  desktopId,
  drafts,
  onOpenFile,
  onOpenUrl,
  onNotice,
  attachments,
}: {
  item: CoachTask;
  store: CoachStore;
  desktopId: string;
  drafts: TaskNoteDrafts;
  onOpenFile: (entry: WorkspaceDirectoryEntry) => void;
  onOpenUrl: (url: string) => void;
  onNotice: (message: string) => void;
  attachments: ReactNode;
}) {
  const pending = drafts.get(item.id);
  const [draft, setDraft] = useState(pending?.content ?? item.notes);
  const [base, setBase] = useState(pending?.base ?? item.notes);
  const [editing, setEditing] = useState(Boolean(pending));
  const [mode, setMode] = useState<"view" | "code">("code");
  const [initialSelection, setInitialSelection] = useState<MarkdownDocumentEdit>(startOfNote);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [stale, setStale] = useState(false);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const changed = draft !== base;
  const tooLong = draft.length > MAX_COACH_NOTE_LENGTH;
  const conflict = stale || (changed && item.notes !== base && item.notes !== draft);
  const images = item.attachments?.filter((path) => imageAttachment.test(path)) ?? [];
  const assetDocument = `${store.plannerFolder ?? "Planner"}/Coach/Attachments/item-${encodeURIComponent(item.id)}/note.md`;

  const change = (content: string) => {
    setDraft(content);
    if (content === base) drafts.delete(item.id);
    else drafts.set(item.id, { base, content });
  };
  const startEditing = (offset = item.notes.length) => {
    setStale(false);
    setBase(item.notes);
    setDraft(item.notes);
    setMode("code");
    setInitialSelection({ selection: { start: offset, end: offset } });
    setEditing(true);
  };
  const close = () => {
    drafts.delete(item.id);
    setEditing(false);
    window.requestAnimationFrame(() => editTrigger.current?.focus({ preventScroll: true }));
  };
  const save = () => {
    if (tooLong || conflict) return;
    if (changed && draft !== item.notes) {
      let accepted = false;
      store.update(
        (value) => {
          const current = value.tasks.find((task) => task.id === item.id);
          if (!current || (current.notes !== base && current.notes !== draft)) return value;
          accepted = true;
          return updateTaskFields(value, item.id, { notes: draft });
        },
        { separateNoteRevision: true },
      );
      if (!accepted) {
        setStale(true);
        return;
      }
    }
    close();
  };
  const openLink = async (target: string) => {
    try {
      if (/^https:\/\//i.test(target)) {
        const url = new URL(target);
        if (!url.username && !url.password) onOpenUrl(url.href);
        return;
      }
      const name = decodeURIComponent(target);
      const attachment = item.attachments?.find((path) => path.split("/").at(-1) === name);
      if (!attachment) return;
      const listing = await window.lattice.localWorkspace.listDirectory({
        desktopId,
        relativePath: attachment.slice(0, attachment.lastIndexOf("/")),
      });
      const entry = listing.entries.find((row) => row.relativePath === attachment);
      if (entry) onOpenFile(entry);
      else onNotice("Coach could not find that attachment.");
    } catch {
      onNotice("Coach could not open that link.");
    }
  };
  const renderAsset = (target: string, alt: string) => {
    let documentPath = assetDocument;
    try {
      const fileName = decodeURIComponent(target);
      documentPath = images.find((path) => path.split("/").at(-1) === fileName) ?? documentPath;
    } catch {
      // The shared renderer displays the alternative text for an unreadable path.
    }
    return (
      <MarkdownLocalImage
        target={target}
        alt={alt}
        desktopId={desktopId}
        documentPath={documentPath}
      />
    );
  };
  const exportNote = async () => {
    setExporting(true);
    try {
      const api = window.lattice.localWorkspace;
      const safe =
        item.title
          .replace(/[\p{Cc}\\/:*?"<>|]/gu, " ")
          .trim()
          .slice(0, 95) || "Task";
      const { Files } = await desktopAreaFolders(desktopId);
      await ensureWorkspaceFolder(desktopId, Files);
      const names = new Set(
        Array.from(parseWorkspaceMarkdown(item.notes).linkTargets, (target) => {
          try {
            return decodeURIComponent(target).replace(/^\.\//, "");
          } catch {
            return target;
          }
        }),
      );
      const related = (item.attachments ?? []).filter((path) =>
        names.delete(path.split("/").at(-1) ?? ""),
      );
      const stem = `${safe} - Notes`;
      let parentPath = Files;
      let skipped = 0;
      if (related.length) {
        const listing = await api.listDirectory({ desktopId, relativePath: Files });
        const used = new Set(listing.entries.map((entry) => entry.name.toLocaleLowerCase()));
        let directory = stem;
        for (let number = 2; used.has(directory.toLocaleLowerCase()); number++)
          directory = `${stem} ${number}`;
        const { created: folder } = await api.createEntry({
          desktopId,
          parentPath: Files,
          name: directory,
          kind: "folder",
        });
        parentPath = folder.relativePath;
        const copied = await api.pasteEntries({
          desktopId,
          relativePath: parentPath,
          sources: related.map((path) => ({ origin: "workspace", path })),
          filesOnly: true,
          mode: "apply",
          operation: "copy",
        });
        skipped = copied.blocked;
      }
      const { created } = await api.createEntry({
        desktopId,
        parentPath,
        kind: "file",
        fileType: "markdown",
        name: stem,
        allocateAvailableName: true,
      });
      const document = await api.saveFile({
        desktopId,
        relativePath: created.relativePath,
        expectedUpdatedAt: created.updatedAt,
        content: item.notes,
      });
      onNotice(
        `Exported ${created.name} to Files.${skipped ? ` ${skipped} attachment${skipped === 1 ? " was" : "s were"} skipped.` : ""}`,
      );
      onOpenFile({ ...created, updatedAt: document.updatedAt });
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Coach could not export the note.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="coach-task-notes" aria-label="Task notes">
      {!editing ? (
        <>
          <div className="coach-notes-heading">
            <h2>Notes</h2>
            <button
              type="button"
              className="coach-notes-edit"
              aria-label="Edit notes"
              title="Edit notes"
              data-action-popover="none"
              ref={editTrigger}
              onClick={() => startEditing()}
            >
              <Icon name="edit" />
            </button>
          </div>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: the native Edit notes button provides equivalent keyboard access while still allowing text selection. */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard access is provided by the Edit notes button. */}
          <div
            className="coach-notes-preview"
            onClick={(event) => {
              if (
                event.target instanceof Element &&
                !event.target.closest("button, a, input, .ws-markdown-table-scroll") &&
                window.getSelection()?.isCollapsed !== false
              )
                startEditing(clickedNoteOffset(event, item.notes));
            }}
          >
            {item.notes.length > 0 ? (
              <WorkspaceMarkdownEditor
                content={item.notes}
                onChange={ignoreChange}
                previewOnly
                preserveWhitespace
                onLink={(url) => void openLink(url)}
                renderAsset={renderAsset}
              />
            ) : (
              <span className="coach-notes-placeholder">Write a note…</span>
            )}
          </div>
        </>
      ) : (
        <section
          className="coach-notes-editor"
          aria-label="Editing task note"
          onKeyDown={(event) => {
            if (event.defaultPrevented || event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && !commandsOpen) {
              event.preventDefault();
              event.stopPropagation();
              close();
            } else if (
              (event.ctrlKey || event.metaKey) &&
              event.key.toLowerCase() === "s" &&
              !commandsOpen
            ) {
              event.preventDefault();
              event.stopPropagation();
              save();
            }
          }}
        >
          <WorkspaceCommandEditor
            content={draft}
            onChange={change}
            mode={mode}
            onSwitchMode={setMode}
            sourceRef={sourceRef}
            continuousSource
            documentEdit={initialSelection}
            disabled={false}
            onLink={(url) => void openLink(url)}
            renderAsset={renderAsset}
            onMenuOpen={setCommandsOpen}
            onAction={ignoreChange}
            toolbar={({ format, insertBlock }) => (
              <div className="coach-notes-heading coach-notes-toolbar">
                <div className="coach-notes-formatting">
                  <h2>Notes</h2>
                  <button type="button" onClick={() => format("heading-3")}>
                    Heading
                  </button>
                  <button type="button" aria-label="Bold" onClick={() => format("bold")}>
                    <b>B</b>
                  </button>
                  <button
                    type="button"
                    aria-label="Bullet list"
                    onClick={() => format("bullet-list")}
                  >
                    • List
                  </button>
                  {images.length > 0 && (
                    <details className="coach-notes-image-picker">
                      <summary>Insert image</summary>
                      <div>
                        {images.map((path) => {
                          const name = path.split("/").at(-1) ?? "";
                          return (
                            <button
                              type="button"
                              key={path}
                              onClick={(event) => {
                                const disclosure = event.currentTarget.closest("details");
                                if (disclosure) disclosure.open = false;
                                const alt = name.replace(/[[\]\\]/g, "");
                                const target = encodeNotePath(name);
                                insertBlock(`![${alt}](${target})`);
                              }}
                            >
                              {name}
                            </button>
                          );
                        })}
                      </div>
                    </details>
                  )}
                </div>
                <fieldset className="coach-notes-modes">
                  <legend className="sr-only">Editing mode</legend>
                  <button
                    type="button"
                    aria-pressed={mode === "code"}
                    onClick={() => setMode("code")}
                  >
                    Write
                  </button>
                  <button
                    type="button"
                    aria-pressed={mode === "view"}
                    onClick={() => setMode("view")}
                  >
                    Blocks
                  </button>
                </fieldset>
              </div>
            )}
          />
          <div className="coach-notes-editor-actions coach-actions">
            <button
              type="button"
              className="coach-primary"
              onClick={save}
              disabled={tooLong || conflict}
            >
              Save
            </button>
            <button type="button" onClick={close}>
              Cancel
            </button>
            {changed && <small className="coach-quiet">Unsaved changes</small>}
            {tooLong && <small role="alert">Notes can contain up to 100,000 characters.</small>}
            {conflict && (
              <small role="alert">
                Notes changed in another window. Copy your draft before cancelling to view the
                latest version.
              </small>
            )}
          </div>
        </section>
      )}
      <div className="coach-notes-files">
        {attachments}
        <button
          type="button"
          className="coach-notes-export"
          disabled={!item.notes.trim() || exporting}
          onClick={() => void exportNote()}
        >
          Export .md
        </button>
      </div>
    </section>
  );
}
