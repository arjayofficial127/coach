import { useCallback, useEffect, useRef, useState } from "react";
import {
  type CoachTask,
  type CoachTracker,
  dueReminders,
  emptyTracker,
  importInboxItems,
  markReminded,
  mergeTrackers,
  normalizeFocus,
  parseTracker,
  relinkPaths,
  reportFileName,
  serializeTracker,
  spawnRoutines,
  retireStarterPlan,
  PLAN_ROUTINE_ID,
  starterRoutines,
} from "../shared/coach-tracker";
import { recordTaskActivity } from "../shared/coach-task-history";
import type { WorkspaceFileDocument } from "../shared/contracts";
import {
  clearPendingTracker,
  isOutsideChangeError,
  type PendingTracker,
  readPendingTracker,
  recoverTracker,
  writePendingTracker,
} from "./coach-tracker-recovery";
import { capturedAt, firstHttpsLink, legacyInboxId, markdownSummary } from "./coach-views-model";
import { dayFolderPath, dayKey } from "./today-model";
import { desktopAreaFolders, ensureWorkspaceFolder } from "./workspace-folders";

const SAVE_DELAY_MS = 500;
const TRACKER_FOLDER = "Coach";
const TRACKER_NAME = "tracker";

export function localClock(date = new Date()) {
  return {
    today: dayKey(date),
    time: `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`,
    iso: date.toISOString(),
  };
}

export interface CoachStore {
  tracker: CoachTracker;
  ready: boolean;
  error: string;
  /** A calm, one-off message (for example after unsaved edits were recovered or merged). */
  notice: string;
  dismissNotice: () => void;
  plannerFolder: string | null;
  today: string;
  /** Apply a change. It is saved to the tracker file shortly after. */
  update: (
    change: (tracker: CoachTracker) => CoachTracker,
    options?: { separateNoteRevision?: boolean },
  ) => void;
  /** Save a done report into the task's day folder and return its path. */
  writeReport: (task: CoachTask, content: string, existingPath?: string) => Promise<string>;
  /** Find a report or plan note that was moved, and fix the task's link. */
  resolveFile: (relativePath: string) => Promise<string | null>;
  /** Write any pending edit now. */
  flush: () => Promise<void>;
  reload: () => void;
}

interface LoadedFile {
  document: WorkspaceFileDocument;
  /** The file content this window last read or wrote: the base for merges. */
  base: string;
}

function message(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Loads and saves `Planner/Coach/tracker.coach` for the active desktop. The file is the single
 * source of truth. Every change is also kept as a pending copy in shell storage until it reaches
 * the file, so closing the window, switching desktop, or an outside edit never loses it.
 */
export function useCoachTracker(
  desktopId: string,
  connected: boolean,
  onReminder?: (task: CoachTask) => void,
): CoachStore {
  const [tracker, setTracker] = useState<CoachTracker>(emptyTracker);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [plannerFolder, setPlannerFolder] = useState<string | null>(null);
  const [today, setToday] = useState(() => localClock().today);
  const [loadVersion, setLoadVersion] = useState(0);
  /** Loaded tracker files by desktop ID; a delayed save only ever updates its own entry. */
  const files = useRef(new Map<string, LoadedFile>());
  /** Desktop whose tracker is in `latest`. */
  const loadedDesktop = useRef<string | null>(null);
  const requestedDesktop = useRef(desktopId);
  requestedDesktop.current = desktopId;
  const latest = useRef(tracker);
  const dirty = useRef(false);
  const timer = useRef<number | null>(null);
  const saving = useRef<Promise<void> | null>(null);
  const announced = useRef(new Set<string>());
  const reminderRef = useRef(onReminder);
  reminderRef.current = onReminder;
  const pendingSignal = useRef(false);
  const loadAttempts = useRef(0);

  const signalPending = useCallback((pending: boolean) => {
    if (pendingSignal.current === pending) return;
    pendingSignal.current = pending;
    void window.lattice.shell.setPendingWrites?.(pending).catch(() => undefined);
  }, []);

  /** Write one snapshot. Returns the saved document, or null when nothing was written. */
  const writeSnapshot = useCallback(async (owner: string, content: string): Promise<void> => {
    const api = window.lattice.localWorkspace;
    const loaded = files.current.get(owner);
    if (!loaded) return;
    const { document } = loaded;
    try {
      const saved = await api.saveFile({
        desktopId: document.desktopId,
        relativePath: document.relativePath,
        content,
        expectedUpdatedAt: document.updatedAt,
      });
      const current = files.current.get(owner);
      if (current?.document.relativePath === saved.relativePath)
        files.current.set(owner, { document: saved, base: content });
      const pending = readPendingTracker(owner);
      if (pending?.content === content) clearPendingTracker(owner);
      if (loadedDesktop.current === owner) setError("");
    } catch (caught) {
      if (!isOutsideChangeError(caught)) {
        if (loadedDesktop.current === owner) {
          dirty.current = true;
          setError(message(caught, "Coach could not save your task list."));
        }
        return;
      }
      // The file changed outside this window. Merge both instead of discarding either.
      const outside = await api.readFile({
        desktopId: document.desktopId,
        relativePath: document.relativePath,
      });
      const result = recoverTracker({
        base: loaded.base,
        mine: content,
        file: outside.content,
        fileChangedSinceBase: true,
      });
      if (result.conflicts.length > 0) await keepOutsideCopy(owner, document, outside.content);
      const merged = serializeTracker(result.tracker);
      const saved = await api.saveFile({
        desktopId: document.desktopId,
        relativePath: document.relativePath,
        content: merged,
        expectedUpdatedAt: outside.updatedAt,
      });
      files.current.set(owner, { document: saved, base: merged });
      clearPendingTracker(owner);
      if (loadedDesktop.current === owner) {
        // Edits made while the merge ran are layered on top of the merged file.
        const mergedValue = dirty.current
          ? mergeTrackers(parseTracker(content), latest.current, result.tracker).tracker
          : result.tracker;
        latest.current = mergedValue;
        setTracker(mergedValue);
        setError("");
        setNotice(result.notice);
      }
    }
  }, []);

  const save = useCallback(async () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    // Snapshot first, before any wait, so a desktop switch cannot mix one desktop's tasks into
    // another desktop's file.
    const owner = loadedDesktop.current;
    if (!dirty.current || !owner) {
      if (!saving.current) signalPending(false);
      return;
    }
    const content = serializeTracker(latest.current);
    dirty.current = false;
    while (saving.current) await saving.current;
    const run = writeSnapshot(owner, content).catch((caught: unknown) => {
      if (loadedDesktop.current === owner) {
        dirty.current = true;
        setError(message(caught, "Coach could not save your task list."));
      }
    });
    saving.current = run;
    try {
      await run;
    } finally {
      saving.current = null;
      if (!dirty.current) signalPending(false);
    }
  }, [signalPending, writeSnapshot]);

  const update = useCallback(
    (change: (value: CoachTracker) => CoachTracker, options?: { separateNoteRevision?: boolean }) => {
      // Ignore changes while another desktop's tracker is still loading.
      const owner = loadedDesktop.current;
      if (!owner || owner !== requestedDesktop.current) return;
      const clock = localClock();
      const next = recordTaskActivity(
        latest.current,
        normalizeFocus(change(latest.current), clock.today),
        clock.iso,
        !options?.separateNoteRevision,
      );
      if (next === latest.current) return;
      latest.current = next;
      setTracker(next);
      dirty.current = true;
      const loaded = files.current.get(owner);
      if (loaded)
        writePendingTracker({
          desktopId: owner,
          relativePath: loaded.document.relativePath,
          baseUpdatedAt: loaded.document.updatedAt,
          base: loaded.base,
          content: serializeTracker(next),
          savedAt: new Date().toISOString(),
        });
      signalPending(true);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void save(), SAVE_DELAY_MS);
    },
    [save, signalPending],
  );

  // Main asks before the window closes; answer once everything has been written.
  useEffect(() => {
    const unsubscribe = window.lattice.shell.onCommand((command) => {
      if (command !== "flush-before-close") return;
      void save().finally(() => {
        pendingSignal.current = true;
        signalPending(false);
      });
    });
    return unsubscribe;
  }, [save, signalPending]);

  // Load (or create) the tracker file for this desktop.
  // biome-ignore lint/correctness/useExhaustiveDependencies: loadVersion is a deliberate reload trigger.
  useEffect(() => {
    if (!connected) {
      setReady(false);
      loadedDesktop.current = null;
      return;
    }
    let cancelled = false;
    let retry: number | null = null;
    setReady(false);
    void (async () => {
      try {
        // Let a save started by the previous desktop or reload finish first.
        while (saving.current) await saving.current;
        const api = window.lattice.localWorkspace;
        const areas = await desktopAreaFolders(desktopId);
        const folder = `${areas.Planner}/${TRACKER_FOLDER}`;
        await ensureWorkspaceFolder(desktopId, folder);
        const path = `${folder}/${TRACKER_NAME}.coach`;
        const listing = await api.listDirectory({ desktopId, relativePath: folder });
        let file: WorkspaceFileDocument;
        if (listing.entries.some((entry) => entry.relativePath === path)) {
          file = await api.readFile({ desktopId, relativePath: path });
        } else {
          const created = await api.createEntry({
            desktopId,
            parentPath: folder,
            name: TRACKER_NAME,
            kind: "file",
            fileType: "coach",
            coachKind: "document",
          });
          const clock = localClock();
          file = await api.saveFile({
            desktopId,
            relativePath: created.created.relativePath,
            content: serializeTracker({
              ...emptyTracker(),
              starterPlanRetired: true,
              routines: starterRoutines(clock.iso)
                .filter((item) => item.id !== PLAN_ROUTINE_ID)
                .map((item) => ({ ...item, active: false })),
            }),
            expectedUpdatedAt: created.created.updatedAt,
          });
        }
        if (cancelled || requestedDesktop.current !== desktopId) return;
        // Edits that never reached the file last time (closed mid-save, crash, conflict).
        const pending: PendingTracker | null = readPendingTracker(desktopId);
        let value = parseTracker(file.content);
        let recoveredNotice = "";
        let mustSave = false;
        if (
          pending &&
          pending.relativePath === file.relativePath &&
          pending.content !== file.content
        ) {
          const result = recoverTracker({
            base: pending.base,
            mine: pending.content,
            file: file.content,
            fileChangedSinceBase: pending.baseUpdatedAt !== file.updatedAt,
          });
          if (result.conflicts.length > 0) await keepOutsideCopy(desktopId, file, file.content);
          value = result.tracker;
          recoveredNotice = result.notice;
          mustSave = true;
        } else if (pending) clearPendingTracker(desktopId);
        if (cancelled || requestedDesktop.current !== desktopId) return;
        const clock = localClock();
        const prepared = recordTaskActivity(
          value,
          normalizeFocus(spawnRoutines(retireStarterPlan(value), clock.today, clock.iso), clock.today),
          clock.iso,
        );
        files.current.set(desktopId, { document: file, base: file.content });
        loadedDesktop.current = desktopId;
        latest.current = prepared;
        setTracker(prepared);
        setPlannerFolder(areas.Planner);
        setToday(clock.today);
        setError("");
        setNotice(recoveredNotice);
        setReady(true);
        if (mustSave || serializeTracker(prepared) !== file.content) {
          dirty.current = true;
          signalPending(true);
          void save();
        }
        loadAttempts.current = 0;
      } catch (caught) {
        if (cancelled) return;
        // A folder that was just connected can need a moment; retry a few times before asking.
        if (loadAttempts.current < 4) {
          loadAttempts.current += 1;
          retry = window.setTimeout(
            () => setLoadVersion((value) => value + 1),
            600 * loadAttempts.current,
          );
          return;
        }
        loadAttempts.current = 0;
        setError(message(caught, "Coach could not open your tasks."));
      }
    })();
    return () => {
      cancelled = true;
      if (retry !== null) window.clearTimeout(retry);
      // Write the leaving desktop's edits to its own file before the next desktop loads.
      void save();
    };
  }, [connected, desktopId, loadVersion, save]);

  // Bring older Coach captures into the same list, while leaving the Markdown originals available.
  useEffect(() => {
    if (!connected || !ready || loadedDesktop.current !== desktopId) return;
    let cancelled = false;
    const api = window.lattice.localWorkspace;
    void (async () => {
      const areas = await desktopAreaFolders(desktopId);
      const listing = await api.listDirectory({ desktopId, relativePath: areas.Inbox });
      const files = listing.entries.filter(
        (entry) => entry.kind === "file" && entry.fileType === "markdown" && entry.size < 200_000,
      );
      for (let offset = 0; !cancelled && offset < files.length; offset += 20) {
        const results = await Promise.allSettled(
          files.slice(offset, offset + 20).map(async (entry) => {
            const { content } = await api.readFile({ desktopId, relativePath: entry.relativePath });
            const id = legacyInboxId(content, desktopId);
            if (!id) return null;
            const { title, body } = markdownSummary(content);
            return {
              id,
              title: title || entry.title || entry.name,
              notes: body.slice(0, 20_000),
              link: firstHttpsLink(body),
              kind: "todo",
              entryType: "note",
              date: "",
              createdAt: capturedAt(content) ?? entry.updatedAt,
              inboxPath: entry.relativePath,
              tags: [],
              steps: [],
            } satisfies CoachTask;
          }),
        );
        if (cancelled) return;
        const captures = results.flatMap((result) =>
          result.status === "fulfilled" && result.value ? [result.value] : [],
        );
        if (captures.length > 0) update((value) => importInboxItems(value, captures));
      }
    })().catch(() => {
      // Files remain available from Files & Inbox if the folder is temporarily unavailable.
    });
    return () => {
      cancelled = true;
    };
  }, [connected, ready, desktopId, update]);

  // New day, routines and reminders: check every 30 seconds while Coach is open.
  useEffect(() => {
    if (!ready) return;
    const tick = () => {
      const clock = localClock();
      if (clock.today !== today) {
        setToday(clock.today);
        update((value) => spawnRoutines(value, clock.today, clock.iso));
      }
      const due = dueReminders(latest.current, clock.today, clock.time, announced.current);
      if (due.length === 0) return;
      for (const item of due) announced.current.add(item.id);
      // Remember in the file, so a restart does not show the same reminder again.
      update((value) =>
        markReminded(
          value,
          due.map((item) => item.id),
          clock.iso,
        ),
      );
      for (const item of due) reminderRef.current?.(item);
    };
    tick();
    const interval = window.setInterval(tick, 30_000);
    return () => window.clearInterval(interval);
  }, [ready, today, update]);

  const writeDayFile = useCallback(
    async (item: CoachTask, name: string, content: string, existingPath?: string) => {
      const api = window.lattice.localWorkspace;
      if (existingPath) {
        try {
          const existing = await api.readFile({ desktopId, relativePath: existingPath });
          await api.saveFile({
            desktopId,
            relativePath: existing.relativePath,
            content,
            expectedUpdatedAt: existing.updatedAt,
          });
          return existing.relativePath;
        } catch {
          // The old file was moved or removed; write a new one.
        }
      }
      const planner = plannerFolder ?? (await desktopAreaFolders(desktopId)).Planner;
      const folder = dayFolderPath(planner, item.date);
      await ensureWorkspaceFolder(desktopId, folder);
      const created = await api.createEntry({
        desktopId,
        parentPath: folder,
        name,
        kind: "file",
        fileType: "markdown",
        allocateAvailableName: true,
      });
      await api.saveFile({
        desktopId,
        relativePath: created.created.relativePath,
        content,
        expectedUpdatedAt: created.created.updatedAt,
      });
      return created.created.relativePath;
    },
    [desktopId, plannerFolder],
  );

  const resolveFile = useCallback(
    async (relativePath: string) => {
      const api = window.lattice.localWorkspace;
      try {
        await api.readFile({ desktopId, relativePath });
        return relativePath;
      } catch {
        // Moved: look for the same file name in the day folders.
      }
      const name = relativePath.split("/").pop();
      const planner = plannerFolder ?? (await desktopAreaFolders(desktopId)).Planner;
      if (!name) return null;
      try {
        const days = await api.listDirectory({ desktopId, relativePath: `${planner}/Days` });
        const folders = days.entries
          .filter((entry) => entry.kind === "folder")
          .sort((left, right) => right.name.localeCompare(left.name));
        for (const folder of folders) {
          const listing = await api.listDirectory({
            desktopId,
            relativePath: folder.relativePath,
          });
          const found = listing.entries.find(
            (entry) => entry.kind === "file" && entry.name === name,
          );
          if (found) {
            update((value) => relinkPaths(value, relativePath, found.relativePath));
            return found.relativePath;
          }
        }
      } catch {
        return null;
      }
      return null;
    },
    [desktopId, plannerFolder, update],
  );

  return {
    tracker,
    ready,
    error,
    notice,
    dismissNotice: () => setNotice(""),
    plannerFolder,
    today,
    update,
    writeReport: (item, content, existingPath) =>
      writeDayFile(item, reportFileName(item), content, existingPath ?? item.reportPath),
    resolveFile,
    flush: save,
    reload: () => {
      // Never discard edits: write (or merge) them before reading the file again.
      void save().finally(() => setLoadVersion((value) => value + 1));
    },
  };
}

/** When both sides changed the same task, keep the outside version as a separate file. */
async function keepOutsideCopy(
  desktopId: string,
  document: WorkspaceFileDocument,
  content: string,
): Promise<void> {
  const api = window.lattice.localWorkspace;
  const folder = document.relativePath.split("/").slice(0, -1).join("/");
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  try {
    const created = await api.createEntry({
      desktopId,
      parentPath: folder,
      name: `tracker outside copy ${stamp}`,
      kind: "file",
      fileType: "coach",
      coachKind: "document",
      allocateAvailableName: true,
    });
    await api.saveFile({
      desktopId,
      relativePath: created.created.relativePath,
      content,
      expectedUpdatedAt: created.created.updatedAt,
    });
  } catch {
    // The merged tracker still holds this window's edits; the copy is a courtesy.
  }
}
