/**
 * Pure logic behind Coach's Inbox, Routines, Journal and Spread views and the Today position
 * control. Nothing here touches files or the DOM, so every rule is unit tested.
 */
import {
  type CoachEntryType,
  type CoachRoutine,
  type CoachTask,
  type CoachTracker,
  createInboxItem,
  finishTask,
  localDayOf,
  reopenTask,
  routineRunsOn,
  type SpreadFilters,
  type SpreadStatusFilter,
  type TaskStatus,
  taskStatus,
} from "../shared/coach-tracker";
import { shiftDay, weekDays } from "./today-model";

/* ---------------------------------- Today position ---------------------------------- */

export type DesktopTodayPosition = "hidden" | "left" | "right";
export type NarrowTodayPosition = "hidden" | "top" | "bottom";
export type TodayPosition = DesktopTodayPosition | NarrowTodayPosition;

export interface TodayPlacementPreference {
  desktop: DesktopTodayPosition;
  narrow: NarrowTodayPosition;
}

export const TODAY_PLACEMENT_STORAGE_KEY = "coach.today-position.v1";
export const DEFAULT_TODAY_PLACEMENT: TodayPlacementPreference = { desktop: "left", narrow: "top" };
export const DESKTOP_TODAY_POSITIONS: DesktopTodayPosition[] = ["hidden", "left", "right"];
export const NARROW_TODAY_POSITIONS: NarrowTodayPosition[] = ["hidden", "top", "bottom"];

/** Tolerant reader: an unknown or damaged value falls back to Left (desktop) and Top (narrow). */
export function parseTodayPlacement(value: string | null): TodayPlacementPreference {
  if (!value) return { ...DEFAULT_TODAY_PLACEMENT };
  try {
    const parsed = JSON.parse(value) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_TODAY_PLACEMENT };
    return {
      desktop: DESKTOP_TODAY_POSITIONS.includes(parsed.desktop as DesktopTodayPosition)
        ? (parsed.desktop as DesktopTodayPosition)
        : DEFAULT_TODAY_PLACEMENT.desktop,
      narrow: NARROW_TODAY_POSITIONS.includes(parsed.narrow as NarrowTodayPosition)
        ? (parsed.narrow as NarrowTodayPosition)
        : DEFAULT_TODAY_PLACEMENT.narrow,
    };
  } catch {
    return { ...DEFAULT_TODAY_PLACEMENT };
  }
}

export function serializeTodayPlacement(value: TodayPlacementPreference): string {
  return JSON.stringify({ version: 1, desktop: value.desktop, narrow: value.narrow });
}

/** The position that applies at the current width. */
export function activeTodayPosition(
  preference: TodayPlacementPreference,
  narrow: boolean,
): TodayPosition {
  return narrow ? preference.narrow : preference.desktop;
}

/** Change only the choice for the current width; the other is kept as it was. */
export function chooseTodayPosition(
  preference: TodayPlacementPreference,
  narrow: boolean,
  position: TodayPosition,
): TodayPlacementPreference {
  if (narrow) {
    return NARROW_TODAY_POSITIONS.includes(position as NarrowTodayPosition)
      ? { ...preference, narrow: position as NarrowTodayPosition }
      : preference;
  }
  return DESKTOP_TODAY_POSITIONS.includes(position as DesktopTodayPosition)
    ? { ...preference, desktop: position as DesktopTodayPosition }
    : preference;
}

export function todayPositionLabel(position: TodayPosition): string {
  return position.charAt(0).toUpperCase() + position.slice(1);
}

/** Arrow/Home/End movement through the menu's options, wrapping at the ends. */
export function menuIndexAfterKey(key: string, current: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") return current < 0 ? 0 : (current + 1) % count;
  if (key === "ArrowUp") return current < 0 ? count - 1 : (current - 1 + count) % count;
  return null;
}

/* ---------------------------------- Shared helpers ---------------------------------- */

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function dateOf(day: string): Date {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1, 12);
}

/** "Sat, 12 Dec" */
export function compactDayLabel(day: string): string {
  const value = dateOf(day);
  return `${WEEKDAY_SHORT[value.getDay()]}, ${value.getDate()} ${MONTH_SHORT[value.getMonth()]}`;
}

/** "Today", "Yesterday", "Tomorrow" or "Sat, 12 Dec". */
export function relativeDayLabel(day: string, today: string): string {
  if (!day) return "Inbox";
  if (day === today) return "Today";
  if (day === shiftDay(today, -1)) return "Yesterday";
  if (day === shiftDay(today, 1)) return "Tomorrow";
  return compactDayLabel(day);
}

/** "7–13 December" or "29 Dec – 4 Jan". */
export function weekRangeLabel(days: readonly string[]): string {
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) return "";
  const start = dateOf(first);
  const end = dateOf(last);
  if (start.getMonth() === end.getMonth()) {
    const month = end.toLocaleDateString("en-GB", { month: "long" });
    return `${start.getDate()}–${end.getDate()} ${month}`;
  }
  return `${start.getDate()} ${MONTH_SHORT[start.getMonth()]} – ${end.getDate()} ${MONTH_SHORT[end.getMonth()]}`;
}

function includesQuery(values: readonly (string | undefined)[], query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return values.some((value) => value?.toLowerCase().includes(needle));
}

/* ------------------------------------- Routines ------------------------------------- */

/** Today's occurrence of each routine (fixed by `occurrence`, even if the task was moved). */
export function routineOccurrences(tracker: CoachTracker, day: string): CoachTask[] {
  return tracker.tasks
    .filter((item) => item.routineId && (item.occurrence ?? item.date) === day)
    .sort(
      (left, right) =>
        (left.time ?? "99:99").localeCompare(right.time ?? "99:99") ||
        left.title.localeCompare(right.title),
    );
}

/** The next day (after `today`, within two weeks) a routine is scheduled to run. */
export function nextRunDay(routine: CoachRoutine, today: string): string | null {
  for (let offset = 1; offset <= 14; offset += 1) {
    const day = shiftDay(today, offset);
    if (routineRunsOn(routine, day)) return day;
  }
  return null;
}

/** Active routines that do not run today, for the "Not scheduled today" line. */
export function routinesOffToday(tracker: CoachTracker, today: string) {
  const present = new Set(routineOccurrences(tracker, today).map((item) => item.routineId));
  return tracker.routines
    .filter((item) => item.active && !routineRunsOn(item, today) && !present.has(item.id))
    .map((item) => ({ routine: item, next: nextRunDay(item, today) }));
}

/**
 * Mark a routine occurrence done (or not done again) from Routines. The same task record is what
 * Focus, Spread and the habit tracker show. Where Focus resumes is left untouched.
 */
export function toggleOccurrenceDone(
  tracker: CoachTracker,
  taskId: string,
  at: string,
  today: string,
): CoachTracker {
  const item = tracker.tasks.find((task) => task.id === taskId);
  if (!item) return tracker;
  if (item.doneAt) return reopenTask(tracker, taskId);
  const finished = finishTask(tracker, taskId, { at }, today);
  return { ...finished, resume: tracker.resume };
}

export type HabitState = "done" | "open" | "missed" | "upcoming" | "unscheduled";

export interface HabitCell {
  day: string;
  state: HabitState;
  taskId?: string;
}

export interface HabitRow {
  id: string;
  title: string;
  /** Paused, or removed (its saved occurrences remain). */
  note?: "Paused" | "Removed";
  cells: HabitCell[];
}

export interface HabitWeek {
  days: string[];
  today: string;
  rows: HabitRow[];
}

/**
 * A Monday-first week of routine completion. A day with an occurrence shows done/open/missed; a
 * scheduled day without one shows missed (past) or upcoming; any other day is unscheduled, so a
 * weekend for a weekday routine never looks like a missed day.
 */
export function habitWeek(tracker: CoachTracker, anyDayInWeek: string, today: string): HabitWeek {
  const days = weekDays(anyDayInWeek);
  const occurrences = new Map<string, CoachTask>();
  for (const item of tracker.tasks) {
    if (!item.routineId) continue;
    occurrences.set(`${item.routineId}:${item.occurrence ?? item.date}`, item);
  }
  const cellFor = (routineId: string, day: string, scheduled: boolean): HabitCell => {
    const task = occurrences.get(`${routineId}:${day}`);
    if (task) {
      return {
        day,
        taskId: task.id,
        state: task.doneAt ? "done" : day < today ? "missed" : "open",
      };
    }
    if (!scheduled) return { day, state: "unscheduled" };
    return { day, state: day > today ? "upcoming" : day === today ? "open" : "missed" };
  };
  const rows: HabitRow[] = tracker.routines.map((routine) => {
    const createdDay = localDayOf(routine.createdAt);
    return {
      id: routine.id,
      title: routine.title,
      note: routine.active ? undefined : "Paused",
      cells: days.map((day) =>
        cellFor(
          routine.id,
          day,
          // Days before the routine existed are not scheduled; paused routines run on no day.
          routineRunsOn(routine, day) && (createdDay <= day || day >= today),
        ),
      ),
    };
  });
  // Occurrences of routines that were since removed stay visible for the days they happened.
  const known = new Set(tracker.routines.map((item) => item.id));
  const removed = new Map<string, string>();
  for (const item of tracker.tasks) {
    if (!item.routineId || known.has(item.routineId)) continue;
    if (days.includes(item.occurrence ?? item.date)) removed.set(item.routineId, item.title);
  }
  for (const [id, title] of removed)
    rows.push({
      id,
      title,
      note: "Removed",
      cells: days.map((day) => cellFor(id, day, false)),
    });
  return { days, today, rows };
}

/* -------------------------------------- Spread -------------------------------------- */

export const SPREAD_STATUS_OPTIONS: [SpreadStatusFilter, string][] = [
  ["", "All statuses"],
  ["open", "Open"],
  ["focus", "In focus"],
  ["due", "Due"],
  ["todo", "To do"],
  ["upcoming", "Upcoming"],
  ["done", "Completed"],
];

export const EMPTY_SPREAD_FILTERS: SpreadFilters = { status: "", project: "", tag: "" };

export function matchesStatus(filter: SpreadStatusFilter, status: TaskStatus): boolean {
  if (!filter) return true;
  if (filter === "focus") return status === "now" || status === "next";
  if (filter === "open") return status !== "done";
  return status === filter;
}

/** Newest first: by day, then time, then when it was created. Upcoming days come first. */
function newestFirst(left: CoachTask, right: CoachTask): number {
  return (
    right.date.localeCompare(left.date) ||
    (right.time ?? right.doneAt?.slice(11, 16) ?? "").localeCompare(
      left.time ?? left.doneAt?.slice(11, 16) ?? "",
    ) ||
    right.createdAt.localeCompare(left.createdAt)
  );
}

/** One line under the title: the next step, the outcome, or the start of the notes. */
export function taskPreview(item: CoachTask): string {
  if (item.doneAt) return item.outcome ? `Done · ${item.outcome}` : "Done.";
  const next = item.steps.find((step) => !step.doneAt);
  if (next) {
    const done = item.steps.filter((step) => step.doneAt).length;
    return `Next step · ${next.title} (${done + 1} of ${item.steps.length})`;
  }
  if (item.notes.trim()) return item.notes.trim().replace(/\s+/g, " ").slice(0, 240);
  if (item.why) return item.why;
  return item.kind === "reminder" ? "Reminder" : "";
}

export interface SpreadEntry {
  task: CoachTask;
  status: TaskStatus;
  preview: string;
}

export interface SpreadQuery {
  view: "timeline" | "today";
  query: string;
  filters: SpreadFilters;
}

export function spreadFeed(
  tracker: CoachTracker,
  today: string,
  nowTime: string,
  { view, query, filters }: SpreadQuery,
): SpreadEntry[] {
  return [...tracker.tasks]
    .filter(
      (item) =>
        view === "timeline" ||
        item.date === today ||
        (item.doneAt !== undefined && localDayOf(item.doneAt) === today),
    )
    .sort(newestFirst)
    .map((task) => ({
      task,
      status: taskStatus(tracker, task, today, nowTime),
      preview: taskPreview(task),
    }))
    .filter(
      ({ task, status, preview }) =>
        matchesStatus(filters.status, status) &&
        (!filters.project || task.project === filters.project) &&
        (!filters.tag || task.tags.includes(filters.tag)) &&
        includesQuery(
          [
            task.title,
            task.project,
            task.notes,
            task.assignee,
            task.place,
            task.outcome,
            task.why,
            task.doneLooksLike,
            task.date,
            relativeDayLabel(task.date, today),
            preview,
            status,
            ...task.tags.map((tag) => `#${tag}`),
            ...task.steps.map((step) => step.title),
          ],
          query,
        ),
    );
}

export function spreadOptions(tracker: CoachTracker) {
  const projects = new Set<string>();
  const tags = new Set<string>();
  for (const item of tracker.tasks) {
    if (item.project) projects.add(item.project);
    for (const tag of item.tags) tags.add(tag);
  }
  const sorted = (values: Set<string>) => [...values].sort((a, b) => a.localeCompare(b));
  return { projects: sorted(projects), tags: sorted(tags) };
}

export function activeFilterCount(filters: object): number {
  return Object.values(filters).filter(Boolean).length;
}

/* -------------------------------------- Journal ------------------------------------- */

export type JournalType = "note" | "plan" | "report" | "file";

export const JOURNAL_TYPE_LABEL: Record<JournalType, string> = {
  note: "Note",
  plan: "Plan",
  report: "Report",
  file: "File",
};

export type JournalDateFilter = "" | "today" | "yesterday" | "week" | "month";

export interface JournalFilters {
  type: "" | JournalType;
  project: string;
  date: JournalDateFilter;
}

export const EMPTY_JOURNAL_FILTERS: JournalFilters = { type: "", project: "", date: "" };

export interface JournalEntry {
  relativePath: string;
  name: string;
  day: string;
  /** Local HH:MM the file was last written. */
  time: string;
  updatedAt: string;
  type: JournalType;
  title: string;
  body: string;
  project?: string;
  fileType: string;
}

export function journalTypeOf(name: string, fileType: string): JournalType {
  if (fileType !== "markdown" && fileType !== "text") return "file";
  if (/^Report - /i.test(name)) return "report";
  if (/^Plan - /i.test(name)) return "plan";
  return "note";
}

/** Split Markdown into a title (first heading or line) and a plain body without front matter. */
export function markdownSummary(content: string): { title: string; body: string } {
  let text = content.replace(/^\uFEFF/, "");
  if (text.startsWith("---")) {
    const end = text.indexOf("\n---", 3);
    if (end >= 0) text = text.slice(text.indexOf("\n", end + 1) + 1);
  }
  const lines = text.split(/\r?\n/);
  const firstIndex = lines.findIndex((line) => line.trim());
  const first = firstIndex >= 0 ? (lines[firstIndex] ?? "") : "";
  const isHeading = /^#{1,6}\s/.test(first);
  const title = first
    .replace(/^#{1,6}\s+/, "")
    .trim()
    .slice(0, 200);
  const rest = isHeading ? lines.slice(firstIndex + 1) : lines.slice(firstIndex);
  const body = rest
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, body };
}

/** Plain one-paragraph text for a two-line preview. */
export function plainSnippet(body: string, max = 280): string {
  // Coach reports and plans open with "- Day:", "- Project:" lines; the outcome says more.
  const outcome = /^## Outcome\s*\n+([\s\S]*?)(?:\n## |$)/m.exec(body)?.[1];
  const source = outcome?.trim() ? outcome : body;
  return source
    .replace(/^- (Day|Finished|Saved|Project|Tags):.*$/gm, "")
    .replace(/^#{1,6}\s+.*$/gm, "")
    .replace(/^\s*[-*]\s+\[[ xX]\]\s+/gm, "")
    .replace(/^\s*[-*]\s+/gm, "")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** The project of a report or plan, from the task that wrote it or its "- Project:" line. */
export function journalProject(
  tracker: CoachTracker,
  relativePath: string,
  body: string,
): string | undefined {
  const owner = tracker.tasks.find(
    (item) => item.reportPath === relativePath || item.planPath === relativePath,
  );
  if (owner?.project) return owner.project;
  const line = /^- Project:\s*(.+)$/m.exec(body);
  return line?.[1]?.trim().slice(0, 80) || undefined;
}

function dayInRange(day: string, filter: JournalDateFilter, today: string): boolean {
  if (!filter) return true;
  if (filter === "today") return day === today;
  if (filter === "yesterday") return day === shiftDay(today, -1);
  if (filter === "week") return day <= today && day > shiftDay(today, -7);
  return day <= today && day > shiftDay(today, -30);
}

export function journalFeed<T extends JournalEntry>(
  entries: readonly T[],
  today: string,
  query: string,
  filters: JournalFilters,
): T[] {
  return [...entries]
    .sort(
      (left, right) =>
        right.day.localeCompare(left.day) || right.updatedAt.localeCompare(left.updatedAt),
    )
    .filter(
      (entry) =>
        (!filters.type || entry.type === filters.type) &&
        (!filters.project || entry.project === filters.project) &&
        dayInRange(entry.day, filters.date, today) &&
        includesQuery(
          [
            entry.title,
            entry.name,
            entry.body,
            entry.project,
            JOURNAL_TYPE_LABEL[entry.type],
            entry.day,
            relativeDayLabel(entry.day, today),
          ],
          query,
        ),
    );
}

/** Whether a search or filter is active, so the Timeline must cover the whole archive. */
export function journalSearching(query: string, filters: JournalFilters): boolean {
  return !!query.trim() || activeFilterCount(filters) > 0;
}

/**
 * Day folders (newest first) the Timeline needs read. Unfiltered it pages `perPage` days at a
 * time; any search or filter covers every day the date filter allows, so a match in an old
 * folder is never reported missing.
 */
export function journalDaysNeeded(
  folders: readonly string[],
  pages: number,
  perPage: number,
  today: string,
  query: string,
  filters: JournalFilters,
): string[] {
  if (!journalSearching(query, filters)) return folders.slice(0, Math.max(1, pages) * perPage);
  return folders.filter((day) => dayInRange(day, filters.date, today));
}

/** The next bounded batch of needed day folders that have not been read yet, newest first. */
export function nextJournalBatch(
  needed: readonly string[],
  loaded: ReadonlySet<string>,
  size: number,
): string[] {
  const batch: string[] = [];
  for (const day of needed) {
    if (batch.length >= size) break;
    if (!loaded.has(day)) batch.push(day);
  }
  return batch;
}

export function journalProjects(entries: readonly JournalEntry[]): string[] {
  return [
    ...new Set(entries.map((entry) => entry.project).filter((value): value is string => !!value)),
  ].sort((a, b) => a.localeCompare(b));
}

/** Title for a written note: its first line, kept short. */
export function noteTitle(text: string): string {
  const first = text.trim().split(/\r?\n/)[0] ?? "";
  return (
    first
      .replace(/^#+\s*/, "")
      .slice(0, 80)
      .trim() || "Note"
  );
}

/** Markdown for a note written in Journal: the first line becomes its heading. */
export function noteMarkdown(text: string): string {
  const clean = text.trim();
  const lines = clean.split(/\r?\n/);
  const first = lines[0] ?? "";
  if (/^#{1,6}\s/.test(first)) return `${clean}\n`;
  const rest = lines.slice(1).join("\n").trim();
  return `# ${first.trim()}\n${rest ? `\n${rest}\n` : ""}`;
}

/* --------------------------------------- Inbox -------------------------------------- */

export interface InboxItem {
  relativePath: string;
  name: string;
  /** Text of a captured thought, or the file name for anything else. */
  text: string;
  /** An HTTPS link found in the thought, opened in Coach's browser. */
  link?: string;
  /** When it was captured (front matter) or last changed. */
  at: string;
  kind: "thought" | "file" | "folder";
  fileType: string;
}

/** The `created_at` of a captured Inbox note, if it has one. */
export function capturedAt(content: string): string | undefined {
  if (!content.startsWith("---")) return undefined;
  const end = content.indexOf("\n---", 3);
  const header = end >= 0 ? content.slice(0, end) : "";
  const match = /^created_at:\s*"?([^"\r\n]+)"?\s*$/m.exec(header);
  return match?.[1] && !Number.isNaN(Date.parse(match[1])) ? match[1] : undefined;
}

export function legacyInboxId(content: string, desktopId: string): string | undefined {
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1];
  if (!header) return undefined;
  const field = (key: string) =>
    header
      .split(/\r?\n/)
      .find((line) => line.startsWith(`${key}: `))
      ?.slice(key.length + 2);
  if (
    field("coach_type") !== '"inbox-item"' ||
    field("kind") !== '"note"' ||
    field("desktop_id") !== JSON.stringify(desktopId)
  )
    return undefined;
  const id = /^"([a-f0-9-]{36})"$/.exec(field("coach_id") ?? "")?.[1];
  return id ? `inbox-${id}` : undefined;
}

export function firstHttpsLink(text: string): string | undefined {
  const match = /https:\/\/[^\s<>"')\]]+/i.exec(text);
  if (!match) return undefined;
  try {
    const url = new URL(match[0]);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** The thought's own text: the body of a capture, or its heading when the body repeats it. */
export function thoughtText(content: string): string {
  const { title, body } = markdownSummary(content);
  if (!body) return title;
  if (title && body.startsWith(title.replace(/…$/, ""))) return body;
  return title && !body.includes(title) ? `${title}\n${body}` : body;
}

/** Inbox entries read per page; older ones load on request so the stream never drops any. */
export const INBOX_PAGE_SIZE = 50;

/**
 * One stable newest-first order for the whole Inbox listing (last change, then path), so later
 * pages append below earlier ones without reshuffling what is already shown.
 */
export function orderInboxEntries<T extends { relativePath: string; updatedAt: string }>(
  entries: readonly T[],
): T[] {
  return [...entries].sort(
    (left, right) =>
      right.updatedAt.localeCompare(left.updatedAt) ||
      left.relativePath.localeCompare(right.relativePath),
  );
}

export function sortInbox(items: readonly InboxItem[]): InboxItem[] {
  return [...items].sort((left, right) => right.at.localeCompare(left.at));
}

/** Title for a captured thought file: the first line, or the link host for a bare link. */
export function thoughtTitle(text: string): string {
  const clean = text.trim();
  const link = firstHttpsLink(clean);
  if (link && (clean === link || `${clean}/` === link)) {
    const url = new URL(link);
    return `${url.hostname.replace(/^www\./, "")}${url.pathname === "/" ? "" : url.pathname}`.slice(
      0,
      80,
    );
  }
  return (clean.split(/\r?\n/)[0] ?? clean).slice(0, 80).trim() || "Thought";
}

export function inboxCapture(
  text: string,
  at: string,
  entryType: CoachEntryType = "note",
): CoachTask | null {
  const clean = text.trim();
  if (!clean) return null;
  const title = thoughtTitle(clean);
  return {
    ...createInboxItem(title, clean === title ? "" : clean.slice(0, 20_000), at),
    entryType,
    link: firstHttpsLink(clean),
  };
}
