import { type DragEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WorkspaceDirectoryEntry, WorkspaceFileDocument } from "../shared/contracts";
import { Icon, type IconName } from "./icon";
import {
  dayFolderPath,
  dayKey,
  dayNoteName,
  daysFolderPath,
  formatDayHeading,
  formatFileSize,
  formatWeekdayShort,
  isDayKey,
  newNoteName,
  shiftDay,
  weekDays,
} from "./today-model";
import { WorkspaceMarkdownEditor } from "./workspace-markdown-editor";
import "./today.css";

const ITEM_DRAG_TYPE = "application/x-coach-today-item";
const SAVE_DELAY_MS = 700;

interface TodaySurfaceProps {
  initialDay?: string;
  renderJournalEntries?: (day: string) => ReactNode;
  desktopId: string;
  desktopName: string;
  connected: boolean;
  onConnect: () => void;
  onOpenFile: (entry: WorkspaceDirectoryEntry) => void;
  /** A file or folder moved (desktop-relative paths), so links to it can follow. */
  onMoved?: (from: string, to: string) => void;
  /** Changes when something else wrote into the day folders (Journal's Write a note). */
  refreshToken?: number;
}

type SaveState = "idle" | "pending" | "saving" | "saved" | "error";

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function itemIcon(entry: WorkspaceDirectoryEntry): IconName {
  if (entry.kind === "folder") return "folder";
  if (entry.fileType === "image") return "image";
  if (entry.fileType === "pdf") return "papers";
  if (entry.fileType === "canvas" || entry.fileType === "study") return "canvas";
  if (entry.fileType === "markdown" || entry.fileType === "text") return "text";
  return "file";
}

export function TodaySurface(props: TodaySurfaceProps) {
  if (!props.connected) {
    return (
      <div className="trusted-surface today-surface today-empty-state">
        <Icon name="calendar" />
        <h1>Today</h1>
        <p>
          Connect a local folder to keep a note and files for each day. Everything stays as ordinary
          files in this desktop&apos;s Planner folder.
        </p>
        <button type="button" className="today-primary" onClick={props.onConnect}>
          Connect local folder
        </button>
      </div>
    );
  }
  return <TodayDesk key={props.desktopId} {...props} />;
}

function TodayDesk({
  desktopId,
  desktopName,
  onOpenFile,
  onMoved,
  refreshToken,
  initialDay,
  renderJournalEntries,
}: TodaySurfaceProps) {
  const api = window.lattice.localWorkspace;
  const [today, setToday] = useState(() => dayKey(new Date()));
  const [day, setDay] = useState(initialDay ?? today);
  const [planner, setPlanner] = useState<string | null>(null);
  const [areas, setAreas] = useState({ Notes: "Notes", Files: "Files" });
  const [entries, setEntries] = useState<WorkspaceDirectoryEntry[]>([]);
  const [weekCounts, setWeekCounts] = useState<Record<string, number>>({});
  const [note, setNote] = useState<WorkspaceFileDocument | null>(null);
  const [draft, setDraft] = useState("");
  const [noteReady, setNoteReady] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [dropDay, setDropDay] = useState<string | null>(null);
  const [filesDropActive, setFilesDropActive] = useState(false);
  const [moveMenu, setMoveMenu] = useState<string | null>(null);
  const [moveMenuUp, setMoveMenuUp] = useState(false);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  // The latest values the debounced saver needs, so a day switch never saves into the wrong day.
  const saveRef = useRef({ day, draft, note, dirty: false, planner });
  saveRef.current = { ...saveRef.current, day, draft, note, planner };
  const saveTimer = useRef<number | null>(null);
  const saving = useRef<Promise<void> | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Roll over at midnight while Coach stays open.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const current = dayKey(new Date());
      setToday((previous) => {
        if (previous === current) return previous;
        setDay((viewing) => (viewing === previous ? current : viewing));
        return current;
      });
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const ensureFolder = useCallback(
    async (relativePath: string) => {
      const segments = relativePath.split("/").filter(Boolean);
      let parent = "";
      for (const segment of segments) {
        const listing = await api.listDirectory({ desktopId, relativePath: parent });
        const existing = listing.entries.find((entry) => entry.name === segment);
        if (!existing) {
          try {
            await api.createEntry({ desktopId, parentPath: parent, name: segment, kind: "folder" });
          } catch (error) {
            // Another window may have created it in the meantime; anything else is real.
            const again = await api.listDirectory({ desktopId, relativePath: parent });
            if (!again.entries.some((entry) => entry.name === segment)) throw error;
          }
        } else if (existing.kind !== "folder") {
          throw new Error(`${segment} exists here as a file, so Coach cannot use it as a folder.`);
        }
        parent = parent ? `${parent}/${segment}` : segment;
      }
    },
    [api, desktopId],
  );

  const listDay = useCallback(
    async (plannerFolder: string, key: string) => {
      try {
        const listing = await api.listDirectory({
          desktopId,
          relativePath: dayFolderPath(plannerFolder, key),
        });
        return listing.entries;
      } catch {
        return [];
      }
    },
    [api, desktopId],
  );

  const refreshWeek = useCallback(
    async (plannerFolder: string, key: string) => {
      let existingDays = new Set<string>();
      try {
        const listing = await api.listDirectory({
          desktopId,
          relativePath: daysFolderPath(plannerFolder),
        });
        existingDays = new Set(
          listing.entries.filter((entry) => entry.kind === "folder").map((entry) => entry.name),
        );
      } catch {
        // No Days folder yet: every count is zero.
      }
      const counts: Record<string, number> = {};
      await Promise.all(
        weekDays(key).map(async (candidate) => {
          if (!existingDays.has(candidate)) return;
          const items = await listDay(plannerFolder, candidate);
          counts[candidate] = items.filter(
            (entry) => entry.name !== dayNoteName(candidate) || entry.size > 0,
          ).length;
        }),
      );
      if (mounted.current) setWeekCounts(counts);
    },
    [api, desktopId, listDay],
  );

  const refreshDay = useCallback(
    async (plannerFolder: string, key: string) => {
      const items = await listDay(plannerFolder, key);
      if (!mounted.current || saveRef.current.day !== key) return items;
      setEntries(items);
      return items;
    },
    [listDay],
  );

  // Find this desktop's Planner folder once.
  useEffect(() => {
    let cancelled = false;
    void api
      .listDirectory({ desktopId, relativePath: "" })
      .then((listing) => {
        if (cancelled) return;
        setPlanner(listing.areaFolders?.Planner ?? "Planner");
        setAreas({
          Notes: listing.areaFolders?.Notes ?? "Notes",
          Files: listing.areaFolders?.Files ?? "Files",
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) setMessage(errorText(error, "Coach could not open this desktop's folder."));
      });
    return () => {
      cancelled = true;
    };
  }, [api, desktopId]);

  const flushSave = useCallback(async () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    while (saving.current) await saving.current;
    const pending = saveRef.current;
    if (!pending.dirty || pending.planner === null) return;
    const { day: key, draft: content, planner: plannerFolder } = pending;
    let current = pending.note;
    saveRef.current.dirty = false;
    const run = (async () => {
      setSaveState("saving");
      try {
        if (!current) {
          if (!content.trim()) {
            setSaveState("idle");
            return;
          }
          const folder = dayFolderPath(plannerFolder, key);
          await ensureFolder(folder);
          let created: WorkspaceDirectoryEntry | null = null;
          try {
            created = (
              await api.createEntry({
                desktopId,
                parentPath: folder,
                name: key,
                kind: "file",
                fileType: "markdown",
              })
            ).created;
          } catch {
            // The note was created elsewhere since this day was opened; save over that version.
          }
          current = await api.readFile({
            desktopId,
            relativePath: created?.relativePath ?? `${folder}/${dayNoteName(key)}`,
          });
        }
        const saved = await api.saveFile({
          desktopId,
          relativePath: current.relativePath,
          content,
          expectedUpdatedAt: current.updatedAt,
        });
        if (!mounted.current) return;
        if (saveRef.current.day === key) {
          setNote(saved);
          saveRef.current.note = saved;
        }
        setSaveState(saveRef.current.dirty ? "pending" : "saved");
        void refreshWeek(plannerFolder, key);
      } catch (error) {
        if (!mounted.current) return;
        saveRef.current.dirty = saveRef.current.day === key;
        setSaveState("error");
        setMessage(errorText(error, "Coach could not save today's note."));
      }
    })();
    saving.current = run;
    try {
      await run;
    } finally {
      saving.current = null;
    }
  }, [api, desktopId, ensureFolder, refreshWeek]);

  // Save on the way out, so switching surfaces never loses typing.
  useEffect(() => () => void flushSave(), [flushSave]);

  // Load the viewed day whenever it changes.
  useEffect(() => {
    if (planner === null) return;
    let cancelled = false;
    setNoteReady(false);
    setMoveMenu(null);
    setMessage("");
    void (async () => {
      const items = await refreshDay(planner, day);
      void refreshWeek(planner, day);
      const noteEntry = items.find((entry) => entry.name === dayNoteName(day));
      let document: WorkspaceFileDocument | null = null;
      if (noteEntry) {
        try {
          document = await api.readFile({ desktopId, relativePath: noteEntry.relativePath });
        } catch (error) {
          if (!cancelled) setMessage(errorText(error, "Coach could not open this day's note."));
        }
      }
      if (cancelled || !mounted.current) return;
      setNote(document);
      setDraft(document?.content ?? "");
      saveRef.current = {
        day,
        draft: document?.content ?? "",
        note: document,
        dirty: false,
        planner,
      };
      setSaveState("idle");
      setNoteReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [api, day, desktopId, planner, refreshDay, refreshWeek]);

  // Pick up notes written from Journal without reloading the day note being edited.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshToken is the trigger.
  useEffect(() => {
    if (!refreshToken || planner === null) return;
    void refreshDay(planner, saveRef.current.day);
    void refreshWeek(planner, saveRef.current.day);
  }, [refreshToken]);

  const goToDay = async (key: string) => {
    if (!isDayKey(key) || key === day) return;
    await flushSave();
    setDay(key);
  };

  const changeDraft = (content: string) => {
    setDraft(content);
    saveRef.current.draft = content;
    saveRef.current.dirty = true;
    setSaveState("pending");
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void flushSave(), SAVE_DELAY_MS);
  };

  const otherItems = useMemo(
    () => entries.filter((entry) => entry.name !== dayNoteName(day)),
    [entries, day],
  );

  // Small previews for images that belong to the day.
  useEffect(() => {
    let cancelled = false;
    for (const entry of otherItems) {
      if (entry.fileType !== "image" || thumbnails[entry.relativePath] || entry.size > 8_000_000)
        continue;
      void api
        .readAsset({ desktopId, path: entry.relativePath, scope: "desktop" })
        .then((asset) => {
          if (!cancelled && mounted.current)
            setThumbnails((current) => ({ ...current, [entry.relativePath]: asset.dataUrl }));
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [api, desktopId, otherItems, thumbnails]);

  const runAction = async (work: () => Promise<void>) => {
    if (busy || planner === null) return;
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (error) {
      setMessage(errorText(error, "That did not work. Refresh and try again."));
    } finally {
      if (mounted.current) {
        setBusy(false);
        await refreshDay(planner, saveRef.current.day);
        void refreshWeek(planner, saveRef.current.day);
      }
    }
  };

  const moveEntry = (entry: WorkspaceDirectoryEntry, destination: string, label: string) =>
    runAction(async () => {
      await ensureFolder(destination);
      const moved = await api.renameEntry({
        desktopId,
        relativePath: entry.relativePath,
        newName: entry.name,
        parentPath: destination,
        kind: entry.kind,
        expectedUpdatedAt: entry.updatedAt,
      });
      onMoved?.(moved.fromPath, moved.toPath);
      setMoveMenu(null);
      setMessage(`Moved ${entry.title || entry.name} to ${label}.`);
    });

  const moveToDay = (entry: WorkspaceDirectoryEntry, key: string) => {
    if (planner === null || !isDayKey(key) || key === day) return;
    void moveEntry(entry, dayFolderPath(planner, key), formatDayHeading(key, today).detail);
  };

  const addNote = () =>
    runAction(async () => {
      if (planner === null) return;
      const folder = dayFolderPath(planner, day);
      await ensureFolder(folder);
      const result = await api.createEntry({
        desktopId,
        parentPath: folder,
        name: newNoteName(new Date()),
        kind: "file",
        fileType: "markdown",
        allocateAvailableName: true,
      });
      onOpenFile(result.created);
    });

  const addExternalFiles = (paths: string[]) => {
    const sources = paths.filter(Boolean).map((path) => ({ origin: "external" as const, path }));
    if (!sources.length) {
      setMessage("Coach could not read where those files are. Try adding them with Add files.");
      return;
    }
    void runAction(async () => {
      if (planner === null) return;
      const folder = dayFolderPath(planner, day);
      await ensureFolder(folder);
      const result = await api.pasteEntries({
        desktopId,
        relativePath: folder,
        sources,
        mode: "apply",
        operation: "copy",
      });
      const blocked = result.plan.filter((item) => item.blocked);
      setMessage(
        blocked.length
          ? `Added ${result.pasted}. Skipped ${blocked.map((item) => `${item.name} (${item.blocked})`).join(", ")}.`
          : `Added ${result.pasted} ${result.pasted === 1 ? "file" : "files"} to this day. Originals were copied, not moved.`,
      );
    });
  };

  const filesFromDrop = (event: DragEvent) =>
    Array.from(event.dataTransfer.files, (file) => {
      try {
        return api.pathForDroppedFile(file);
      } catch {
        return "";
      }
    });

  const draggedEntry = (event: DragEvent) => {
    const path = event.dataTransfer.getData(ITEM_DRAG_TYPE);
    return otherItems.find((entry) => entry.relativePath === path) ?? null;
  };

  const heading = formatDayHeading(day, today);
  const week = weekDays(day);
  const saveLabel =
    saveState === "pending" || saveState === "saving"
      ? "Saving…"
      : saveState === "saved"
        ? "Saved"
        : saveState === "error"
          ? "Not saved"
          : note
            ? "Saved"
            : "";

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the whole day is a drop target for files from the file manager; Add files is the keyboard path.
    <div
      className={`trusted-surface today-surface ${filesDropActive ? "files-drop-active" : ""}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setFilesDropActive(true);
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setFilesDropActive(false);
      }}
      onDrop={(event) => {
        setFilesDropActive(false);
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        addExternalFiles(filesFromDrop(event));
      }}
    >
      <header className="today-header">
        <div className="today-title">
          {!renderJournalEntries && <span className="today-kicker">{desktopName}</span>}
          <h1>{renderJournalEntries ? new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
            weekday:"long",day:"numeric",month:"long",
          }) : heading.title}</h1>
          {!renderJournalEntries && <p>{heading.detail}</p>}
        </div>
        <div className="today-nav">
          <button
            type="button"
            aria-label="Previous day"
            onClick={() => void goToDay(shiftDay(day, -1))}
          >
            <Icon name="arrow-left" />
          </button>
          <button
            type="button"
            className="today-jump"
            disabled={day === today}
            onClick={() => void goToDay(today)}
          >
            Today
          </button>
          <button
            type="button"
            aria-label="Next day"
            onClick={() => void goToDay(shiftDay(day, 1))}
          >
            <Icon name="arrow-right" />
          </button>
          <label className="today-date-picker">
            <span className="sr-only">Go to date</span>
            <Icon name="calendar" />
            <input type="date" value={day} onChange={(event) => void goToDay(event.target.value)} />
          </label>
        </div>
      </header>

      <nav className="today-week" aria-label="This week">
        {week.map((key) => {
          const label = formatWeekdayShort(key);
          const count = weekCounts[key] ?? 0;
          return (
            <button
              type="button"
              key={key}
              className={[
                "today-week-day",
                key === day ? "selected" : "",
                key === today ? "is-today" : "",
                dropDay === key ? "drop-target" : "",
              ].join(" ")}
              aria-current={key === day ? "date" : undefined}
              aria-label={`${formatDayHeading(key, today).detail}, ${count} ${count === 1 ? "item" : "items"}`}
              onClick={() => void goToDay(key)}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes(ITEM_DRAG_TYPE) || key === day) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setDropDay(key);
              }}
              onDragLeave={() => setDropDay((current) => (current === key ? null : current))}
              onDrop={(event) => {
                setDropDay(null);
                const entry = draggedEntry(event);
                if (!entry) return;
                event.preventDefault();
                event.stopPropagation();
                moveToDay(entry, key);
              }}
            >
              <span className="today-week-name">{label.weekday}</span>
              <span className="today-week-number">{label.day}</span>
              <span className="today-week-dot" aria-hidden="true">
                {count > 0 ? (count > 9 ? "9+" : count) : ""}
              </span>
            </button>
          );
        })}
      </nav>

      {message && (
        <div className="today-message" role="status">
          <span>{message}</span>
          <button type="button" aria-label="Dismiss" onClick={() => setMessage("")}>
            <Icon name="close" />
          </button>
        </div>
      )}

      {renderJournalEntries?.(day)}

      <section className="today-note" aria-label={`Note for ${heading.detail}`}>
        <div className="today-section-header">
          <h2>Day note</h2>
          <span className={`today-save-state ${saveState}`} aria-live="polite">
            {saveLabel}
          </span>
        </div>
        {/* biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: a pointer convenience only; each line is already its own focusable text field. */}
        <div
          className="today-note-body"
          onClick={(event) => {
            const target = event.target as HTMLElement;
            if (target.closest("textarea, button, a, input")) return;
            const lines =
              event.currentTarget.querySelectorAll<HTMLTextAreaElement>("textarea.ws-view-line");
            const last = lines[lines.length - 1];
            if (!last) return;
            last.focus();
            last.setSelectionRange(last.value.length, last.value.length);
          }}
        >
          {noteReady ? (
            <>
              {!draft && (
                <p className="today-note-placeholder" aria-hidden="true">
                  Write anything about this day. Use “- [ ] ” for a task.
                </p>
              )}
              <WorkspaceMarkdownEditor content={draft} onChange={changeDraft} />
            </>
          ) : (
            <p className="today-note-loading">Opening…</p>
          )}
        </div>
      </section>

      <section className="today-items" aria-label="Notes and files for this day">
        <div className="today-section-header">
          <h2>
            Notes &amp; files <span className="today-count">{otherItems.length}</span>
          </h2>
          <div className="today-item-actions">
            <button type="button" disabled={busy} onClick={() => void addNote()}>
              <Icon name="plus" /> New note
            </button>
            <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
              <Icon name="file" /> Add files
            </button>
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                addExternalFiles(
                  files.map((file) => {
                    try {
                      return api.pathForDroppedFile(file);
                    } catch {
                      return "";
                    }
                  }),
                );
              }}
            />
          </div>
        </div>

        {otherItems.length === 0 ? (
          <p className="today-items-empty">
            Drop files here, or add a separate note. Drag any item onto another day above to move
            it.
          </p>
        ) : (
          <ul className="today-item-list">
            {otherItems.map((entry) => (
              <li
                key={entry.relativePath}
                className="today-item"
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData(ITEM_DRAG_TYPE, entry.relativePath);
                  event.dataTransfer.effectAllowed = "move";
                }}
              >
                <span className="today-item-grip" aria-hidden="true">
                  <Icon name="move" />
                </span>
                {thumbnails[entry.relativePath] ? (
                  <img className="today-item-thumb" src={thumbnails[entry.relativePath]} alt="" />
                ) : (
                  <span className={`today-item-icon ${entry.fileType}`} aria-hidden="true">
                    <Icon name={itemIcon(entry)} />
                  </span>
                )}
                <button
                  type="button"
                  className="today-item-open"
                  onClick={() => onOpenFile(entry)}
                  title="Open in Files & Inbox"
                >
                  <strong>{entry.title || entry.name}</strong>
                  <span>
                    {entry.title && entry.title !== entry.name ? `${entry.name} · ` : ""}
                    {entry.kind === "folder" ? "Folder" : formatFileSize(entry.size)}
                  </span>
                </button>
                <div className="today-item-move">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={moveMenu === entry.relativePath}
                    disabled={busy}
                    onClick={(event) => {
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setMoveMenuUp(bounds.bottom + 300 > window.innerHeight);
                      setMoveMenu((current) =>
                        current === entry.relativePath ? null : entry.relativePath,
                      );
                    }}
                  >
                    Move
                    <Icon name="chevron-down" />
                  </button>
                  {moveMenu === entry.relativePath && planner !== null && (
                    <div className={`today-move-menu ${moveMenuUp ? "up" : ""}`} role="menu">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => moveToDay(entry, shiftDay(day, 1))}
                      >
                        Next day
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => moveToDay(entry, shiftDay(day, -1))}
                      >
                        Previous day
                      </button>
                      {day !== today && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => moveToDay(entry, today)}
                        >
                          Today
                        </button>
                      )}
                      <label className="today-move-date">
                        <span>Another day</span>
                        <input
                          type="date"
                          onChange={(event) => moveToDay(entry, event.target.value)}
                        />
                      </label>
                      <hr />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void moveEntry(entry, areas.Notes, "Notes")}
                      >
                        Keep in Notes
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void moveEntry(entry, areas.Files, "Files")}
                      >
                        Keep in Files
                      </button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {filesDropActive && (
          <div className="today-drop-hint" aria-hidden="true">
            Drop to copy into {heading.title.toLowerCase() === "today" ? "today" : heading.detail}
          </div>
        )}
      </section>
    </div>
  );
}
