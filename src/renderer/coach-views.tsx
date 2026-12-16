import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  type CoachTask,
  type CoachRoutine,
  type CoachTracker,
  type JournalView as JournalMode,
  entryTypeOf,
  hideRetiredPlan,
  localTimeOf,
  routinePreviews,
  shortDayLabel,
  type RoutinesView as RoutinesMode,
  type SpreadView as SpreadMode,
  type SpreadPreferences,
} from "../shared/coach-tracker";
import type { WorkspaceDirectoryEntry } from "../shared/contracts";
import { localClock } from "./coach-tracker-store";
import {
  activeFilterCount,
  compactDayLabel,
  EMPTY_JOURNAL_FILTERS,
  EMPTY_SPREAD_FILTERS,
  type HabitState,
  habitWeek,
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
  plainSnippet,
  relativeDayLabel,
  routineOccurrences,
  routinesOffToday,
  SPREAD_STATUS_OPTIONS,
  spreadFeed,
  spreadOptions,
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

export function HabitTracker({
  tracker,
  today,
  onOpen,
}: {
  tracker: CoachTracker;
  today: string;
  onOpen?: (id: string) => void;
}) {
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
                      {onOpen && cell.taskId ? (
                        <button
                          type="button"
                          className={`coach-habit-mark ${cell.state}`}
                          aria-label={`${row.title}, ${compactDayLabel(cell.day)}: ${mark.label}`}
                          onClick={() => {
                            if (cell.taskId) onOpen(cell.taskId);
                          }}
                        >
                          {mark.glyph}
                        </button>
                      ) : (
                        <span
                          className={`coach-habit-mark ${cell.state}`}
                          role="img"
                          aria-label={`${row.title}, ${compactDayLabel(cell.day)}: ${mark.label}`}
                          title={mark.label}
                        >
                          {mark.glyph}
                        </span>
                      )}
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
  onBack,
  view,
  onView,
  onToggle,
  onOpen,
  onAdd,
  management,
}: {
  tracker: CoachTracker;
  today: string;
  onBack?: () => void;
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
        {onBack && (
          <button type="button" onClick={onBack}>
            Back to Timeline
          </button>
        )}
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
        <HabitTracker tracker={tracker} today={today} onOpen={onOpen} />
      )}
      <details className="coach-manage" open={onBack ? true : undefined}>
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
  selectedDay?: string,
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

  const needed = useMemo(() => {
    if (!folders) return [];
    if (selectedDay && !query.trim()) return folders.includes(selectedDay) ? [selectedDay] : [];
    return journalDaysNeeded(folders, pages, DAYS_PER_PAGE, today, query, filters);
  }, [folders, pages, today, query, filters, selectedDay]);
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
    hasMore: !selectedDay && !searching && !!folders && folders.length > DAYS_PER_PAGE * pages,
    more: () => setPages((value) => value + 1),
  };
}

export const TIMELINE_FILTERS = [
  ["tasks", "Tasks"],
  ["journal", "Journal"],
  ["events", "Events"],
  ["routines", "Routines"],
] as const;

export type TimelineFilter = (typeof TIMELINE_FILTERS)[number][0];

export function CoachTimeline({
  tracker,
  today,
  desktopId,
  date,
  onDate,
  filters,
  onFilters,
  onOpen,
  onEvent,
  onPreview,
  onOpenFile,
  onDay,
  onRoutines,
  onArchive,
  onPreferences,
}: {
  tracker: CoachTracker;
  today: string;
  desktopId: string;
  date: string;
  onDate: (date: string) => void;
  filters: TimelineFilter[];
  onFilters: (filters: TimelineFilter[]) => void;
  onOpen: (id: string) => void;
  onEvent: (id: string) => void;
  onPreview: (task: CoachTask) => void;
  onOpenFile: (entry: WorkspaceDirectoryEntry) => void;
  onDay: (day: string) => void;
  onRoutines: () => void;
  onArchive: () => void;
  onPreferences: (preferences: SpreadPreferences) => void;
}) {
  const [query, setQuery] = useState("");
  const [journalFilters, setJournalFilters] = useState<JournalFilters>(EMPTY_JOURNAL_FILTERS);
  const stored = tracker.resume.spread;
  const taskFilters = stored?.filters ?? EMPTY_SPREAD_FILTERS;
  const projects = spreadOptions(tracker);
  const dateCursor = date || today;
  const showJournal = filters.includes("journal");
  const journal = useJournalEntries(
    desktopId,
    tracker,
    0,
    today,
    query,
    journalFilters,
    date || undefined,
  );
  const journalEntries = showJournal
    ? journalFeed(journal.records ?? [], today, query, journalFilters)
    : [];
  const activeFilters = activeFilterCount(taskFilters) + activeFilterCount(journalFilters);
  const updateTaskFilter = (key: keyof typeof taskFilters, value: string) =>
    onPreferences({
      groupBy: "timeline",
      sort: "newest",
      view: "timeline",
      ...stored,
      filters: { ...taskFilters, [key]: value },
    });
  const dates = [
    ...new Set([
      ...Array.from({ length: 14 }, (_, index) => shiftDay(today, index + 1)),
      ...(date > today ? [date] : []),
    ]),
  ];
  const previews = routinePreviews(tracker, dates, today);
  const itemMatches = (text: string) =>
    text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const inRange = (day: string) => query.trim() || !date || day === date;
  const groups = new Map<
    string,
    { key: string; title: string; time: string; meta: string; open: () => void }[]
  >();
  const add = (day: string, row: NonNullable<ReturnType<typeof groups.get>>[number]) => {
    if (!inRange(day)) return;
    const entries = groups.get(day) ?? [];
    if (entries.some((entry) => entry.key === row.key)) return;
    entries.push(row);
    groups.set(day, entries);
  };
  if (filters.includes("tasks") || filters.includes("routines")) {
    const entries = spreadFeed(
      { ...tracker, tasks: [...tracker.tasks, ...previews] },
      today,
      localClock().time,
      { view: "timeline", query, filters: taskFilters },
    );
    const previewIds = new Set(previews.map((item) => item.id));
    for (const { task, status, preview } of entries) {
      if (entryTypeOf(task) !== "task" || hideRetiredPlan(tracker, task)) continue;
      if (!filters.includes("tasks") && !task.routineId) continue;
      if (!task.date && !query.trim()) continue;
      const scheduledPreview = previewIds.has(task.id);
      add(task.date, {
        key: task.id,
        title: task.title,
        time: task.time ?? "",
        meta: [
          task.routineId ? "Routine" : "To-do",
          scheduledPreview ? "Scheduled preview" : (STATUS_BADGE[status]?.label ?? status),
          preview,
        ]
          .filter(Boolean)
          .join(" · "),
        open: () => (scheduledPreview ? onPreview(task) : onOpen(task.id)),
      });
    }
  }
  if (showJournal) {
    for (const item of tracker.tasks) {
      if (
        (item.entryType !== "note" && !item.journalDay) ||
        (!(item.journalDay ?? item.date) && !query.trim()) ||
        (journalFilters.type && journalFilters.type !== "note") ||
        (journalFilters.project && item.project !== journalFilters.project) ||
        !itemMatches([item.title, item.notes, item.link, item.assignee, item.place, ...item.tags].filter(Boolean).join(" "))
      )
        continue;
      add(item.journalDay ?? item.date, {
        key: item.id,
        title: item.title,
        time: item.time ?? "",
        meta: item.entryType === "note" ? "Note" : "Journal entry",
        open: () => onOpen(item.id),
      });
    }
    for (const item of journalEntries) {
      add(item.day, {
        key: item.relativePath,
        title: item.title,
        time: item.time,
        meta: JOURNAL_TYPE_LABEL[item.type],
        open: () => (item.name === `${item.day}.md` ? onDay(item.day) : onOpenFile(item.entry)),
      });
    }
  }
  if (filters.includes("events")) {
    const addEvent = (
      key: string,
      title: string,
      date: string,
      time: string,
      details: string,
      open: () => void,
    ) => {
      if (itemMatches(`${title} ${details}`)) add(date, { key, title, time, meta: "Event", open });
    };
    for (const event of tracker.tasks.filter((item) => item.entryType === "event"))
      addEvent(event.id, event.title, event.date, event.time ?? "All day", event.notes, () =>
        onOpen(event.id),
      );
    for (const event of tracker.calendar.events)
      addEvent(
        `event:${event.id}`,
        event.title,
        event.date,
        event.start ?? "All day",
        event.location ?? "",
        () => onEvent(event.id),
      );
  }
  const orderedDays = [...groups.keys()].sort((a, b) => {
    const bucket = (day: string) => (day === today ? 0 : day > today ? 1 : day ? 2 : 3);
    return (
      bucket(a) - bucket(b) || (a > today && b > today ? a.localeCompare(b) : b.localeCompare(a))
    );
  });
  return (
    <div className="coach-view coach-timeline">
      <ViewHead title="Timeline">
        <button type="button" onClick={onArchive}>Archive</button>
        <button type="button" onClick={onRoutines}>
          Manage routines
        </button>
      </ViewHead>
      <fieldset className="coach-timeline-filters">
        <legend className="sr-only">Timeline filters</legend>
        {TIMELINE_FILTERS.map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={filters.includes(key)}
            onClick={() =>
              onFilters(
                filters.includes(key) ? filters.filter((item) => item !== key) : [...filters, key],
              )
            }
          >
            {label}
          </button>
        ))}
      </fieldset>
      <div className="coach-actions">
        <button
          type="button"
          aria-label="Previous date"
          onClick={() => onDate(shiftDay(dateCursor, -1))}
        >
          <Icon name="arrow-left" />
        </button>
        <label className="coach-entry-schedule">
          Jump to date{" "}
          <input
            type="date"
            value={dateCursor}
            onChange={(event) => {
              const day = event.currentTarget.value;
              if (isDayKey(day)) onDate(day);
            }}
          />
        </label>
        <button
          type="button"
          aria-label="Next date"
          onClick={() => onDate(shiftDay(dateCursor, 1))}
        >
          <Icon name="arrow-right" />
        </button>
        <button type="button" onClick={() => onDate("")}>
          Today
        </button>
        <button type="button" onClick={() => onDay(dateCursor)}>
          Open day journal
        </button>
      </div>
      <SearchBar
        label="Search Timeline"
        query={query}
        onQuery={setQuery}
        filterCount={activeFilters}
      >
        <FilterSelect
          label="Task status"
          value={taskFilters.status}
          options={SPREAD_STATUS_OPTIONS}
          onChange={(value) => updateTaskFilter("status", value)}
        />
        <FilterSelect
          label="Task project"
          value={taskFilters.project}
          options={[
            ["", "All projects"],
            ...projects.projects.map((name): [string, string] => [name, name]),
          ]}
          onChange={(value) => updateTaskFilter("project", value)}
        />
        <FilterSelect
          label="Task tag"
          value={taskFilters.tag}
          options={[
            ["", "All tags"],
            ...projects.tags.map((name): [string, string] => [name, `#${name}`]),
          ]}
          onChange={(value) => updateTaskFilter("tag", value)}
        />
        {showJournal && (
          <FilterSelect
            label="Journal type"
            value={journalFilters.type}
            options={[
              ["", "All journal entries"],
              ...(Object.entries(JOURNAL_TYPE_LABEL) as [JournalEntry["type"], string][]),
            ]}
            onChange={(type) => setJournalFilters({ ...journalFilters, type })}
          />
        )}
        {showJournal && (
          <FilterSelect
            label="Journal project"
            value={journalFilters.project}
            options={[
              ["", "All projects"],
              ...journalProjects(journal.records ?? []).map((name): [string, string] => [
                name,
                name,
              ]),
            ]}
            onChange={(project) => setJournalFilters({ ...journalFilters, project })}
          />
        )}
        {activeFilters > 0 && (
          <button
            type="button"
            onClick={() => {
              onPreferences({
                groupBy: "timeline",
                sort: "newest",
                ...stored,
                filters: EMPTY_SPREAD_FILTERS,
              });
              setJournalFilters(EMPTY_JOURNAL_FILTERS);
            }}
          >
            Clear filters
          </button>
        )}
      </SearchBar>
      {orderedDays.map((day) => (
        <section key={day} className="coach-timeline-group">
          <h2>
            {day === today ? `Today · ${shortDayLabel(day)}` : day ? shortDayLabel(day) : "Inbox"}
          </h2>
          {(groups.get(day) ?? [])
            .sort((a, b) => a.time.localeCompare(b.time))
            .map((row) => (
              <button
                key={row.key}
                type="button"
                className="coach-entry coach-entry-button"
                onClick={row.open}
              >
                <span className="coach-entry-main">
                  <strong>{row.title}</strong>
                  <small className="coach-meta">
                    {[row.time, row.meta].filter(Boolean).join(" · ")}
                  </small>
                </span>
                <Icon name="arrow-right" />
              </button>
            ))}
        </section>
      ))}
      {showJournal && (journal.error || journal.pending > 0) && (
        <p role="status" className="coach-quiet">
          {journal.error || "Reading Journal…"}
        </p>
      )}
      {orderedDays.length === 0 && !(showJournal && journal.pending > 0) && (
        <p className="coach-empty-line">No matching items.</p>
      )}
      {showJournal && journal.hasMore && (
        <button type="button" onClick={journal.more}>
          Show older journal entries
        </button>
      )}
    </div>
  );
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
  onBack,
  view,
  onView,
  onOpenFile,
  renderDay,
}: {
  desktopId: string;
  tracker: CoachTracker;
  today: string;
  onBack?: () => void;
  view: JournalMode;
  onView: (view: JournalMode) => void;
  onOpenFile: (entry: WorkspaceDirectoryEntry) => void;
  /** The day-folder page (day note, files, move), refreshed after a note is written. */
  renderDay: (refreshToken: number) => ReactNode;
}) {
  const [refreshToken, setRefreshToken] = useState(0);
  return (
    <div className={`coach-view coach-journal-view${view === "today" ? " coach-journal-day-view" : ""}`}>
      <ViewHead
        title={view === "today" ? "Day Journal" : "Journal archive"}
        hint="Notes, plans, and reports"
      >
        {onBack && (
          <button type="button" onClick={onBack}>
            Back to Timeline
          </button>
        )}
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
          <div className="coach-journal-day">{renderDay(refreshToken)}</div>
          <details className="coach-journal-file-composer">
            <summary>Write a Markdown file</summary>
            <NoteComposer
              desktopId={desktopId}
              today={today}
              onOpenFile={onOpenFile}
              onSaved={() => setRefreshToken((value) => value + 1)}
            />
          </details>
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
