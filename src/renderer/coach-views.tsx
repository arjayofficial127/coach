import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type CoachRoutine,
  type CoachTracker,
  type JournalView as JournalMode,
  localTimeOf,
  type RoutinesView as RoutinesMode,
  type SpreadView as SpreadMode,
  type SpreadPreferences,
} from "../shared/coach-tracker";
import type { WorkspaceDirectoryEntry } from "../shared/contracts";
import { localClock } from "./coach-tracker-store";
import {
  activeFilterCount,
  capturedAt,
  compactDayLabel,
  EMPTY_JOURNAL_FILTERS,
  EMPTY_SPREAD_FILTERS,
  firstHttpsLink,
  type HabitState,
  habitWeek,
  INBOX_PAGE_SIZE,
  type InboxItem,
  JOURNAL_TYPE_LABEL,
  type JournalEntry,
  type JournalFilters,
  journalDaysNeeded,
  journalFeed,
  journalProject,
  journalProjects,
  journalSearching,
  journalTypeOf,
  markdownSummary,
  nextJournalBatch,
  noteMarkdown,
  noteTitle,
  orderInboxEntries,
  plainSnippet,
  relativeDayLabel,
  routineOccurrences,
  routinesOffToday,
  SPREAD_STATUS_OPTIONS,
  spreadFeed,
  spreadOptions,
  stampLabel,
  thoughtText,
  thoughtTitle,
  toggleOccurrenceDone,
  weekRangeLabel,
} from "./coach-views-model";
import { Icon } from "./icon";
import { dayFolderPath, daysFolderPath, isDayKey, newNoteName, shiftDay } from "./today-model";
import { desktopAreaFolders, ensureWorkspaceFolder } from "./workspace-folders";
import "./coach-views.css";

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/* ----------------------------------- Shared pieces ----------------------------------- */

export function ViewHead({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="coach-view-head">
      <div className="coach-view-titles">
        <h1 className="coach-title">{title}</h1>
        {hint && <p className="coach-quiet">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

export function ViewTabs<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="coach-view-tabs" aria-label={label}>
      {options.map(([key, text]) => (
        <button
          type="button"
          key={key}
          aria-pressed={value === key}
          onClick={() => value !== key && onChange(key)}
        >
          {text}
        </button>
      ))}
    </fieldset>
  );
}

function SearchBar({
  label,
  query,
  onQuery,
  filterCount,
  children,
}: {
  label: string;
  query: string;
  onQuery: (value: string) => void;
  filterCount: number;
  children: ReactNode;
}) {
  return (
    <div className="coach-search">
      <label className="coach-searchbox">
        <Icon name="search" />
        <input
          type="search"
          aria-label={label}
          placeholder={`${label}…`}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      </label>
      <details className="coach-filters" open={filterCount > 0 ? true : undefined}>
        <summary>
          <Icon name="filter" /> Filters {filterCount > 0 && <span>({filterCount})</span>}
        </summary>
        <div className="coach-filter-fields">{children}</div>
      </details>
    </div>
  );
}

function FilterSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value as T)}>
        {options.map(([key, text]) => (
          <option key={key || "all"} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

/* --------------------------------------- Inbox --------------------------------------- */

/**
 * Unsent text in the Thought box survives switching views and moving Today. Keyed by desktop so
 * a thought typed on one desk is never shown or saved on another.
 */
const thoughtDrafts = new Map<string, string>();

interface InboxRecord extends InboxItem {
  entry: WorkspaceDirectoryEntry;
}

async function readInboxRecord(
  desktopId: string,
  entry: WorkspaceDirectoryEntry,
): Promise<InboxRecord> {
  const base = {
    entry,
    relativePath: entry.relativePath,
    name: entry.name,
    at: entry.updatedAt,
    fileType: entry.fileType,
  };
  if (entry.kind === "folder") return { ...base, kind: "folder", text: entry.title || entry.name };
  if ((entry.fileType === "markdown" || entry.fileType === "text") && entry.size < 200_000) {
    try {
      const file = await window.lattice.localWorkspace.readFile({
        desktopId,
        relativePath: entry.relativePath,
      });
      const body = thoughtText(file.content);
      return {
        ...base,
        kind: "thought",
        at: capturedAt(file.content) ?? entry.updatedAt,
        text: body || entry.title || entry.name,
        link: firstHttpsLink(body),
      };
    } catch {
      // Unreadable: still listed by name.
    }
  }
  return { ...base, kind: "file", text: entry.title || entry.name };
}

const inboxRecordKey = (entry: WorkspaceDirectoryEntry) =>
  `${entry.relativePath}\u0000${entry.updatedAt}\u0000${entry.size}`;

export function InboxView({
  desktopId,
  today,
  onCapture,
  onOpenFile,
  onOpenUrl,
}: {
  desktopId: string;
  today: string;
  onCapture: (title: string, text: string) => Promise<void>;
  onOpenFile: (entry: WorkspaceDirectoryEntry) => void;
  onOpenUrl: (url: string) => void;
}) {
  const [text, setText] = useState(() => thoughtDrafts.get(desktopId) ?? "");
  const [items, setItems] = useState<InboxRecord[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  /** How many entries are shown; grows a page at a time and is kept across reloads. */
  const shownRef = useRef(INBOX_PAGE_SIZE);
  /** Entries already read, keyed by path + change time + size, so paging never re-reads. */
  const cache = useRef(new Map<string, InboxRecord>());
  const generation = useRef(0);

  // Draft text follows the desk this view belongs to.
  useEffect(() => {
    setText(thoughtDrafts.get(desktopId) ?? "");
    shownRef.current = INBOX_PAGE_SIZE;
    cache.current.clear();
  }, [desktopId]);

  /** Lists the Inbox folder (names only) and reads just the entries currently shown. */
  const load = useCallback(async () => {
    const run = ++generation.current;
    const api = window.lattice.localWorkspace;
    try {
      const areas = await desktopAreaFolders(desktopId);
      const listing = await api.listDirectory({ desktopId, relativePath: areas.Inbox });
      const ordered = orderInboxEntries(listing.entries);
      const shown = ordered.slice(0, Math.max(INBOX_PAGE_SIZE, shownRef.current));
      const records = await Promise.all(
        shown.map(async (entry) => {
          const key = inboxRecordKey(entry);
          const cached = cache.current.get(key);
          if (cached) return cached;
          const record = await readInboxRecord(desktopId, entry);
          cache.current.set(key, record);
          return record;
        }),
      );
      if (run !== generation.current) return;
      setTotal(ordered.length);
      setItems(records);
    } catch (error) {
      if (run !== generation.current) return;
      setItems([]);
      setTotal(0);
      setStatus(errorText(error, "Coach could not open this desktop's Inbox."));
    }
  }, [desktopId]);

  useEffect(() => {
    void load();
    return () => {
      generation.current += 1;
    };
  }, [load]);

  const showOlder = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    shownRef.current = (items?.length ?? 0) + INBOX_PAGE_SIZE;
    try {
      await load();
    } finally {
      setLoadingMore(false);
    }
  };

  const change = (value: string) => {
    if (value) thoughtDrafts.set(desktopId, value);
    else thoughtDrafts.delete(desktopId);
    setText(value);
  };

  const save = async () => {
    const clean = text.trim();
    if (!clean) {
      box.current?.focus();
      return;
    }
    if (busy) return;
    setBusy(true);
    const desk = desktopId;
    try {
      await onCapture(thoughtTitle(clean), clean.slice(0, 20_000));
      if (thoughtDrafts.get(desk) === text) thoughtDrafts.delete(desk);
      setText("");
      setStatus("Thought saved to Inbox.");
      await load();
    } catch (error) {
      setStatus(errorText(error, "Coach could not save that thought."));
    } finally {
      setBusy(false);
      box.current?.focus();
    }
  };

  return (
    <div className="coach-view coach-inbox">
      <ViewHead title="Inbox" hint="Everything you caught, newest first" />
      <form
        className="coach-card coach-thought"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label htmlFor="coach-thought-box">Thought box</label>
        <textarea
          id="coach-thought-box"
          ref={box}
          rows={2}
          maxLength={20_000}
          value={text}
          placeholder="What’s on your mind? Type or paste a link."
          onChange={(event) => change(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              (event.ctrlKey || event.metaKey) &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void save();
            }
          }}
        />
        <div className="coach-between">
          <button type="submit" className="coach-primary" disabled={busy}>
            <Icon name="plus" /> Save thought
          </button>
          <span className="coach-result" role="status">
            {status || "Ctrl+Enter saves"}
          </span>
        </div>
      </form>
      <section className="coach-feed" aria-label="All captured thoughts">
        {items === null ? (
          <p className="coach-empty-line">Opening your Inbox…</p>
        ) : items.length === 0 ? (
          <p className="coach-empty-line">Nothing caught yet. Anything you save lands here.</p>
        ) : (
          items.map((item) => (
            <article key={item.relativePath} className="coach-entry coach-inbox-item">
              <p className={item.kind === "thought" ? "" : "coach-entry-file"}>
                {item.kind !== "thought" && (
                  <Icon name={item.kind === "folder" ? "folder" : "file"} />
                )}
                {item.text}
              </p>
              <div className="coach-between">
                <small className="coach-meta">{stampLabel(item.at, today)}</small>
                <span className="coach-entry-actions">
                  {item.link && (
                    <button type="button" onClick={() => item.link && onOpenUrl(item.link)}>
                      <Icon name="globe" /> Open link
                    </button>
                  )}
                  <button type="button" onClick={() => onOpenFile(item.entry)}>
                    Open
                  </button>
                </span>
              </div>
            </article>
          ))
        )}
      </section>
      {items !== null && items.length < total && (
        <div className="coach-more-row">
          <button
            type="button"
            className="coach-more-button"
            disabled={loadingMore}
            onClick={() => void showOlder()}
          >
            {loadingMore ? "Opening older items…" : "Show older items"}
          </button>
          <span className="coach-quiet coach-small" role="status">
            Showing {items.length} of {total}
          </span>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------- Routines -------------------------------------- */

const REPEAT_LABEL: Record<CoachRoutine["repeat"], string> = {
  daily: "Every day",
  weekdays: "Weekdays",
  weekly: "Weekly",
};
const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export function repeatLabel(routine: Pick<CoachRoutine, "repeat" | "weekday">): string {
  return routine.repeat === "weekly"
    ? `${WEEKDAY_NAMES[routine.weekday ?? 1]}s`
    : REPEAT_LABEL[routine.repeat];
}

export function RoutinesTodayList({
  tracker,
  today,
  onToggle,
  onOpen,
}: {
  tracker: CoachTracker;
  today: string;
  onToggle: (taskId: string) => void;
  onOpen: (taskId: string) => void;
}) {
  const occurrences = routineOccurrences(tracker, today);
  const done = occurrences.filter((item) => item.doneAt).length;
  const off = routinesOffToday(tracker, today);
  const routineFor = (id?: string) => tracker.routines.find((item) => item.id === id);
  return (
    <>
      <section className="coach-feed" aria-label="Today’s routines">
        {occurrences.length === 0 && (
          <p className="coach-empty-line">No routines are scheduled for today.</p>
        )}
        {occurrences.map((item) => {
          const routine = routineFor(item.routineId);
          const meta = [
            item.time,
            routine ? repeatLabel(routine) : "",
            item.date !== today ? `Moved to ${relativeDayLabel(item.date, today)}` : "",
            item.doneAt ? `Done ${localTimeOf(item.doneAt)}` : "",
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <article
              key={item.id}
              className={`coach-entry coach-between${item.doneAt ? " is-done" : ""}`}
            >
              <button
                type="button"
                className="coach-entry-main coach-link-like"
                onClick={() => onOpen(item.id)}
              >
                <strong>{item.title}</strong>
                <span className="coach-meta">{meta}</span>
              </button>
              <button
                type="button"
                className={item.doneAt ? "coach-done-toggle done" : "coach-done-toggle"}
                aria-pressed={Boolean(item.doneAt)}
                aria-label={
                  item.doneAt
                    ? `${item.title} is done. Mark as not done`
                    : `Mark ${item.title} done`
                }
                onClick={() => onToggle(item.id)}
              >
                {item.doneAt ? (
                  <>
                    <Icon name="check" /> Done
                  </>
                ) : (
                  "Mark done"
                )}
              </button>
            </article>
          );
        })}
      </section>
      <p className="coach-result" role="status">
        {done} of {occurrences.length} done today
      </p>
      {off.length > 0 && (
        <p className="coach-quiet">
          {off
            .map(
              ({ routine, next }) =>
                `${routine.title} repeats ${repeatLabel(routine).toLowerCase()}.${
                  next ? ` Next up ${compactDayLabel(next)}.` : ""
                }`,
            )
            .join(" ")}
        </p>
      )}
    </>
  );
}

const HABIT_MARK: Record<HabitState, { glyph: string; label: string }> = {
  done: { glyph: "✓", label: "Done" },
  open: { glyph: "○", label: "Open" },
  missed: { glyph: "○", label: "Not done" },
  upcoming: { glyph: "·", label: "Scheduled" },
  unscheduled: { glyph: "–", label: "Not scheduled" },
};

export function HabitTracker({ tracker, today }: { tracker: CoachTracker; today: string }) {
  const [anchor, setAnchor] = useState(today);
  const week = habitWeek(tracker, anchor, today);
  const thisWeek = week.days.includes(today);
  return (
    <section className="coach-card coach-habits">
      <div className="coach-between">
        <h2>{weekRangeLabel(week.days)}</h2>
        <span className="coach-week-nav">
          <button
            type="button"
            aria-label="Previous week"
            onClick={() => setAnchor((day) => shiftDay(day, -7))}
          >
            <Icon name="arrow-left" />
          </button>
          <button type="button" disabled={thisWeek} onClick={() => setAnchor(today)}>
            This week
          </button>
          <button
            type="button"
            aria-label="Next week"
            onClick={() => setAnchor((day) => shiftDay(day, 7))}
          >
            <Icon name="arrow-right" />
          </button>
        </span>
      </div>
      {week.rows.length === 0 ? (
        <p className="coach-empty-line">No routines yet.</p>
      ) : (
        <table className="coach-habit-table" aria-label="Routine completion by day">
          <thead>
            <tr>
              <th scope="col">Routine</th>
              {week.days.map((day) => (
                <th
                  scope="col"
                  key={day}
                  className={day === today ? "coach-habit-current" : undefined}
                  aria-current={day === today ? "date" : undefined}
                  title={compactDayLabel(day)}
                >
                  {compactDayLabel(day).slice(0, 3)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {week.rows.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  {row.title}
                  {row.note && <small> · {row.note}</small>}
                </th>
                {row.cells.map((cell) => {
                  const mark = HABIT_MARK[cell.state];
                  return (
                    <td
                      key={cell.day}
                      className={cell.day === today ? "coach-habit-current" : undefined}
                    >
                      <span
                        className={`coach-habit-mark ${cell.state}`}
                        role="img"
                        aria-label={`${row.title}, ${compactDayLabel(cell.day)}: ${mark.label}`}
                        title={mark.label}
                      >
                        {mark.glyph}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="coach-quiet coach-small">
        ✓ Done &nbsp; ○ Not done &nbsp; · Scheduled &nbsp; – Not scheduled
      </p>
    </section>
  );
}

export function RoutinesModeView({
  tracker,
  today,
  view,
  onView,
  onToggle,
  onOpen,
  onAdd,
  management,
}: {
  tracker: CoachTracker;
  today: string;
  view: RoutinesMode;
  onView: (view: RoutinesMode) => void;
  onToggle: (taskId: string) => void;
  onOpen: (taskId: string) => void;
  onAdd: () => void;
  management: ReactNode;
}) {
  const heading = new Date(`${today}T12:00:00`).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return (
    <div className="coach-view coach-routines-view">
      <ViewHead title="Routines" hint={view === "today" ? heading : "Repeating actions"}>
        <ViewTabs
          label="Routines view"
          value={view}
          options={[
            ["today", "Today"],
            ["habits", "Habit tracker"],
          ]}
          onChange={onView}
        />
      </ViewHead>
      {view === "today" ? (
        <RoutinesTodayList tracker={tracker} today={today} onToggle={onToggle} onOpen={onOpen} />
      ) : (
        <HabitTracker tracker={tracker} today={today} />
      )}
      <details className="coach-manage">
        <summary>
          Manage routines <span>{tracker.routines.length}</span>
        </summary>
        <div className="coach-actions">
          <button type="button" onClick={onAdd}>
            <Icon name="plus" /> Routine
          </button>
        </div>
        {management}
      </details>
    </div>
  );
}

export function toggleRoutineOccurrence(tracker: CoachTracker, taskId: string, today: string) {
  return toggleOccurrenceDone(tracker, taskId, localClock().iso, today);
}

/* -------------------------------------- Spread --------------------------------------- */

const STATUS_BADGE: Record<string, { label: string; tone: string }> = {
  now: { label: "In focus", tone: "" },
  next: { label: "Next", tone: "" },
  due: { label: "Due", tone: "wait" },
  todo: { label: "To do", tone: "neutral" },
  upcoming: { label: "Upcoming", tone: "neutral" },
  done: { label: "Done", tone: "done" },
};

export function SpreadFeedView({
  tracker,
  today,
  onOpen,
  onPreferences,
}: {
  tracker: CoachTracker;
  today: string;
  onOpen: (id: string) => void;
  onPreferences: (preferences: SpreadPreferences) => void;
}) {
  const stored = tracker.resume.spread;
  const view: SpreadMode = stored?.view ?? "timeline";
  const filters = stored?.filters ?? EMPTY_SPREAD_FILTERS;
  const [query, setQuery] = useState("");
  const options = useMemo(() => spreadOptions(tracker), [tracker]);
  const time = localClock().time;
  const entries = useMemo(
    () => spreadFeed(tracker, today, time, { view, query, filters }),
    [tracker, today, time, view, query, filters],
  );
  const save = (change: Partial<SpreadPreferences>) =>
    onPreferences({
      groupBy: stored?.groupBy ?? "timeline",
      sort: stored?.sort ?? "oldest",
      view,
      filters,
      ...change,
    });
  const setFilter = (key: keyof typeof filters, value: string) =>
    save({ filters: { ...filters, [key]: value } });
  return (
    <div className="coach-view coach-spread-view">
      <ViewHead title="All tasks" hint="All tasks and their activity">
        <ViewTabs
          label="All tasks view"
          value={view}
          options={[
            ["timeline", "Timeline"],
            ["today", "Today"],
          ]}
          onChange={(next) => save({ view: next })}
        />
      </ViewHead>
      <SearchBar
        label="Search tasks"
        query={query}
        onQuery={setQuery}
        filterCount={activeFilterCount(filters)}
      >
        <FilterSelect
          label="Status"
          value={filters.status}
          options={SPREAD_STATUS_OPTIONS}
          onChange={(value) => setFilter("status", value)}
        />
        <FilterSelect
          label="Project"
          value={filters.project}
          options={[
            ["", "All projects"],
            ...options.projects.map((name): [string, string] => [name, name]),
            ...(filters.project && !options.projects.includes(filters.project)
              ? [[filters.project, filters.project] as [string, string]]
              : []),
          ]}
          onChange={(value) => setFilter("project", value)}
        />
        <FilterSelect
          label="Tag"
          value={filters.tag}
          options={[
            ["", "All tags"],
            ...options.tags.map((tag): [string, string] => [tag, `#${tag}`]),
            ...(filters.tag && !options.tags.includes(filters.tag)
              ? [[filters.tag, `#${filters.tag}`] as [string, string]]
              : []),
          ]}
          onChange={(value) => setFilter("tag", value)}
        />
        {activeFilterCount(filters) > 0 && (
          <button
            type="button"
            className="coach-ghost"
            onClick={() => save({ filters: EMPTY_SPREAD_FILTERS })}
          >
            Clear
          </button>
        )}
      </SearchBar>
      <span className="coach-result" role="status">
        {entries.length} {entries.length === 1 ? "task" : "tasks"}
      </span>
      <section className="coach-feed" aria-label={view === "today" ? "Today’s tasks" : "All tasks"}>
        {entries.length === 0 && <p className="coach-empty-line">No tasks match.</p>}
        {entries.map(({ task, status, preview }) => {
          const badge = STATUS_BADGE[status] ?? { label: status, tone: "neutral" };
          const meta = [
            relativeDayLabel(task.date, today),
            task.time,
            task.project,
            ...task.tags.map((tag) => `#${tag}`),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <button
              type="button"
              key={task.id}
              className={`coach-entry coach-entry-button${status === "done" ? " is-done" : ""}${
                task.date === today ? " is-today" : ""
              }`}
              onClick={() => onOpen(task.id)}
            >
              <span className="coach-entry-main">
                <span className="coach-sticker">
                  <strong>{task.title}</strong>
                  <span className={`coach-badge ${badge.tone}`}>{badge.label}</span>
                </span>
                <span className="coach-meta">{meta}</span>
                {preview && <span className="coach-preview">{preview}</span>}
              </span>
              <Icon name="arrow-right" />
            </button>
          );
        })}
      </section>
    </div>
  );
}

/* -------------------------------------- Journal -------------------------------------- */

const DAYS_PER_PAGE = 45;
/** Day folders read at once while searching the archive; each day's files read concurrently. */
const DAYS_PER_BATCH = 12;

interface JournalRecord extends JournalEntry {
  entry: WorkspaceDirectoryEntry;
}

async function readJournalDay(
  desktopId: string,
  planner: string,
  day: string,
  tracker: CoachTracker,
): Promise<JournalRecord[]> {
  const api = window.lattice.localWorkspace;
  try {
    const listing = await api.listDirectory({
      desktopId,
      relativePath: dayFolderPath(planner, day),
    });
    return await Promise.all(
      listing.entries
        .filter((entry) => entry.kind === "file")
        .filter((entry) => !(entry.name === `${day}.md` && entry.size === 0))
        .map(async (entry): Promise<JournalRecord> => {
          const type = journalTypeOf(entry.name, entry.fileType);
          let title = entry.title || entry.name.replace(/\.(md|markdown|txt)$/i, "");
          let body = "";
          if (type !== "file" && entry.size < 400_000) {
            try {
              const file = await api.readFile({ desktopId, relativePath: entry.relativePath });
              const summary = markdownSummary(file.content);
              title = summary.title || title;
              body = summary.body;
            } catch {
              // Listed by name only.
            }
          }
          if (entry.name === `${day}.md`)
            title = `Day note · ${title === day ? compactDayLabel(day) : title}`;
          return {
            entry,
            relativePath: entry.relativePath,
            name: entry.name,
            day,
            time: entry.updatedAt ? localTimeOf(entry.updatedAt) : "",
            updatedAt: entry.updatedAt,
            type,
            title,
            body,
            project: journalProject(tracker, entry.relativePath, body),
            fileType: entry.fileType,
          };
        }),
    );
  } catch {
    return [];
  }
}

/**
 * Notes, plans and reports from the day folders, newest first. Unfiltered it reads a page of
 * days at a time; while a search or filter is active it reads the rest of the archive in bounded
 * batches, reporting progress, so an old match is found without paging by hand. Reads only the
 * Days folder and its day folders, and never writes.
 */
function useJournalEntries(
  desktopId: string,
  tracker: CoachTracker,
  refreshToken: number,
  today: string,
  query: string,
  filters: JournalFilters,
) {
  const [folders, setFolders] = useState<string[] | null>(null);
  const [planner, setPlanner] = useState("");
  const [byDay, setByDay] = useState<ReadonlyMap<string, JournalRecord[]>>(() => new Map());
  const [pages, setPages] = useState(1);
  const [error, setError] = useState("");
  const trackerRef = useRef(tracker);
  trackerRef.current = tracker;
  /** Bumped when the desk or refresh changes, so reads for an old scope are discarded. */
  const scope = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshToken is a deliberate reload trigger.
  useEffect(() => {
    const run = ++scope.current;
    setFolders(null);
    setByDay(new Map());
    void (async () => {
      try {
        const areas = await desktopAreaFolders(desktopId);
        let names: string[] = [];
        try {
          const listing = await window.lattice.localWorkspace.listDirectory({
            desktopId,
            relativePath: daysFolderPath(areas.Planner),
          });
          names = listing.entries
            .filter((entry) => entry.kind === "folder" && isDayKey(entry.name))
            .map((entry) => entry.name)
            .sort((left, right) => right.localeCompare(left));
        } catch {
          // No Days folder yet.
        }
        if (run !== scope.current) return;
        setPlanner(areas.Planner);
        setFolders(names);
        setError("");
      } catch (caught) {
        if (run !== scope.current) return;
        setFolders([]);
        setError(errorText(caught, "Coach could not read the Journal."));
      }
    })();
    return () => {
      scope.current += 1;
    };
  }, [desktopId, refreshToken]);

  const needed = useMemo(
    () => (folders ? journalDaysNeeded(folders, pages, DAYS_PER_PAGE, today, query, filters) : []),
    [folders, pages, today, query, filters],
  );
  const batch = useMemo(
    () => nextJournalBatch(needed, new Set(byDay.keys()), DAYS_PER_BATCH),
    [needed, byDay],
  );
  const batchKey = batch.join("|");

  // Read the next batch of needed days; each finished batch re-runs this until none are missing.
  // A changed scope (desk, refresh, search cleared) cancels: its results are dropped.
  // biome-ignore lint/correctness/useExhaustiveDependencies: batchKey stands for batch.
  useEffect(() => {
    if (!folders || batch.length === 0) return;
    let cancelled = false;
    const run = scope.current;
    void (async () => {
      const read = await Promise.all(
        batch.map(
          async (day) =>
            [day, await readJournalDay(desktopId, planner, day, trackerRef.current)] as const,
        ),
      );
      if (cancelled || run !== scope.current) return;
      setByDay((current) => {
        const next = new Map(current);
        for (const [day, records] of read) next.set(day, records);
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [folders, planner, desktopId, batchKey]);

  const searching = journalSearching(query, filters);
  const records = useMemo(() => {
    if (!folders) return null;
    if (folders.length > 0 && byDay.size === 0) return null;
    return needed.flatMap((day) => byDay.get(day) ?? []);
  }, [folders, byDay, needed]);
  const read = needed.filter((day) => byDay.has(day)).length;

  return {
    records,
    error,
    /** Needed days still unread: the result is not final while this is above zero. */
    pending: folders ? needed.length - read : 0,
    read,
    needed: needed.length,
    hasMore: !searching && !!folders && folders.length > DAYS_PER_PAGE * pages,
    more: () => setPages((value) => value + 1),
  };
}

function JournalTimeline({
  desktopId,
  tracker,
  today,
  refreshToken,
  onOpenFile,
}: {
  desktopId: string;
  tracker: CoachTracker;
  today: string;
  refreshToken: number;
  onOpenFile: (entry: WorkspaceDirectoryEntry) => void;
}) {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<JournalFilters>(EMPTY_JOURNAL_FILTERS);
  const { records, error, pending, read, needed, hasMore, more } = useJournalEntries(
    desktopId,
    tracker,
    refreshToken,
    today,
    query,
    filters,
  );
  const searching = journalSearching(query, filters);
  const list = useMemo(
    () => journalFeed(records ?? [], today, query, filters) as JournalRecord[],
    [records, today, query, filters],
  );
  const projects = useMemo(() => journalProjects(records ?? []), [records]);
  return (
    <>
      <SearchBar
        label="Search journal"
        query={query}
        onQuery={setQuery}
        filterCount={activeFilterCount(filters)}
      >
        <FilterSelect
          label="Date"
          value={filters.date}
          options={[
            ["", "All dates"],
            ["today", "Today"],
            ["yesterday", "Yesterday"],
            ["week", "Last 7 days"],
            ["month", "Last 30 days"],
          ]}
          onChange={(date) => setFilters((value) => ({ ...value, date }))}
        />
        <FilterSelect
          label="Project"
          value={filters.project}
          options={[
            ["", "All projects"],
            ...projects.map((name): [string, string] => [name, name]),
          ]}
          onChange={(project) => setFilters((value) => ({ ...value, project }))}
        />
        <FilterSelect
          label="Entry type"
          value={filters.type}
          options={[
            ["", "All entries"],
            ["note", "Notes"],
            ["plan", "Plans"],
            ["report", "Reports"],
            ["file", "Files"],
          ]}
          onChange={(type) => setFilters((value) => ({ ...value, type }))}
        />
        {activeFilterCount(filters) > 0 && (
          <button
            type="button"
            className="coach-ghost"
            onClick={() => setFilters(EMPTY_JOURNAL_FILTERS)}
          >
            Clear
          </button>
        )}
      </SearchBar>
      <span className="coach-result" role="status">
        {records === null
          ? "Reading the day folders…"
          : `${list.length} ${list.length === 1 ? "entry" : "entries"}${
              searching && pending > 0 ? ` so far · searching older days, ${read} of ${needed}` : ""
            }`}
      </span>
      {error && <p className="coach-problem">{error}</p>}
      <section
        className="coach-feed"
        aria-label="Journal timeline"
        aria-busy={records === null || pending > 0}
      >
        {records !== null && list.length === 0 && (
          <p className="coach-empty-line">
            {pending > 0
              ? searching
                ? `Searching older days… ${read} of ${needed} read.`
                : "Reading the day folders…"
              : "No entries match."}
          </p>
        )}
        {list.map((item) => {
          const snippet = plainSnippet(item.body);
          return (
            <details key={item.relativePath} className="coach-entry coach-entry-details">
              <summary>
                <span className="coach-entry-main">
                  <span className="coach-sticker">
                    <strong>{item.title}</strong>
                    <span
                      className={`coach-badge ${item.type === "report" ? "done" : item.type === "plan" ? "" : "neutral"}`}
                    >
                      {JOURNAL_TYPE_LABEL[item.type]}
                    </span>
                  </span>
                  <span className="coach-meta">
                    {[relativeDayLabel(item.day, today), item.time, item.project]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {snippet && <span className="coach-preview">{snippet}</span>}
                </span>
              </summary>
              <div className="coach-entry-body">
                {item.body ? (
                  <p>{item.body.slice(0, 6000)}</p>
                ) : (
                  <p className="coach-quiet">{item.name}</p>
                )}
                <div className="coach-actions">
                  <button type="button" onClick={() => onOpenFile(item.entry)}>
                    <Icon name="file" /> Open file
                  </button>
                  <span className="coach-quiet coach-small">
                    {item.relativePath.split("/").slice(-2).join("/")}
                  </span>
                </div>
              </div>
            </details>
          );
        })}
      </section>
      {hasMore && (
        <button type="button" className="coach-more-button" onClick={more}>
          Show older days
        </button>
      )}
    </>
  );
}

/** Write a line about today: saved as its own note in today's day folder. */
function NoteComposer({
  desktopId,
  today,
  onSaved,
  onOpenFile,
}: {
  desktopId: string;
  today: string;
  onSaved: () => void;
  onOpenFile: (entry: WorkspaceDirectoryEntry) => void;
}) {
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ message: string; entry?: WorkspaceDirectoryEntry } | null>(
    null,
  );
  const save = async () => {
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      const api = window.lattice.localWorkspace;
      const areas = await desktopAreaFolders(desktopId);
      const folder = dayFolderPath(areas.Planner, today);
      await ensureWorkspaceFolder(desktopId, folder);
      const created = await api.createEntry({
        desktopId,
        parentPath: folder,
        name: newNoteName(new Date()),
        kind: "file",
        fileType: "markdown",
        allocateAvailableName: true,
      });
      const saved = await api.saveFile({
        desktopId,
        relativePath: created.created.relativePath,
        content: noteMarkdown(clean),
        expectedUpdatedAt: created.created.updatedAt,
      });
      setText("");
      setWriting(false);
      setResult({
        message: `Saved “${noteTitle(clean)}” to today.`,
        entry: { ...created.created, updatedAt: saved.updatedAt, size: saved.content.length },
      });
      onSaved();
    } catch (error) {
      setResult({ message: errorText(error, "Coach could not save the note.") });
    } finally {
      setBusy(false);
    }
  };
  if (!writing)
    return (
      <div className="coach-actions">
        <button type="button" className="coach-primary" onClick={() => setWriting(true)}>
          <Icon name="plus" /> Write a note
        </button>
        {result && (
          <span className="coach-result" role="status">
            {result.message}{" "}
            {result.entry && (
              <button
                type="button"
                className="coach-ghost"
                onClick={() => result.entry && onOpenFile(result.entry)}
              >
                Open
              </button>
            )}
          </span>
        )}
      </div>
    );
  return (
    <form
      className="coach-card coach-thought"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor="coach-journal-note">Today’s note</label>
      <textarea
        id="coach-journal-note"
        // biome-ignore lint/a11y/noAutofocus: the composer opens to type.
        autoFocus
        rows={3}
        value={text}
        placeholder="Write a line about today…"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            void save();
          }
          if (event.key === "Escape") setWriting(false);
        }}
      />
      <div className="coach-actions">
        <button type="submit" className="coach-primary" disabled={busy || !text.trim()}>
          Save note
        </button>
        <button type="button" onClick={() => setWriting(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function JournalModeView({
  desktopId,
  tracker,
  today,
  view,
  onView,
  onOpenFile,
  renderDay,
}: {
  desktopId: string;
  tracker: CoachTracker;
  today: string;
  view: JournalMode;
  onView: (view: JournalMode) => void;
  onOpenFile: (entry: WorkspaceDirectoryEntry) => void;
  /** The day-folder page (day note, files, move), refreshed after a note is written. */
  renderDay: (refreshToken: number) => ReactNode;
}) {
  const [refreshToken, setRefreshToken] = useState(0);
  return (
    <div className="coach-view coach-journal-view">
      <ViewHead title="Journal" hint="Notes, plans, and reports">
        <ViewTabs
          label="Journal view"
          value={view}
          options={[
            ["today", "Today"],
            ["timeline", "Timeline"],
          ]}
          onChange={onView}
        />
      </ViewHead>
      {view === "today" ? (
        <>
          <NoteComposer
            desktopId={desktopId}
            today={today}
            onOpenFile={onOpenFile}
            onSaved={() => setRefreshToken((value) => value + 1)}
          />
          <div className="coach-journal-day">{renderDay(refreshToken)}</div>
        </>
      ) : (
        <JournalTimeline
          desktopId={desktopId}
          tracker={tracker}
          today={today}
          refreshToken={refreshToken}
          onOpenFile={onOpenFile}
        />
      )}
    </div>
  );
}
