import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  answerStep,
  archiveTask,
  type CalendarEvent,
  type CoachMode,
  type CoachRoutine,
  type CoachTask,
  type CoachTracker,
  carryoverLabel,
  draftReport,
  entryTypeOf,
  isActionable,
  hideRetiredPlan,
  finishTask,
  localTimeOf,
  MAX_NEXT,
  moveTaskToDay,
  newId,
  nextStepIndex,
  normalizeTag,
  notNow,
  openForToday,
  parseStepLines,
  parseTagText,
  planTitles,
  queueNext,
  recordTaskOpened,
  type RoutineRepeat,
  relinkPaths,
  reopenTask,
  savePlan,
  routinePreviews,
  saveRoutineOccurrence,
  setNow,
  shortDayLabel,
  spawnRoutines,
  stepLines,
  type TaskKind,
  type TaskStatus,
  taskStatus,
  type TaskStep,
  toggleStep,
  upcomingEvents,
  updateTaskFields,
} from "../shared/coach-tracker";
import { scheduleInboxItem, selectTodayItem, setTodayFocus } from "../shared/coach-today-list";
import type { PasteWorkspaceSource, WorkspaceDirectoryEntry } from "../shared/contracts";
import { parseIcs } from "../shared/ics-calendar";
import { type CoachStore, localClock } from "./coach-tracker-store";
import {
  CoachTimeline,
  type TimelineFilter,
  JournalModeView,
  RoutinesModeView,
  toggleRoutineOccurrence,
} from "./coach-views";
import { firstHttpsLink } from "./coach-views-model";
import { Icon, type IconName } from "./icon";
import { formatDayHeading, isDayKey, shiftDay } from "./today-model";
import { JournalEntries } from "./coach-journal-entries";
import { CoachTaskDialog, dateLabel, TaskArchive, TaskHistory, TaskSchedule, TaskTitle } from "./coach-task-controls";
import { CoachTaskNotes, type TaskNoteDrafts } from "./coach-task-notes";
import { TodaySurface } from "./today-surface";
import { fileToBase64 } from "./workspace-asset-cache";
import { desktopAreaFolders, ensureWorkspaceFolder } from "./workspace-folders";
import "./coach.css";

/** A one-off request from outside the surface (the Today rail, a shortcut). */
export type CoachRequest = "add-task" | "open-calendar";

export interface CoachSurfaceProps {
  store: CoachStore;
  desktopId: string;
  desktopName: string;
  connected: boolean;
  request: CoachRequest | null;
  onRequestHandled: () => void;
  onConnect: () => void;
  onOpenFile: (entry: WorkspaceDirectoryEntry) => void;
  onOpenUrl: (url: string) => void;
}

const MODE_LABELS: [CoachMode, string][] = [
  ["focus", "Focus"],
  ["timeline", "Timeline"],
];

export const STATUS_LABEL: Record<TaskStatus, string> = {
  done: "Done",
  now: "Now",
  next: "Next",
  due: "Due",
  todo: "To do",
  upcoming: "Upcoming",
};

export function taskIcon(item: CoachTask, status: TaskStatus): IconName {
  if (status === "done") return "check";
  if (item.kind === "reminder") return "timer";
  if (status === "now") return "target";
  if (item.kind === "guided") return "layers";
  return "file";
}

export function statusTone(status: TaskStatus) {
  return status === "done"
    ? "green"
    : status === "due"
      ? "amber"
      : status === "now" || status === "next"
        ? "purple"
        : "";
}

function fileEntry(relativePath: string): WorkspaceDirectoryEntry {
  const name = relativePath.split("/").pop() ?? relativePath;
  return {
    id: relativePath,
    name,
    relativePath,
    kind: "file",
    fileType: "markdown",
    size: 0,
    updatedAt: "",
  };
}

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

function hostOf(link: string) {
  try {
    return new URL(link).hostname.replace(/^www\./, "");
  } catch {
    return link;
  }
}

/**
 * Coach’s title bar: the work views are primary; Browser is one click away and keeps its
 * own tab bar and history. Drawn in the window's top row while Coach is open.
 */
export function CoachHeader({
  mode,
  desktopName,
  onMode,
  onShowBrowser,
  trailing,
}: {
  mode: CoachMode;
  desktopName: string;
  onMode: (mode: CoachMode) => void;
  onShowBrowser: () => void;
  /** Workspace controls before the Browser switch. */
  trailing?: ReactNode;
}) {
  const active = mode === "focus" ? "focus" : "timeline";
  return (
    <div className="coach-titlebar">
      <span className="coach-brand">
        <span className="coach-brand-mark" aria-hidden="true">
          <Icon name="compass" />
        </span>
        <b>Coach</b>
        <span className="coach-brand-desk">{desktopName} workspace</span>
      </span>
      <nav className="coach-modes" aria-label="Coach views">
        {MODE_LABELS.map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={active === key}
            aria-current={active === key ? "page" : undefined}
            onClick={() => onMode(key)}
          >
            {label}
          </button>
        ))}
      </nav>
      <div className="coach-titlebar-controls">
        {trailing}
        <button type="button" className="coach-browser-button" onClick={onShowBrowser}>
          <Icon name="globe" />
          Browser
        </button>
      </div>
    </div>
  );
}

export function CoachSurface(props: CoachSurfaceProps) {
  const { store, connected, request, onRequestHandled } = props;
  const { tracker, update, today } = store;
  const [editing, setEditing] = useState<
    { type: "task"; id: string | null } | { type: "routine"; id: string | null } | null
  >(null);
  /** The task the calendar was opened for; it closes when the owner moves elsewhere. */
  const [calendarFor, setCalendarFor] = useState<{ taskId: string | null } | null>(null);
  const [timelineDay, setTimelineDay] = useState("");
  const [archiveOpen, setArchiveOpen] = useState(false);
  const taskNoteDrafts = useRef<TaskNoteDrafts>(new Map());
  const [timelineFilters, setTimelineFilters] = useState<TimelineFilter[]>(["tasks", "journal"]);
  const [journalDay, setJournalDay] = useState<string>();
  const [preview, setPreview] = useState<CoachTask>();
  const selectedId = tracker.resume.eventId ?? tracker.resume.taskId ?? tracker.focus.now;
  const selectedItem = tracker.tasks.find((item) => item.id === selectedId);
  const shownPreview = !selectedItem && preview?.id === selectedId ? preview : undefined;
  const selectedEvent = tracker.calendar.events.find((item) => item.id === tracker.resume.eventId);
  const calendarOpen =
    calendarFor !== null && tracker.resume.mode === "focus" && calendarFor.taskId === selectedId;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const openCalendar = () => setCalendarFor({ taskId: selectedId });
  const closeCalendar = () => setCalendarFor(null);
  const [notice, setNotice] = useState("");

  // Requests are consumed once, whenever they arrive: before or after this surface mounted.
  useEffect(() => {
    if (!request || !store.ready) return;
    if (request === "add-task") setEditing({ type: "task", id: null });
    else {
      setEditing(null);
      setCalendarFor({ taskId: selectedRef.current });
      update((value) => ({ ...value, resume: { ...value.resume, mode: "focus" } }));
    }
    onRequestHandled();
  }, [request, store.ready, onRequestHandled, update]);

  // Routine confirmations fade on their own; recovery and error messages stay until dismissed.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const mode = tracker.resume.mode;
  const shownNotice = store.error || store.notice || notice;

  if (!connected) {
    return (
      <div className="trusted-surface coach-surface coach-empty">
        <Icon name="target" />
        <h1>Coach</h1>
        <p>
          Connect a local folder to keep your tasks, routines and reports. Everything is saved as
          ordinary files in this desktop&apos;s Planner folder.
        </p>
        <button type="button" className="coach-primary" onClick={props.onConnect}>
          Connect local folder
        </button>
      </div>
    );
  }

  const openTask = (id: string) => {
    setPreview(undefined);
    closeCalendar();
    update((value) => selectTodayItem(value, "task", id, localClock().iso));
  };
  const openPreview = (item: CoachTask) => {
    closeCalendar();
    setPreview(item);
    update((value) => selectTodayItem(value, "task", item.id));
  };
  const setMode = (mode: CoachMode) => {
    closeCalendar();
    setEditing(null);
    update((value) => ({ ...value, resume: { ...value.resume, mode } }));
  };
  const viewDatedNote = (day: string) => {
    setTimelineDay(day);
    setTimelineFilters((filters) =>
      filters.includes("journal") ? filters : [...filters, "journal"],
    );
    setMode("timeline");
  };

  return (
    <div className="trusted-surface coach-surface">
      {shownNotice && (
        <div className={`coach-notice${store.error ? " error" : ""}`} role="status">
          <span>{shownNotice}</span>
          {store.error ? (
            <button type="button" onClick={store.reload}>
              Save and reload
            </button>
          ) : (
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => {
                setNotice("");
                store.dismissNotice();
              }}
            >
              <Icon name="close" />
            </button>
          )}
        </div>
      )}

      <div className="coach-body">
        {!store.ready && !store.error ? (
          <p className="coach-quiet coach-pad">Opening your tasks…</p>
        ) : editing ? (
          <TaskEditor
            tracker={tracker}
            today={today}
            editing={editing}
            onCancel={() => setEditing(null)}
            onSave={(change, message, spawnToday) => {
              update((value) =>
                spawnToday ? spawnRoutines(change(value), today, localClock().iso) : change(value),
              );
              setEditing(null);
              setNotice(message);
            }}
          />
        ) : mode === "timeline" || mode === "spread" ? (
          <CoachTimeline
            desktopId={props.desktopId}
            tracker={tracker}
            today={today}
            date={timelineDay}
            onDate={setTimelineDay}
            filters={timelineFilters}
            onFilters={setTimelineFilters}
            onOpen={openTask}
            onEvent={(id) => {
              closeCalendar();
              update((value) => selectTodayItem(value, "event", id));
            }}
            onPreview={openPreview}
            onOpenFile={props.onOpenFile}
            onDay={(day) => {
              setJournalDay(day);
              update((value) => ({
                ...value,
                resume: { ...value.resume, mode: "journal", journal: "today" },
              }));
            }}
            onRoutines={() => setMode("routines")}
            onArchive={() => setArchiveOpen(true)}
            onPreferences={(spread) =>
              update((value) => ({ ...value, resume: { ...value.resume, spread } }))
            }
          />
        ) : mode === "journal" ? (
          <JournalModeView
            key={props.desktopId}
            desktopId={props.desktopId}
            tracker={tracker}
            today={today}
            view={tracker.resume.journal ?? "today"}
            onView={(journal) =>
              update((value) => ({ ...value, resume: { ...value.resume, journal } }))
            }
            onOpenFile={props.onOpenFile}
            onBack={() => setMode("timeline")}
            renderDay={(refreshToken) => (
              <TodaySurface
                desktopId={props.desktopId}
                desktopName={props.desktopName}
                initialDay={journalDay}
                connected={connected}
                onConnect={props.onConnect}
                onOpenFile={props.onOpenFile}
                onMoved={(from, to) => update((value) => relinkPaths(value, from, to))}
                refreshToken={refreshToken}
                renderJournalEntries={(day) => <JournalEntries key={day} day={day} store={store} />}
              />
            )}
          />
        ) : mode === "routines" ? (
          <RoutinesModeView
            tracker={tracker}
            today={today}
            view={tracker.resume.routines ?? "today"}
            onView={(routines) =>
              update((value) => ({ ...value, resume: { ...value.resume, routines } }))
            }
            onToggle={(id) => update((value) => toggleRoutineOccurrence(value, id, today))}
            onOpen={openTask}
            onAdd={() => setEditing({ type: "routine", id: null })}
            onBack={() => setMode("timeline")}
            management={
              <RoutineManagement
                store={store}
                onEdit={(id) => setEditing({ type: "routine", id })}
                onNotice={setNotice}
                onOpen={openTask}
                onPreview={openPreview}
              />
            }
          />
        ) : calendarOpen ? (
          <CalendarView
            store={store}
            onNotice={setNotice}
            onClose={closeCalendar}
            onOpen={openTask}
          />
        ) : selectedEvent ? (
          <CalendarEventDetail event={selectedEvent} store={store} />
        ) : shownPreview ? (
          <RoutinePreview
            key={shownPreview.id}
            item={shownPreview}
            onSave={(notes) => {
              update((value) => {
                const saved = saveRoutineOccurrence(value, shownPreview, today, localClock().iso);
                return saved === value
                  ? value
                  : updateTaskFields(saved, shownPreview.id, { notes });
              });
            }}
            onBack={() => setMode("timeline")}
          />
        ) : selectedItem &&
          (!selectedItem.date ||
            selectedItem.entryType === "note" ||
            selectedItem.entryType === "event") ? (
          <InboxItemDetail
            key={selectedItem.id}
            item={selectedItem}
            store={store}
            desktopId={props.desktopId}
            onOpenFile={props.onOpenFile}
            onOpenUrl={props.onOpenUrl}
            onDated={viewDatedNote}
          />
        ) : (
          <FocusView
            key={`${props.desktopId}:${selectedItem?.id ?? "none"}`}
            {...props}
            noteDrafts={taskNoteDrafts.current}
            onArchive={(id) => {
              update((value) => archiveTask(value, id, localClock().iso));
              setNotice("Archived. Restore it from Timeline → Archive.");
            }}
            onAdd={() => setEditing({ type: "task", id: null })}
            onOpenCalendar={openCalendar}
            onNotice={setNotice}
          />
        )}
      </div>
      {archiveOpen && <TaskArchive key={props.desktopId} store={store} onClose={() => setArchiveOpen(false)} />}
    </div>
  );
}

function RoutinePreview({
  item,
  onSave,
  onBack,
}: {
  item: CoachTask;
  onSave: (notes: string) => void;
  onBack: () => void;
}) {
  const [notes, setNotes] = useState(item.notes);
  return (
    <div className="coach-view coach-inbox-detail">
      <div className="coach-between">
        <h1 className="coach-title">{item.title}</h1>
        <button type="button" onClick={onBack}>
          Back to Timeline
        </button>
      </div>
      <p className="coach-meta">
        {shortDayLabel(item.date)}
        {item.time ? ` · ${item.time}` : ""} · Scheduled preview
      </p>
      {item.why && <p>{item.why}</p>}
      {item.steps.length > 0 && (
        <ul>
          {item.steps.map((step) => (
            <li key={step.id}>{step.title}</li>
          ))}
        </ul>
      )}
      <label className="coach-field">
        Notes
        <textarea
          rows={5}
          value={notes}
          maxLength={20_000}
          onChange={(event) => setNotes(event.currentTarget.value)}
          onBlur={() => {
            if (notes !== item.notes) onSave(notes);
          }}
        />
      </label>
      <button type="button" className="coach-primary" onClick={() => onSave(notes)}>
        Save this occurrence
      </button>
    </div>
  );
}

const workspaceFileDragType = "application/x-coach-workspace-entry";
const maxClipboardImageBytes = 16 * 1024 * 1024;
const clipboardImageTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

function ItemAttachments({
  item,
  store,
  desktopId,
  onOpenFile,
  pageGestures = false,
}: {
  item: CoachTask;
  store: CoachStore;
  desktopId: string;
  onOpenFile: CoachSurfaceProps["onOpenFile"];
  pageGestures?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [status, setStatus] = useState("");
  const inFlight = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const capacity = 100 - (item.attachments?.length ?? 0);
  const { update } = store;
  const itemId = item.id;
  const attach = useCallback(
    async (files: File[], paths: PasteWorkspaceSource[] = []) => {
      if (inFlight.current || (!files.length && !paths.length)) return;
      if (!capacity) {
        setStatus("This item already has 100 attachments.");
        return;
      }
      inFlight.current = true;
      setBusy(true);
      setStatus("");
      try {
        const api = window.lattice.localWorkspace;
        const sources = paths.slice(0, capacity);
        const images: { mime: string; base64: string }[] = [];
        let remainingBytes = maxClipboardImageBytes;
        const selected = files.slice(0, capacity - sources.length);
        let skipped = paths.length + files.length - sources.length - selected.length;
        for (const file of selected) {
          const path = api.pathForDroppedFile(file);
          if (path) sources.push({ origin: "external", path });
          else if (
            clipboardImageTypes.has(file.type) &&
            file.size &&
            file.size <= remainingBytes &&
            images.length < 10
          ) {
            images.push({ mime: file.type, base64: await fileToBase64(file) });
            remainingBytes -= file.size;
          } else skipped++;
        }
        if (!sources.length && !images.length) {
          throw new Error("Choose files or paste an image up to 16 MB.");
        }
        const areas = await desktopAreaFolders(desktopId);
        const folder = `${areas.Planner}/Coach/Attachments/item-${encodeURIComponent(itemId)}`;
        await ensureWorkspaceFolder(desktopId, folder);
        const result = await api.pasteEntries({
          desktopId,
          relativePath: folder,
          sources,
          ...(images.length ? { images } : {}),
          filesOnly: true,
          mode: "apply",
          operation: "copy",
        });
        const added = result.plan
          .filter((row) => row.pasted)
          .map((row) => `${folder}/${row.finalName}`);
        update((value) => {
          const current = value.tasks.find((task) => task.id === itemId);
          if (!current || !added.length) return value;
          return updateTaskFields(value, itemId, {
            attachments: [...new Set([...(current.attachments ?? []), ...added])].slice(0, 100),
          });
        });
        skipped += result.blocked;
        setStatus(
          [
            added.length
              ? `Attached ${added.length} ${added.length === 1 ? "file" : "files"}.`
              : "No files attached.",
            skipped ? `${skipped} skipped.` : "",
          ]
            .filter(Boolean)
            .join(" "),
        );
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "Coach could not attach those files.");
      } finally {
        inFlight.current = false;
        setBusy(false);
      }
    },
    [capacity, desktopId, itemId, update],
  );

  useEffect(() => {
    if (!pageGestures) return;
    const region = toolbar.current?.closest<HTMLElement>(".coach-body");
    if (!region) return;
    let pendingPaste: number | undefined;
    let disposed = false;
    const clipboardPaths = async () => {
      try {
        const paths = await window.lattice.localWorkspace.clipboardFiles();
        if (!disposed)
          await attach(
            [],
            paths.map((path) => ({ origin: "external", path })),
          );
      } catch {
        if (!disposed) setStatus("Coach could not read files from the clipboard.");
      }
    };
    const cancelPendingPaste = () => window.clearTimeout(pendingPaste);
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== "v" ||
        document.querySelector("dialog[open]")
      )
        return;
      if (
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.closest("input, textarea, select"))
      )
        return;
      cancelPendingPaste();
      pendingPaste = window.setTimeout(() => void clipboardPaths(), 50);
    };
    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data || document.querySelector("dialog[open]")) return;
      const files = Array.from(data.files);
      if (files.length) {
        cancelPendingPaste();
        event.preventDefault();
        void attach(files);
      } else {
        const hasFileUri = data
          .getData("text/uri-list")
          .split(/\r?\n/)
          .some((uri) => uri.startsWith("file:"));
        if (!data.getData("text/plain") || hasFileUri) {
          cancelPendingPaste();
          if (hasFileUri) event.preventDefault();
          void clipboardPaths();
        }
      }
    };
    const fileDrag = (event: DragEvent) =>
      event.dataTransfer?.types.some((type) => type === "Files" || type === workspaceFileDragType);
    const onDragOver = (event: DragEvent) => {
      if (!fileDrag(event) || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setDropping(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (!(event.relatedTarget instanceof Node) || !region.contains(event.relatedTarget))
        setDropping(false);
    };
    const onDrop = (event: DragEvent) => {
      setDropping(false);
      if (!fileDrag(event) || !event.dataTransfer || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      const path = event.dataTransfer.getData(workspaceFileDragType);
      if (path) void attach([], [{ origin: "workspace", path }]);
      else void attach(Array.from(event.dataTransfer.files));
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("paste", onPaste, true);
    region.addEventListener("dragover", onDragOver);
    region.addEventListener("dragleave", onDragLeave);
    region.addEventListener("drop", onDrop);
    return () => {
      disposed = true;
      cancelPendingPaste();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("paste", onPaste, true);
      region.removeEventListener("dragover", onDragOver);
      region.removeEventListener("dragleave", onDragLeave);
      region.removeEventListener("drop", onDrop);
    };
  }, [attach, pageGestures]);

  return (
    <div
      className="coach-actions coach-item-attachments"
      ref={toolbar}
      data-drop-active={dropping || undefined}
    >
      {item.attachments?.map((path) => (
        <button
          type="button"
          key={path}
          onClick={async () => {
            try {
              const parent = path.slice(0, path.lastIndexOf("/"));
              const listing = await window.lattice.localWorkspace.listDirectory({
                desktopId,
                relativePath: parent,
              });
              const entry = listing.entries.find((row) => row.relativePath === path);
              if (entry) onOpenFile(entry);
              else setStatus("Coach could not find that attachment.");
            } catch {
              setStatus("Coach could not open that attachment.");
            }
          }}
        >
          {path.split("/").at(-1)}
        </button>
      ))}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void attach(files);
        }}
      />
      <button
        type="button"
        className="coach-attach-button"
        disabled={busy || (item.attachments?.length ?? 0) >= 100}
        onClick={() => picker.current?.click()}
      >
        {busy ? "Attaching…" : "Attach files"}
      </button>
      {dropping ? (
        <small role="status">Drop to attach</small>
      ) : status ? (
        <small role="status">{status}</small>
      ) : null}
    </div>
  );
}

function InboxItemDetail({
  item,
  store,
  desktopId,
  onOpenFile,
  onOpenUrl,
  onDated,
}: {
  item: CoachTask;
  store: CoachStore;
  desktopId: string;
  onOpenFile: CoachSurfaceProps["onOpenFile"];
  onOpenUrl: CoachSurfaceProps["onOpenUrl"];
  onDated: (date: string) => void;
}) {
  const { today, update } = store;
  const [date, setDate] = useState(item.date);
  const [time, setTime] = useState(item.time ?? "");
  const [end, setEnd] = useState(item.endTime ?? "");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [problem, setProblem] = useState("");
  const type = entryTypeOf(item);
  const isEvent = type === "event";
  const isNote = type === "note";
  const complete = isActionable(item);
  const schedule = (day: string) => {
    if ((day && !isDayKey(day)) || (isEvent && !day)) {
      setProblem("Choose a valid date.");
      return;
    }
    if (isEvent && end && (!time || end < time)) {
      setProblem("Choose an end time after the start time.");
      return;
    }
    setProblem("");
    update((value) => {
      const moved = !item.date && day ? scheduleInboxItem(value, item.id, day, today) : value;
      return updateTaskFields(moved, item.id, {
        date: day,
        journalDay: item.journalDay ?? (isNote && day ? day : undefined),
        time: day && time ? time : undefined,
        endTime: isEvent && end ? end : undefined,
      });
    });
    setDate(day);
    if (isNote && day) onDated(day);
  };
  return (
    <div className="coach-view coach-inbox-detail">
      <h1 className="coach-title">{item.title}</h1>
      <div className="coach-meta">
        {isNote ? "Note" : isEvent ? "Event" : "To-do"} ·{" "}
        {item.date ? shortDayLabel(item.date) : "Inbox"}
        {item.time
          ? ` · ${item.time}${item.endTime ? `–${item.endTime}` : ""}`
          : isEvent
            ? " · All day"
            : ""}
        {item.routineId && " · Saved occurrence"}
        {complete && item.doneAt && " · Completed"}
      </div>
      <label className="coach-field">
        Notes
        <textarea
          rows={5}
          maxLength={20_000}
          value={item.notes}
          onChange={(event) => {
            const notes = event.currentTarget.value;
            update((value) =>
              updateTaskFields(value, item.id, {
                notes,
                link: firstHttpsLink(notes) ?? firstHttpsLink(item.title),
              }),
            );
          }}
        />
      </label>
      <div className="coach-actions">
        {!isEvent && item.date !== today && (
          <button type="button" onClick={() => schedule(today)}>
            {isNote ? "Put on Today" : "Add to Today"}
          </button>
        )}
        {isNote && (
          <button
            type="button"
            className="coach-primary"
            onClick={() =>
              update((value) => updateTaskFields(value, item.id, {
                entryType: "task",
                journalDay: item.journalDay ?? (item.date || undefined),
              }))
            }
          >
            Turn into to-do
          </button>
        )}
        {isEvent && (
          <button
            type="button"
            onClick={() =>
              update((value) =>
                updateTaskFields(value, item.id, {
                  checkable: complete ? undefined : true,
                  doneAt: undefined,
                }),
              )
            }
          >
            {complete ? "Remove checkbox" : "Add checkbox"}
          </button>
        )}
        {isEvent && complete && item.date === today && !item.doneAt && (
          <button
            type="button"
            aria-pressed={store.tracker.focus.now === item.id}
            onClick={() => update((value) => setTodayFocus(value, "task", item.id, today))}
          >
            Focus item
          </button>
        )}
        {complete && (
          <button
            type="button"
            onClick={() =>
              update((value) => {
                const changed = item.doneAt
                  ? reopenTask(value, item.id)
                  : finishTask(value, item.id, { at: localClock().iso }, today);
                return { ...changed, resume: value.resume };
              })
            }
          >
            {item.doneAt ? "Reopen" : "Mark done"}
          </button>
        )}
      </div>
      <details>
        <summary>Schedule</summary>
        <form
          className="coach-entry-schedule"
          onSubmit={(event) => {
            event.preventDefault();
            schedule(date);
          }}
        >
          <label>
            Date
            <input
              type="date"
              value={date}
              onChange={(event) => setDate(event.currentTarget.value)}
            />
          </label>
          <label>
            {isEvent ? "Start" : "Time"}
            <input
              type="time"
              value={time}
              onChange={(event) => setTime(event.currentTarget.value)}
            />
          </label>
          {isEvent && (
            <label>
              End
              <input
                type="time"
                value={end}
                onChange={(event) => setEnd(event.currentTarget.value)}
              />
            </label>
          )}
          <button type="submit">Save schedule</button>
          {problem && (
            <small className="coach-problem" role="alert">
              {problem}
            </small>
          )}
        </form>
      </details>
      <ItemAttachments item={item} store={store} desktopId={desktopId} onOpenFile={onOpenFile} />
      <div className="coach-actions">
        {item.link && (
          <button
            type="button"
            onClick={() => {
              if (item.link) onOpenUrl(item.link);
            }}
          >
            Open link
          </button>
        )}
        {item.inboxPath && (
          <button
            type="button"
            onClick={() => {
              if (item.inboxPath) onOpenFile(fileEntry(item.inboxPath));
            }}
          >
            Open original
          </button>
        )}
        {confirmRemove ? (
          <>
            <button type="button" onClick={() => update((value) => archiveTask(value, item.id, localClock().iso))}>
              Archive item
            </button>
            <button type="button" onClick={() => setConfirmRemove(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirmRemove(true)}>
            Archive
          </button>
        )}
      </div>
    </div>
  );
}

function useCalendarImport(store: CoachStore, onNotice: (message: string) => void) {
  const input = useRef<HTMLInputElement>(null);
  const element = (
    <input
      ref={input}
      type="file"
      accept=".ics,text/calendar"
      hidden
      onChange={async (event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        if (file.size > 10_000_000) {
          onNotice("That calendar file is larger than 10 MB.");
          return;
        }
        const events = parseIcs(await file.text(), store.today, 14);
        store.update((value) => {
          const completed = new Map(value.calendar.events.map((item) => [item.id, item.doneAt]));
          return {
            ...value,
            resume: events.some((item) => item.id === value.resume.eventId)
              ? value.resume : { ...value.resume, eventId: undefined },
            calendar: { importedAt: localClock().iso, source: file.name.slice(0, 200),
              events: events.map((item) => ({ ...item, doneAt: completed.get(item.id) })),
            },
          };
        });
        onNotice(`Imported ${events.length} events for the next two weeks.`);
      }}
    />
  );
  return { element, open: () => input.current?.click() };
}

/** The first open calendar step of a task, if it has one. */
function calendarStep(task: CoachTask | null): { step: TaskStep; index: number } | null {
  if (!task || task.doneAt) return null;
  const index = task.steps.findIndex((item) => item.action === "calendar" && !item.doneAt);
  const step = index >= 0 ? task.steps[index] : undefined;
  return step ? { step, index } : null;
}

/** Today's calendar, opened from the next-step card or the Today rail. */
function CalendarView({
  store,
  onNotice,
  onClose,
  onOpen,
}: {
  store: CoachStore;
  onNotice: (message: string) => void;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const { tracker, today, update } = store;
  const events = [
    ...upcomingEvents(tracker, today),
    ...tracker.tasks
      .filter((item) => item.entryType === "event" && item.date === today)
      .map((item) => ({
        id: item.id,
        start: item.time,
        end: item.endTime,
        title: item.title,
        location: undefined,
        local: true as const,
      })),
  ].sort((left, right) => (left.start ?? "").localeCompare(right.start ?? ""));
  const picker = useCalendarImport(store, onNotice);
  const selected =
    tracker.tasks.find((item) => item.id === (tracker.resume.taskId ?? tracker.focus.now)) ?? null;
  const pending = calendarStep(selected);
  const heading = formatDayHeading(today, today);
  return (
    <div className="coach-focus coach-calendar">
      <span className="coach-kicker">{heading.detail.split(",").slice(0, 2).join(",")}</span>
      <h1 className="coach-title">Calendar</h1>
      {events.length === 0 ? (
        <p className="coach-quiet">Nothing on the calendar today.</p>
      ) : (
        <ul className="coach-agenda">
          {events.map((item) => (
            <li key={"local" in item ? `item:${item.id}` : `calendar:${item.id}`}>
              <time>
                {item.start ? `${item.start}${item.end ? `–${item.end}` : ""}` : "All day"}
              </time>
              <span>
                {"local" in item ? (
                  <button type="button" onClick={() => onOpen(item.id)}>
                    {item.title}
                  </button>
                ) : (
                  item.title
                )}
                {item.location && <small> · {item.location}</small>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="coach-actions">
        <button
          type="button"
          className={events.length === 0 ? "coach-primary" : ""}
          onClick={picker.open}
        >
          <Icon name="calendar" />{" "}
          {tracker.calendar.importedAt ? "Import a newer file" : "Import calendar file"}
        </button>
        {pending && selected ? (
          <button
            type="button"
            className={events.length > 0 ? "coach-primary" : ""}
            onClick={() => {
              update((value) => toggleStep(value, selected.id, pending.step.id, localClock().iso));
              onClose();
            }}
          >
            Continue to step {Math.min(pending.index + 2, selected.steps.length)}
            <Icon name="arrow-right" />
          </button>
        ) : (
          <button type="button" onClick={onClose}>
            Back to {selected ? selected.title : "Focus"}
          </button>
        )}
      </div>
      {picker.element}
      <p className="coach-quiet coach-small">
        Export your calendar as an .ics file from Outlook, Teams or Google Calendar. Coach reads the
        next two weeks on this computer. Nothing is sent anywhere.
        {tracker.calendar.importedAt &&
          ` Last import ${shortDayLabel(tracker.calendar.importedAt.slice(0, 10))} ${localTimeOf(tracker.calendar.importedAt)} · ${tracker.calendar.events.length} events.`}
      </p>
    </div>
  );
}

function CalendarEventDetail({ event, store }: { event: CalendarEvent; store: CoachStore }) {
  const focused = store.tracker.focus.eventId === event.id;
  return (
    <div className="coach-focus">
      <h1 className="coach-title">{event.title}</h1>
      <div className="coach-detail-meta">
        <span className="coach-meta">
          Calendar · {event.start ? [event.start, event.end].filter(Boolean).join("–") : "All day"}
          {event.doneAt && " · Completed"}
        </span>
        {!event.doneAt && <button type="button" aria-pressed={focused}
          onClick={() => store.update((value) => setTodayFocus(value, "event", event.id, store.today))}>
          {focused ? "In focus" : "Set as focus"}
        </button>}
      </div>
      {event.location && <p>{event.location}</p>}
    </div>
  );
}

function FocusView({
  store,
  desktopId,
  onOpenFile,
  onOpenUrl,
  onArchive,
  noteDrafts,
  onAdd,
  onOpenCalendar,
  onNotice,
}: CoachSurfaceProps & {
  onArchive: (id: string) => void;
  noteDrafts: TaskNoteDrafts;
  onAdd: () => void;
  onOpenCalendar: () => void;
  onNotice: (message: string) => void;
}) {
  const { tracker, update, today } = store;
  const selectedId = tracker.resume.taskId ?? tracker.focus.now;
  const task = tracker.tasks.find((item) => item.id === selectedId) ?? null;
  const [outcome, setOutcome] = useState("");
  const [busy, setBusy] = useState(false);
  const [showChecklist, setShowChecklist] = useState(false);
  const [modal, setModal] = useState<"focus" | "schedule" | null>(null);
  const [completing, setCompleting] = useState(false);
  const completionId = useId();
  const more = useRef<HTMLDetailsElement>(null);

  // Remember where the owner is, so the next launch opens right here.
  useEffect(() => {
    if (!task) return;
    update((value) => {
      const at = localClock().iso;
      const opened = recordTaskOpened(value, task.id, at);
      return opened.resume.taskId === task.id && opened.resume.mode === "focus"
        ? opened
        : {
            ...opened,
            resume: { ...opened.resume, taskId: task.id, mode: "focus", at },
          };
    });
  }, [task, update]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the draft outcome when the task changes.
  useEffect(() => setOutcome(task?.outcome ?? ""), [task?.id]);

  if (!task) {
    return (
      <div className="coach-focus coach-calm">
        <p className="coach-quiet">Select an item in Today.</p>
      </div>
    );
  }

  const isNow = tracker.focus.now === task.id;
  const isNext = tracker.focus.next.includes(task.id);
  const index = nextStepIndex(task);
  const step = index >= 0 ? task.steps[index] : undefined;
  const link = step?.link ?? task.link;
  const doneSteps = task.steps.filter((item) => item.doneAt).length;
  const nowTask = tracker.tasks.find((item) => item.id === tracker.focus.now) ?? null;
  const status = taskStatus(tracker, task, today, localTimeOf(localClock().iso));
  const focusLabel = isNow ? "In focus" : isNext ? "Queued next" : task.setAsideOn === today ? "Later" : "";
  const scheduled = task.date && task.date !== today
    ? shortDayLabel(task.date).replace(/^(\w{3})\w*/, "$1")
    : dateLabel(task.date, today);
  const due = !task.doneAt && (status === "due" || (task.date && task.date < today));
  const openLinkLabel =
    task.routineId === "routine-teams" && task.title === "Open Microsoft Teams"
      ? task.title
      : link
        ? `Open ${hostOf(link)}`
        : "";
  const completionField = (
    <label className="coach-field">
      <span>
        Completion note <small>Optional</small>
      </span>
      <input
        className="coach-outcome"
        value={outcome}
        onChange={(event) => setOutcome(event.target.value)}
        placeholder="Add a short summary"
      />
    </label>
  );
  const leaveForLater = () => {
    update((value) => ({ ...notNow(value, task.id, today), resume: value.resume }));
    onNotice(`“${task.title}” is under Later. It stays on today's list.`);
  };

  const finish = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const at = localClock().iso;
      const content = draftReport(task, { at, outcome, plan: planTitles(tracker, task) });
      const reportPath = await store.writeReport(task, content);
      update((value) => {
        const finished = finishTask(value, task.id, { at, outcome, reportPath }, today);
        return value.resume.taskId === task.id ? finished : { ...finished, resume: value.resume };
      });
      setCompleting(false);
      onNotice("Report saved to today's Journal.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Coach could not save the report.");
    } finally {
      setBusy(false);
    }
  };

  const openSaved = async (relativePath: string) => {
    const found = await store.resolveFile(relativePath);
    if (found) onOpenFile(fileEntry(found));
    else onNotice("That file was moved out of the day folders or removed. Look for it in Files.");
  };

  const closeMore = () => {
    if (more.current) more.current.open = false;
  };
  const toggleFocus = () => update((value) => setTodayFocus(value, "task", task.id, today));
  const placeNext = () => update((value) => queueNext(value, task.id, today));
  const schedule = (day: string, time?: string) => {
    update((value) => {
      const moved =
        day === task.date
          ? value
          : day
            ? moveTaskToDay(value, task.id, day)
            : notNow(value, task.id, today);
      return updateTaskFields({ ...moved, resume: value.resume }, task.id, { date: day, time });
    });
    setModal(null);
  };
  const focusActions = (
    <>
      <button
        type="button"
        onClick={() => {
          toggleFocus();
          closeMore();
          setModal(null);
        }}
      >
        {isNow ? "Clear focus" : "Set as focus"}
      </button>
      {!isNow && (
        <button
          type="button"
          disabled={isNext || tracker.focus.next.length >= MAX_NEXT}
          onClick={() => {
            placeNext();
            closeMore();
            setModal(null);
          }}
        >
          {isNext ? "Queued next" : "Add to Next"}
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          leaveForLater();
          closeMore();
          setModal(null);
        }}
      >
        Leave for later
      </button>
    </>
  );

  return (
    <div className="coach-focus coach-task-layout">
      <div className="coach-task-reading">
        <div className="coach-task-main">
          <div className="coach-task-heading">
            <div>
              {(task.doneAt || !step) && (
                <input
                  type="checkbox"
                  className="coach-task-complete-toggle"
                  aria-label={task.doneAt ? "Reopen task" : "Mark done"}
                  title={task.doneAt ? "Reopen task" : "Mark done"}
                  checked={Boolean(task.doneAt)}
                  disabled={busy}
                  aria-controls={!task.doneAt && completing ? completionId : undefined}
                  onChange={() => {
                    if (task.doneAt) update((value) => reopenTask(value, task.id));
                    else setCompleting((open) => !open);
                  }}
                />
              )}
              <TaskTitle
                title={task.title}
                onSave={(title) => update((value) => updateTaskFields(value, task.id, { title }))}
              />
              <div className="coach-task-summary">
                <button
                  type="button"
                  className="coach-task-date"
                  aria-haspopup="dialog"
                  onClick={() => setModal("schedule")}
                >
                  {[due ? `Due ${scheduled}` : scheduled, task.time].filter(Boolean).join(" · ")}
                </button>
                {!task.doneAt && focusLabel && (
                  <button type="button" aria-haspopup="dialog" onClick={() => setModal("focus")}>
                    {focusLabel}
                  </button>
                )}
              </div>
            </div>
            <div className="coach-task-heading-actions">
              <details className="coach-task-more" ref={more}>
                <summary aria-label="More task actions">•••</summary>
                <div className="coach-task-menu">
                  {!task.doneAt && focusActions}
                  {!task.doneAt && (
                    <button
                      type="button"
                      onClick={() => {
                        schedule(shiftDay(today, 1), task.time);
                        closeMore();
                      }}
                    >
                      Move to tomorrow
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      closeMore();
                      onArchive(task.id);
                    }}
                  >
                    Archive task
                  </button>
                </div>
              </details>
            </div>
          </div>
          <span className="coach-meta">
            {[
              task.kind === "guided" ? "Guided" : task.kind === "reminder" ? "Reminder" : "",
              task.routineId ? "Saved routine occurrence" : "",
              task.project,
              task.assignee,
              task.place,
              ...task.tags.map((tag) => `#${tag}`),
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>

          {task.doneAt ? (
            <section className="coach-completion">
              <div className="coach-actions">
                {nowTask ? (
                  <button
                    type="button"
                    className="coach-primary"
                    onClick={() =>
                      update((value) => ({
                        ...value,
                        resume: { ...value.resume, taskId: value.focus.now },
                      }))
                    }
                  >
                    Continue to {nowTask.title} <Icon name="arrow-right" />
                  </button>
                ) : (
                  <button type="button" className="coach-primary" onClick={onAdd}>
                    <Icon name="plus" /> Add the next task
                  </button>
                )}
              </div>
            </section>
          ) : step ? (
            <section className="coach-card coach-next-card">
              <span className="coach-kicker">
                Next step · {index + 1} of {task.steps.length}
              </span>
              <p className="coach-ask">{step.title}</p>
              {step.prompt && (
                <div className="coach-callout">
                  <b>How to · saved prompt</b>
                  <p>{step.prompt}</p>
                </div>
              )}
              {step.action === "plan" ? (
                <PlanPicker
                  tracker={tracker}
                  task={task}
                  today={today}
                  onAddTask={(title) => {
                    const id = newId("task");
                    update((value) => ({
                      ...value,
                      tasks: [
                        ...value.tasks,
                        {
                          id,
                          title,
                          kind: "todo",
                          date: today,
                          tags: [],
                          steps: [],
                          notes: "",
                          createdAt: localClock().iso,
                        },
                      ],
                    }));
                    return id;
                  }}
                  onSave={(choice) => {
                    update((value) => savePlan(value, task.id, choice, localClock().iso, step.id));
                    onNotice(
                      "Plan saved. When you finish this task, your choice becomes Now and Next.",
                    );
                  }}
                  onLater={leaveForLater}
                />
              ) : step.action === "note" ? (
                <NoteStep
                  key={step.id}
                  initial={step.answer ?? ""}
                  onSave={(answer) =>
                    update((value) => answerStep(value, task.id, step.id, answer, localClock().iso))
                  }
                  onLater={leaveForLater}
                />
              ) : (
                <div className="coach-actions">
                  {step.action === "calendar" && (
                    <button type="button" className="coach-primary" onClick={onOpenCalendar}>
                      <Icon name="calendar" /> Open calendar
                    </button>
                  )}
                  {step.prompt && (
                    <button
                      type="button"
                      className={step.action ? "" : "coach-primary"}
                      onClick={async () =>
                        onNotice(
                          (await copyText(step.prompt ?? ""))
                            ? "Prompt copied."
                            : "Copy did not work; select the text instead.",
                        )
                      }
                    >
                      <Icon name="papers" /> Copy prompt
                    </button>
                  )}
                  {link && (
                    <button
                      type="button"
                      className={step.action || step.prompt ? "" : "coach-primary"}
                      onClick={() => onOpenUrl(link)}
                    >
                      <Icon name="globe" /> {openLinkLabel}
                    </button>
                  )}
                  {step.action !== "calendar" && (
                    <button
                      type="button"
                      className={step.action || step.prompt || link ? "" : "coach-primary"}
                      onClick={() =>
                        update((value) => toggleStep(value, task.id, step.id, localClock().iso))
                      }
                    >
                      <Icon name="check" /> I did this step
                    </button>
                  )}
                  <button type="button" onClick={leaveForLater}>
                    Leave for later
                  </button>
                </div>
              )}
            </section>
          ) : (
            <>
              {link && (
                <div className="coach-actions">
                  <button type="button" onClick={() => onOpenUrl(link)}>
                    <Icon name="globe" /> {openLinkLabel}
                  </button>
                </div>
              )}
              {completing && (
                <form
                  id={completionId}
                  className="coach-completion coach-completion-editor"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void finish();
                  }}
                >
                  {completionField}
                  <div className="coach-actions">
                    <button type="button" onClick={() => setCompleting(false)}>
                      Cancel
                    </button>
                    <button type="submit" className="coach-primary" disabled={busy}>
                      Complete task
                    </button>
                  </div>
                </form>
              )}
            </>
          )}

          {task.steps.length > 0 && (
            <div className="coach-folds">
              <button
                type="button"
                aria-expanded={showChecklist}
                onClick={() => setShowChecklist((value) => !value)}
              >
                Checklist{" "}
                <small>
                  {doneSteps} of {task.steps.length}
                </small>
              </button>
            </div>
          )}

          {showChecklist && task.steps.length > 0 && (
            <ol className="coach-steps">
              {task.steps.map((item, position) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className={item.doneAt ? "done" : position === index ? "current" : ""}
                    onClick={() =>
                      update((value) => toggleStep(value, task.id, item.id, localClock().iso))
                    }
                    title={item.doneAt ? "Mark as not done" : "Mark as done"}
                  >
                    <span className="coach-icon-box">
                      {item.doneAt ? <Icon name="check" /> : position + 1}
                    </span>
                    <span>
                      {item.title}
                      {item.answer && <small> — {item.answer}</small>}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          )}

          <CoachTaskNotes
            item={task}
            store={store}
            desktopId={desktopId}
            drafts={noteDrafts}
            onNotice={onNotice}
            onOpenFile={onOpenFile}
            onOpenUrl={onOpenUrl}
            attachments={<ItemAttachments item={task} store={store} desktopId={desktopId} onOpenFile={onOpenFile} pageGestures />}
          />

          {task.doneAt && task.outcome && (
            <section className="coach-completion">
              <div>
                <h2>Completion note</h2>
                <p>{task.outcome}</p>
              </div>
            </section>
          )}
        </div>
        <aside className="coach-task-activity" aria-label="Activity">
          <h2>Activity</h2>
          <TaskHistory
            item={task}
            entries={(tracker.taskActivity ?? []).filter((entry) => entry.taskId === task.id)}
          />
          {(task.reportPath || task.planPath) && (
            <div className="coach-actions">
              {task.reportPath && (
                <button
                  type="button"
                  onClick={() => task.reportPath && void openSaved(task.reportPath)}
                >
                  Open saved report
                </button>
              )}
              {task.planPath && (
                <button type="button" onClick={() => task.planPath && void openSaved(task.planPath)}>
                  Open saved plan
                </button>
              )}
            </div>
          )}
        </aside>
      </div>
      {modal === "focus" && (
        <CoachTaskDialog title="Focus options" onClose={() => setModal(null)}>
          <div className="coach-actions">{focusActions}</div>
        </CoachTaskDialog>
      )}
      {modal === "schedule" && (
        <TaskSchedule item={task} today={today} onClose={() => setModal(null)} onSave={schedule} />
      )}
    </div>
  );
}

/** Choose the one thing for Now and up to two for Next, right on the planning step. */
function PlanPicker({
  tracker,
  task,
  today,
  onAddTask,
  onSave,
  onLater,
}: {
  tracker: CoachTracker;
  task: CoachTask;
  today: string;
  onAddTask: (title: string) => string;
  onSave: (choice: { now: string | null; next: string[] }) => void;
  onLater: () => void;
}) {
  const candidates = openForToday(tracker, today).filter((item) => item.id !== task.id);
  const initialNow =
    task.plan?.now ??
    (tracker.focus.now !== task.id ? tracker.focus.now : null) ??
    tracker.focus.next[0] ??
    null;
  const [now, setNowPick] = useState<string | null>(initialNow);
  const [next, setNext] = useState<string[]>(
    () =>
      task.plan?.next ?? tracker.focus.next.filter((id) => id !== initialNow).slice(0, MAX_NEXT),
  );
  const [title, setTitle] = useState("");
  const toggleNext = (id: string) =>
    setNext((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : current.length >= MAX_NEXT
          ? current
          : [...current, id],
    );
  return (
    <div className="coach-plan">
      {candidates.length === 0 ? (
        <p className="coach-quiet">Nothing else is on today's list yet. Add the one thing below.</p>
      ) : (
        <ul className="coach-plan-list">
          {candidates.map((item) => {
            const isNowPick = now === item.id;
            const isNextPick = next.includes(item.id);
            return (
              <li key={item.id} className={isNowPick ? "now" : isNextPick ? "next" : ""}>
                <span>
                  <strong>{item.title}</strong>
                  <small>{carryoverLabel(item, today) ?? item.time ?? "Today"}</small>
                </span>
                <button
                  type="button"
                  aria-pressed={isNowPick}
                  onClick={() => {
                    setNowPick(isNowPick ? null : item.id);
                    setNext((current) => current.filter((id) => id !== item.id));
                  }}
                >
                  Now
                </button>
                <button
                  type="button"
                  aria-pressed={isNextPick}
                  disabled={!isNextPick && (next.length >= MAX_NEXT || isNowPick)}
                  onClick={() => toggleNext(item.id)}
                >
                  Next
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="coach-plan-add"
        onSubmit={(event) => {
          event.preventDefault();
          const clean = title.trim();
          if (!clean) return;
          const id = onAddTask(clean.slice(0, 300));
          if (!now) setNowPick(id);
          else if (next.length < MAX_NEXT) setNext((current) => [...current, id]);
          setTitle("");
        }}
      >
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Add a task for today"
          aria-label="Add a task for today"
        />
        <button type="submit" disabled={!title.trim()}>
          <Icon name="plus" /> Add
        </button>
      </form>
      <div className="coach-actions">
        <button
          type="button"
          className="coach-primary"
          disabled={!now && next.length === 0}
          onClick={() => onSave({ now, next })}
        >
          <Icon name="check" /> Save plan
        </button>
        <button type="button" onClick={onLater}>
          Leave for later
        </button>
        <span className="coach-quiet coach-small">
          {now ? "1 Now" : "No Now yet"} · {next.length} of {MAX_NEXT} Next
        </span>
      </div>
    </div>
  );
}

function NoteStep({
  initial,
  onSave,
  onLater,
}: {
  initial: string;
  onSave: (answer: string) => void;
  onLater: () => void;
}) {
  const [answer, setAnswer] = useState(initial);
  return (
    <form
      className="coach-note-step"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(answer);
      }}
    >
      <input
        className="coach-outcome"
        value={answer}
        onChange={(event) => setAnswer(event.target.value)}
        placeholder="One line is enough"
        aria-label="Your line"
      />
      <div className="coach-actions">
        <button type="submit" className="coach-primary">
          <Icon name="check" /> Save and continue
        </button>
        <button type="button" onClick={onLater}>
          Leave for later
        </button>
      </div>
    </form>
  );
}

export function TaskRow({
  task,
  status,
  onOpen,
  showPill = false,
  active = false,
  meta,
}: {
  task: CoachTask;
  status: TaskStatus;
  onOpen: () => void;
  showPill?: boolean;
  active?: boolean;
  meta?: ReactNode;
}) {
  return (
    <button type="button" className={`coach-row ${active ? "active" : ""}`} onClick={onOpen}>
      <span className={`coach-icon-box ${statusTone(status)}`}>
        <Icon name={taskIcon(task, status)} />
      </span>
      <span className="coach-row-text">
        <strong className={status === "done" ? "is-done" : ""}>{task.title}</strong>
        <span>
          {meta ??
            [task.time, task.project, ...task.tags.map((tag) => `#${tag}`)]
              .filter(Boolean)
              .join(" · ")}
        </span>
      </span>
      {showPill && (
        <span className={`coach-pill ${statusTone(status)}`}>{STATUS_LABEL[status]}</span>
      )}
    </button>
  );
}

const REPEAT_LABEL: Record<RoutineRepeat, string> = {
  daily: "Every day",
  weekdays: "Weekdays",
  weekly: "Weekly",
};
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function RoutineManagement({
  store,
  onEdit,
  onNotice,
  onOpen,
  onPreview,
}: {
  store: CoachStore;
  onEdit: (id: string | null) => void;
  onOpen: (id: string) => void;
  onPreview: (item: CoachTask) => void;
  onNotice: (message: string) => void;
}) {
  const { tracker, today, update } = store;
  const picker = useCalendarImport(store, onNotice);
  const todayEvents = upcomingEvents(tracker, today);
  const previews = routinePreviews(
    tracker,
    Array.from({ length: 14 }, (_, i) => shiftDay(today, i + 1)),
    today,
  );
  const saved = tracker.tasks
    .filter((item) => item.routineId && !hideRetiredPlan(tracker, item))
    .sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className="coach-routines coach-routine-manage">
      <p className="coach-quiet">Repeating work. Each one adds a task on its days.</p>
      <div className="coach-spread-items">
        {tracker.routines.length === 0 && <p className="coach-quiet">No routines yet.</p>}
        {tracker.routines.map((item: CoachRoutine) => (
          <div key={item.id} className={`coach-row static ${item.active ? "" : "paused"}`}>
            <span className={`coach-icon-box ${item.kind === "reminder" ? "amber" : "purple"}`}>
              <Icon name={item.kind === "reminder" ? "timer" : "reload"} />
            </span>
            <span className="coach-row-text">
              <strong>{item.title}</strong>
              <span>
                {[
                  item.repeat === "weekly"
                    ? `${WEEKDAYS[item.weekday ?? 1]}s`
                    : REPEAT_LABEL[item.repeat],
                  item.time,
                  item.steps.length ? `${item.steps.length} steps` : "",
                  item.active ? "" : "Paused",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <button
              type="button"
              onClick={() =>
                update((value) => ({
                  ...value,
                  routines: value.routines.map((routine) =>
                    routine.id === item.id ? { ...routine, active: !routine.active } : routine,
                  ),
                }))
              }
            >
              {item.active ? "Pause" : "Resume"}
            </button>
            <button type="button" onClick={() => onEdit(item.id)}>
              Edit
            </button>
          </div>
        ))}
      </div>

      <details className="coach-card">
        <summary>
          Upcoming previews <small>{previews.length}</small>
        </summary>
        <div className="coach-feed">
          {previews.map((item) => (
            <button key={item.id} type="button" onClick={() => onPreview(item)}>
              {item.title} · {shortDayLabel(item.date)}
              {item.time ? ` · ${item.time}` : ""}
            </button>
          ))}
          {!previews.length && <p className="coach-quiet">No upcoming previews.</p>}
        </div>
      </details>
      <details className="coach-card">
        <summary>
          Saved occurrences <small>{saved.length}</small>
        </summary>
        <div className="coach-feed">
          {saved.map((item) => (
            <button key={item.id} type="button" onClick={() => onOpen(item.id)}>
              {item.title} · {shortDayLabel(item.occurrence ?? item.date)}
              {item.doneAt ? " · Completed" : ""}
            </button>
          ))}
          {!saved.length && <p className="coach-quiet">No saved occurrences.</p>}
        </div>
      </details>

      <section className="coach-card">
        <span className="coach-kicker">Calendar</span>
        <p className="coach-quiet">
          Export your calendar as an .ics file from Outlook, Teams or Google Calendar, then import
          it here. Coach reads the next two weeks. Nothing is sent anywhere.
          {tracker.calendar.importedAt &&
            ` Last import ${shortDayLabel(tracker.calendar.importedAt.slice(0, 10))} ${localTimeOf(tracker.calendar.importedAt)} · ${tracker.calendar.events.length} events.`}
        </p>
        {todayEvents.length > 0 && (
          <ul className="coach-agenda">
            {todayEvents.map((item) => (
              <li key={item.id}>
                <time>{item.start ?? "All day"}</time>
                {item.title}
              </li>
            ))}
          </ul>
        )}
        <div className="coach-actions">
          <button type="button" onClick={picker.open}>
            <Icon name="calendar" /> Import calendar file
          </button>
          {picker.element}
          <button
            type="button"
            onClick={() => {
              update((value) => spawnRoutines(value, today, localClock().iso));
              onNotice("Today's routine tasks are on your list.");
            }}
          >
            <Icon name="reload" /> Add today's routine tasks
          </button>
        </div>
      </section>
    </div>
  );
}

function TaskEditor({
  tracker,
  today,
  editing,
  onCancel,
  onSave,
}: {
  tracker: CoachTracker;
  today: string;
  editing: { type: "task" | "routine"; id: string | null };
  onCancel: () => void;
  onSave: (
    change: (value: CoachTracker) => CoachTracker,
    message: string,
    spawnToday?: boolean,
  ) => void;
}) {
  const isRoutine = editing.type === "routine";
  const task = !isRoutine ? tracker.tasks.find((item) => item.id === editing.id) : undefined;
  const routine = isRoutine ? tracker.routines.find((item) => item.id === editing.id) : undefined;
  const source = task ?? routine;
  const [title, setTitle] = useState(source?.title ?? "");
  const [kind, setKind] = useState<TaskKind>(source?.kind ?? "todo");
  const [date, setDate] = useState(task?.date ?? today);
  const [repeat, setRepeat] = useState<RoutineRepeat>(routine?.repeat ?? "weekdays");
  const [weekday, setWeekday] = useState(routine?.weekday ?? 1);
  const [time, setTime] = useState(source?.time ?? "");
  const [project, setProject] = useState(source?.project ?? "");
  const [tagText, setTagText] = useState((source?.tags ?? []).map((tag) => `#${tag}`).join(" "));
  const [link, setLink] = useState(source?.link ?? "");
  const [steps, setSteps] = useState(stepLines(source?.steps ?? []));
  const [why, setWhy] = useState(source?.why ?? "");
  const [doneLooksLike, setDoneLooksLike] = useState(task?.doneLooksLike ?? "");
  const [focusNow, setFocusNow] = useState(false);
  const [firstStep, setFirstStep] = useState("");
  const [more, setMore] = useState(Boolean(source));
  const [problem, setProblem] = useState("");

  const save = () => {
    if (!title.trim()) {
      setProblem("Give it a short name first.");
      return;
    }
    let cleanLink: string | undefined;
    if (link.trim()) {
      try {
        const url = new URL(link.trim().includes("://") ? link.trim() : `https://${link.trim()}`);
        if (url.protocol !== "https:" || url.username || url.password) throw new Error();
        cleanLink = url.href;
      } catch {
        setProblem("Links must be HTTPS addresses.");
        return;
      }
    }
    const common = {
      title: title.trim().slice(0, 300),
      kind,
      time: /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : undefined,
      project: project.trim() || undefined,
      tags: parseTagText(tagText).map(normalizeTag),
      link: cleanLink,
      why: why.trim() || undefined,
    };
    const created = localClock().iso;
    if (isRoutine) {
      const stepList = parseStepLines(steps, routine?.steps ?? []).map(
        ({ doneAt: _d, ...rest }) => rest,
      );
      const next: CoachRoutine = {
        ...common,
        id: routine?.id ?? newId("routine"),
        repeat,
        weekday: repeat === "weekly" ? weekday : undefined,
        steps: stepList,
        active: routine?.active ?? true,
        createdAt: routine?.createdAt ?? created,
      };
      onSave(
        (value) => ({
          ...value,
          routines: routine
            ? value.routines.map((item) => (item.id === routine.id ? next : item))
            : [...value.routines, next],
        }),
        routine ? "Routine updated. Saved occurrences stay as they are." : "Routine added.",
        true,
      );
      return;
    }
    if (date && !isDayKey(date)) {
      setProblem("Choose a valid date.");
      return;
    }
    const stepList = parseStepLines(
      more ? steps : firstStep.trim() ? firstStep.trim().replace(/\s*\n\s*/g, " ") : "",
      task?.steps ?? [],
    );
    if (task) {
      onSave(
        (value) =>
          updateTaskFields(value, task.id, {
            ...common,
            date,
            steps: stepList,
            doneLooksLike: doneLooksLike.trim() || undefined,
          }),
        "Task updated.",
      );
      return;
    }
    const id = newId("task");
    const item: CoachTask = {
      ...common,
      kind: common.kind === "todo" && stepList.length > 0 ? "guided" : common.kind,
      id,
      date,
      steps: stepList,
      notes: "",
      doneLooksLike: doneLooksLike.trim() || undefined,
      createdAt: created,
    };
    onSave((value) => {
      const added = { ...value, tasks: [...value.tasks, item] };
      const focused = focusNow ? setNow(added, id, today) : added;
      return { ...focused, resume: { ...focused.resume, mode: "focus" as const, taskId: id, eventId: undefined } };
    }, "Task added.");
  };

  return (
    <form
      className="coach-editor"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <h1 className="coach-title">
        {source ? "Edit" : "New"} {isRoutine ? "routine" : "task"}
      </h1>
      <label className="coach-field wide">
        <span>Name</span>
        <input
          // biome-ignore lint/a11y/noAutofocus: the editor opens to type a name.
          autoFocus
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setProblem("");
          }}
          placeholder="Review Friday follow-ups"
        />
      </label>
      {!more && !isRoutine && (
        <>
          <label className="coach-field wide">
            <span>First step (optional)</span>
            <input
              value={firstStep}
              onChange={(event) => setFirstStep(event.target.value)}
              placeholder="Open Friday's notes"
            />
          </label>
          <label className="coach-field">
            <span>Day</span>
            <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </label>
        </>
      )}
      {!more && (
        <button type="button" className="coach-ghost coach-more" onClick={() => setMore(true)}>
          More details · type, time, project, tags, link, steps
        </button>
      )}
      {more && (
        <>
          <div className="coach-editor-grid">
            <label className="coach-field">
              <span>Type</span>
              <select value={kind} onChange={(event) => setKind(event.target.value as TaskKind)}>
                <option value="todo">To-do</option>
                <option value="guided">Guided (steps and prompts)</option>
                <option value="reminder">Reminder (notifies at a time)</option>
              </select>
            </label>
            {isRoutine ? (
              <label className="coach-field">
                <span>Repeats</span>
                <select
                  value={repeat}
                  onChange={(event) => setRepeat(event.target.value as RoutineRepeat)}
                >
                  <option value="daily">Every day</option>
                  <option value="weekdays">Weekdays</option>
                  <option value="weekly">Weekly</option>
                </select>
              </label>
            ) : (
              <label className="coach-field">
                <span>Day</span>
                <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
              </label>
            )}
            {isRoutine && repeat === "weekly" && (
              <label className="coach-field">
                <span>On</span>
                <select
                  value={weekday}
                  onChange={(event) => setWeekday(Number(event.target.value))}
                >
                  {WEEKDAYS.map((name, index) => (
                    <option key={name} value={index}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="coach-field">
              <span>Time</span>
              <input type="time" value={time} onChange={(event) => setTime(event.target.value)} />
            </label>
            <label className="coach-field">
              <span>Project</span>
              <input
                value={project}
                onChange={(event) => setProject(event.target.value)}
                placeholder="Studio"
              />
            </label>
            <label className="coach-field">
              <span>Tags</span>
              <input
                value={tagText}
                onChange={(event) => setTagText(event.target.value)}
                placeholder="#follow-up #email"
              />
            </label>
            <label className="coach-field">
              <span>Link (opens in Coach)</span>
              <input
                value={link}
                onChange={(event) => setLink(event.target.value)}
                placeholder="https://teams.microsoft.com"
              />
            </label>
          </div>
          <label className="coach-field wide">
            <span>Steps, one per line. Add a prompt after “ | ”.</span>
            <textarea
              rows={5}
              value={steps}
              onChange={(event) => setSteps(event.target.value)}
              placeholder={
                "Gather Friday notes\nRun the prompt | List every open follow-up with an owner and due date\nSave the report"
              }
            />
          </label>
          <div className="coach-editor-grid">
            <label className="coach-field">
              <span>Why it matters</span>
              <input value={why} onChange={(event) => setWhy(event.target.value)} />
            </label>
            {!isRoutine && (
              <label className="coach-field">
                <span>Done looks like</span>
                <input
                  value={doneLooksLike}
                  onChange={(event) => setDoneLooksLike(event.target.value)}
                />
              </label>
            )}
          </div>
        </>
      )}
      {!isRoutine && !task && (
        <label className="coach-check">
          <input
            type="checkbox"
            checked={focusNow}
            onChange={(event) => setFocusNow(event.target.checked)}
          />
          Make it Now
        </label>
      )}
      {problem && (
        <p className="coach-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="coach-actions">
        <button type="submit" className="coach-primary">
          {source ? "Save" : "Add"}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        {routine && (
          <button
            type="button"
            className="coach-ghost"
            onClick={() => {
              if (
                window.confirm(
                  `Remove the routine “${routine.title}”? Saved occurrences and their notes stay. Future previews will disappear.`,
                )
              )
                onSave(
                  (value) => ({
                    ...value,
                    routines: value.routines.filter((item) => item.id !== routine.id),
                  }),
                  "Routine removed.",
                );
            }}
          >
            <Icon name="trash" /> Remove routine
          </button>
        )}
      </div>
    </form>
  );
}
