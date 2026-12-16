/**
 * The Coach task tracker: one `.coach` file (`kind: "tracker"`) per desktop, kept at
 * `Planner/Coach/tracker.coach`. Everything here is pure so it can be tested without Electron.
 *
 * Rules that protect the point of the feature (doing one thing at a time):
 * - Focus holds at most three tasks: one Now and up to two Next.
 * - Done tasks stay visible; nothing is deleted when it is finished.
 * - Routines create one task per scheduled day; they never pile up for days that were missed.
 */

import { MAX_COACH_NOTE_LENGTH, parseTaskActivity, redactPurgedActivity, type RetiredTask, type TaskActivity } from "./coach-task-history";

export type CoachEntryType = "note" | "task" | "event";
export type TaskKind = "guided" | "todo" | "reminder";
export type RoutineRepeat = "daily" | "weekdays" | "weekly";
/**
 * What the next-step card offers for a step: `calendar` opens today's calendar, `plan` picks Now
 * and Next, `note` asks for one written line. Steps without an action are plain "I did this".
 */
export type StepAction = "calendar" | "plan" | "note";

export interface TaskStep {
  id: string;
  title: string;
  /** A prompt or how-to the owner runs for this step. */
  prompt?: string;
  /** An HTTPS page that helps with this step, opened in Coach's browser. */
  link?: string;
  action?: StepAction;
  /** The line written for a `note` step. It goes into the report. */
  answer?: string;
  doneAt?: string;
}

/** The Now and Next chosen while planning. Applied to Focus when the planning task finishes. */
export interface TaskPlan {
  now: string | null;
  next: string[];
  savedAt: string;
}

export interface CoachTask {
  id: string;
  title: string;
  kind: TaskKind;
  /** Legacy tasks omit this field. All new entries share the same identity and content. */
  entryType?: CoachEntryType;
  /** The entry's Journal page, independent of its schedule. */
  journalDay?: string;
  openedAt?: string;
  assignee?: string;
  place?: string;
  checkable?: true;
  endTime?: string;
  attachments?: string[];
  /** Local calendar day (YYYY-MM-DD), or an empty string for an Inbox item. */
  date: string;
  /** Local time (HH:MM). Reminders notify at this time. */
  time?: string;
  project?: string;
  tags: string[];
  steps: TaskStep[];
  link?: string;
  notes: string;
  /** Plan: why this matters. */
  why?: string;
  /** Plan: what done looks like. */
  doneLooksLike?: string;
  routineId?: string;
  /**
   * The scheduled day a routine created this task for. It never changes, even when the task is
   * moved to another day, so a routine cannot create the same occurrence twice.
   */
  occurrence?: string;
  /** Day the owner chose "Not now" / "Leave for later". Focus does not pull it back that day. */
  setAsideOn?: string;
  /** When the reminder for this task was shown. Kept in the file so a restart does not repeat it. */
  remindedAt?: string;
  plan?: TaskPlan;
  /** Desktop-relative path of the saved plan note. */
  planPath?: string;
  /** Original Markdown capture, when imported from the desktop Inbox folder. */
  inboxPath?: string;
  createdAt: string;
  doneAt?: string;
  outcome?: string;
  /** Desktop-relative path of the saved done report. */
  reportPath?: string;
}

export interface CoachRoutine {
  id: string;
  title: string;
  kind: TaskKind;
  repeat: RoutineRepeat;
  /** 0 = Sunday … 6 = Saturday; used when repeat is weekly. */
  weekday?: number;
  time?: string;
  project?: string;
  tags: string[];
  steps: Omit<TaskStep, "doneAt">[];
  link?: string;
  why?: string;
  active: boolean;
  createdAt: string;
}

export interface CalendarEvent {
  id: string;
  date: string;
  start?: string;
  end?: string;
  title: string;
  location?: string;
  doneAt?: string;
}

export type CoachMode = "focus" | "timeline" | "routines" | "journal" | "spread";
export type SpreadGroupBy = "timeline" | "project" | "tag";
export type SpreadSort = "oldest" | "newest" | "name";
/** Spread opens on the continuous Timeline; Today is a shortcut to today's tasks. */
export type SpreadView = "timeline" | "today";
export type RoutinesView = "today" | "habits";
export type JournalView = "today" | "timeline";
/** Spread status filter values. `focus` matches Now and Next. */
export type SpreadStatusFilter = "" | "open" | "focus" | "due" | "todo" | "upcoming" | "done";

export interface SpreadFilters {
  status: SpreadStatusFilter;
  project: string;
  tag: string;
}

export interface SpreadPreferences {
  /** Kept from 0.21/0.22 files; the Timeline is now one continuous feed. */
  groupBy: SpreadGroupBy;
  sort: SpreadSort;
  view?: SpreadView;
  filters?: SpreadFilters;
}

export interface CoachTracker {
  version: 1;
  kind: "tracker";
  tasks: CoachTask[];
  retiredTasks?: RetiredTask[];
  taskActivity?: TaskActivity[];
  routines: CoachRoutine[];
  focus: { now: string | null; next: string[]; eventId?: string; pausedOn?: string };
  starterPlanRetired?: true;
  importedInboxIds?: string[];
  todayOrder?: { date: string; keys: string[] };
  sidebarOrder?: string[];
  /** Where the owner left off, so Coach reopens exactly there. */
  resume: {
    taskId: string | null;
    eventId?: string;
    mode: CoachMode;
    at?: string;
    spread?: SpreadPreferences;
    routines?: RoutinesView;
    journal?: JournalView;
  };
  calendar: { importedAt?: string; source?: string; events: CalendarEvent[] };
}

export const MAX_NEXT = 2;
const MODES: CoachMode[] = ["focus", "timeline", "routines", "journal", "spread"];
const SPREAD_STATUSES: SpreadStatusFilter[] = [
  "",
  "open",
  "focus",
  "due",
  "todo",
  "upcoming",
  "done",
];
const KINDS: TaskKind[] = ["guided", "todo", "reminder"];
const REPEATS: RoutineRepeat[] = ["daily", "weekdays", "weekly"];
const ACTIONS: StepAction[] = ["calendar", "plan", "note"];
const GROUPS: SpreadGroupBy[] = ["timeline", "project", "tag"];
const SORTS: SpreadSort[] = ["oldest", "newest", "name"];
export const PLAN_ROUTINE_ID = "routine-plan-day";
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

export function newId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${random}`;
}

export function emptyTracker(): CoachTracker {
  return {
    version: 1,
    kind: "tracker",
    tasks: [],
    routines: [],
    focus: { now: null, next: [] },
    resume: { taskId: null, mode: "focus" },
    calendar: { events: [] },
  };
}

/** Starter routines the owner asked for. They are ordinary routines and can be edited or removed. */
export function starterRoutines(createdAt: string): CoachRoutine[] {
  return [
    {
      id: PLAN_ROUTINE_ID,
      title: "Plan the day",
      kind: "guided",
      repeat: "weekdays",
      time: "08:00",
      tags: ["routine"],
      steps: [
        { id: "s1", title: "Look at today's calendar", action: "calendar" },
        { id: "s2", title: "Choose the one thing for Now and up to two for Next", action: "plan" },
        { id: "s3", title: "Write one line: what would make today good?", action: "note" },
      ],
      why: "Start with a short list instead of everything at once.",
      active: true,
      createdAt,
    },
    {
      id: "routine-email",
      title: "Go through email and export what matters",
      kind: "guided",
      repeat: "weekdays",
      time: "08:45",
      tags: ["routine", "email"],
      steps: [
        { id: "s1", title: "Open your email" },
        { id: "s2", title: "Export or save anything you need to keep into Files" },
        {
          id: "s3",
          title: "List replies you owe",
          prompt:
            "Here are today's emails. List every reply I owe, who it is to, and how urgent it is. Keep it short.",
        },
      ],
      active: true,
      createdAt,
    },
    {
      id: "routine-teams",
      title: "Open Microsoft Teams",
      kind: "reminder",
      repeat: "weekdays",
      time: "09:30",
      tags: ["routine"],
      steps: [],
      link: "https://teams.microsoft.com/",
      active: true,
      createdAt,
    },
  ];
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.trim() ? value.slice(0, max) : undefined;
}

function httpsLink(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function time(value: unknown): string | undefined {
  return typeof value === "string" && timePattern.test(value) ? value : undefined;
}

function tags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(value.filter((tag): tag is string => typeof tag === "string").map(normalizeTag)),
  ]
    .filter(Boolean)
    .slice(0, 12);
}

export function normalizeTag(tag: string): string {
  return tag.trim().replace(/^#/, "").replace(/\s+/g, "-").toLowerCase().slice(0, 40);
}

const STARTER_PLAN_ACTIONS: Record<string, StepAction> = {
  "Look at today's calendar": "calendar",
  "Choose the one thing for Now and up to two for Next": "plan",
  "Write one line: what would make today good?": "note",
};

function step(value: unknown): TaskStep | null {
  if (!record(value)) return null;
  const title = text(value.title, 300);
  if (!title) return null;
  return {
    id: text(value.id, 80) ?? newId("s"),
    title,
    prompt: text(value.prompt, 4000),
    link: httpsLink(value.link),
    action: ACTIONS.includes(value.action as StepAction) ? (value.action as StepAction) : undefined,
    answer: text(value.answer, 2000),
    doneAt: text(value.doneAt, 40),
  };
}

/** Files written before steps had actions: give the starter "Plan the day" steps theirs. */
function withStarterActions<T extends { title: string; action?: StepAction }>(
  steps: T[],
  routineId: string | undefined,
): T[] {
  if (routineId !== PLAN_ROUTINE_ID) return steps;
  return steps.map((item) =>
    item.action || !STARTER_PLAN_ACTIONS[item.title]
      ? item
      : { ...item, action: STARTER_PLAN_ACTIONS[item.title] },
  );
}

function day(value: unknown): string | undefined {
  return typeof value === "string" && dayPattern.test(value) ? value : undefined;
}

function plan(value: unknown): TaskPlan | undefined {
  if (!record(value)) return undefined;
  const now = text(value.now, 80) ?? null;
  const next = Array.isArray(value.next)
    ? value.next.filter((id): id is string => typeof id === "string").slice(0, MAX_NEXT)
    : [];
  return { now, next, savedAt: text(value.savedAt, 40) ?? new Date(0).toISOString() };
}

function task(value: unknown): CoachTask | null {
  if (!record(value)) return null;
  const title = text(value.title, 300);
  const id = text(value.id, 80);
  const date = value.date === "" ? "" : day(value.date);
  if (!title || !id || date === undefined) return null;
  const routineId = text(value.routineId, 80);
  const entryType =
    value.entryType === "note" || value.entryType === "event" || value.entryType === "task"
      ? value.entryType
      : !date && !routineId && typeof value.inboxPath === "string"
        ? "note"
        : undefined;
  if (entryType === "event" && !date) return null;
  // Older files did not record the occurrence; routine task IDs were `<routine>-<day>`.
  const legacyOccurrence =
    routineId && id.startsWith(`${routineId}-`)
      ? day(id.slice(routineId.length + 1, routineId.length + 11))
      : undefined;
  return {
    id,
    title,
    kind: KINDS.includes(value.kind as TaskKind) ? (value.kind as TaskKind) : "todo",
    date,
    entryType,
    journalDay: day(value.journalDay),
    openedAt: text(value.openedAt, 40),
    assignee: text(value.assignee, 120),
    place: text(value.place, 200),
    checkable: entryType === "event" && value.checkable === true ? true : undefined,
    endTime: entryType === "event" ? time(value.endTime) : undefined,
    attachments: Array.isArray(value.attachments)
      ? [...new Set(value.attachments.flatMap((path) => text(path, 500) ?? []))].slice(0, 100)
      : undefined,
    time: time(value.time),
    project: text(value.project, 80),
    tags: tags(value.tags),
    steps: withStarterActions(
      Array.isArray(value.steps)
        ? value.steps
            .map(step)
            .filter((item): item is TaskStep => item !== null)
            .slice(0, 30)
        : [],
      routineId,
    ),
    link: httpsLink(value.link),
    notes: typeof value.notes === "string" ? value.notes.slice(0, MAX_COACH_NOTE_LENGTH) : "",
    why: text(value.why, 2000),
    doneLooksLike: text(value.doneLooksLike, 2000),
    routineId,
    occurrence: routineId ? (day(value.occurrence) ?? legacyOccurrence ?? date) : undefined,
    setAsideOn: day(value.setAsideOn),
    remindedAt: text(value.remindedAt, 40),
    plan: plan(value.plan),
    planPath: text(value.planPath, 500),
    inboxPath: text(value.inboxPath, 500),
    createdAt: text(value.createdAt, 40) ?? new Date(0).toISOString(),
    doneAt: text(value.doneAt, 40),
    outcome: text(value.outcome, 2000),
    reportPath: text(value.reportPath, 500),
  };
}

function routine(value: unknown): CoachRoutine | null {
  if (!record(value)) return null;
  const title = text(value.title, 300);
  const id = text(value.id, 80);
  if (!title || !id) return null;
  const weekday =
    typeof value.weekday === "number" && value.weekday >= 0 && value.weekday <= 6
      ? Math.floor(value.weekday)
      : undefined;
  return {
    id,
    title,
    kind: KINDS.includes(value.kind as TaskKind) ? (value.kind as TaskKind) : "todo",
    repeat: REPEATS.includes(value.repeat as RoutineRepeat)
      ? (value.repeat as RoutineRepeat)
      : "daily",
    weekday,
    time: time(value.time),
    project: text(value.project, 80),
    tags: tags(value.tags),
    steps: withStarterActions(
      Array.isArray(value.steps)
        ? value.steps
            .map(step)
            .filter((item): item is TaskStep => item !== null)
            .map(({ doneAt: _doneAt, answer: _answer, ...rest }) => rest)
            .slice(0, 30)
        : [],
      id,
    ),
    link: httpsLink(value.link),
    why: text(value.why, 2000),
    active: value.active !== false,
    createdAt: text(value.createdAt, 40) ?? new Date(0).toISOString(),
  };
}

function event(value: unknown): CalendarEvent | null {
  if (!record(value)) return null;
  const title = text(value.title, 300);
  const date = typeof value.date === "string" && dayPattern.test(value.date) ? value.date : null;
  if (!title || !date) return null;
  return {
    id: text(value.id, 200) ?? newId("e"),
    date,
    start: time(value.start),
    end: time(value.end),
    title,
    location: text(value.location, 300),
    doneAt: text(value.doneAt, 40),
  };
}

/** Tolerant reader: anything unreadable is dropped rather than failing the whole tracker. */
export function parseTracker(content: string): CoachTracker {
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    return emptyTracker();
  }
  if (!record(value) || value.version !== 1 || value.kind !== "tracker") return emptyTracker();
  const retired = Array.isArray(value.retiredTasks)
    ? value.retiredTasks.flatMap((row): RetiredTask[] => {
        if (!record(row)) return [];
        const id = text(row.id, 80);
        const at = text(row.at, 40);
        const stage = row.stage;
        if (!id || !at || !Number.isFinite(Date.parse(at)) ||
            (stage !== "archived" && stage !== "deleted" && stage !== "purged")) return [];
        const item = stage === "purged" ? undefined : task(row.item) ?? undefined;
        if (stage !== "purged" && item?.id !== id) return [];
        return [{ id, at, stage, item, routineId: item?.routineId ?? text(row.routineId, 80),
          occurrence: item?.occurrence ?? day(row.occurrence) }];
      })
    : [];
  const retiredTasks = [...new Map(retired.map((row) => [row.id, row])).values()];
  const retiredIds = new Set(retiredTasks.map((row) => row.id));
  const tasks = uniqueIds(
    Array.isArray(value.tasks)
      ? value.tasks.map(task).filter((item): item is CoachTask => item !== null && !retiredIds.has(item.id))
      : [],
  );
  const ids = new Set(tasks.map((item) => item.id));
  const focus = record(value.focus) ? value.focus : {};
  const resume = record(value.resume) ? value.resume : {};
  const calendar = record(value.calendar) ? value.calendar : {};
  const events = Array.isArray(calendar.events)
    ? calendar.events.map(event).filter((item): item is CalendarEvent => item !== null).slice(0, 500)
    : [];
  const eventIds = new Set(events.map((item) => item.id));
  const order = record(value.todayOrder) ? value.todayOrder : {};
  const orderDate = day(order.date);
  const validKeys = new Set([
    ...tasks.map((item) => `task:${item.id}`),
    ...events.map((item) => `event:${item.id}`),
  ]);
  const sidebarOrder = Array.isArray(value.sidebarOrder)
    ? [
        ...new Set(
          value.sidebarOrder.filter(
            (key): key is string => typeof key === "string" && validKeys.has(key),
          ),
        ),
      ]
    : [];
  const now = typeof focus.now === "string" && ids.has(focus.now) ? focus.now : null;
  const next = Array.isArray(focus.next)
    ? [
        ...new Set(
          focus.next.filter(
            (id): id is string => typeof id === "string" && ids.has(id) && id !== now,
          ),
        ),
      ].slice(0, MAX_NEXT)
    : [];
  return redactPurgedActivity({
    version: 1,
    kind: "tracker",
    tasks,
    retiredTasks: retiredTasks.length ? retiredTasks : undefined,
    taskActivity: parseTaskActivity(value.taskActivity),
    routines: Array.isArray(value.routines)
      ? value.routines.map(routine).filter((item): item is CoachRoutine => item !== null)
      : [],
    focus: {
      now,
      next,
      eventId: !now && typeof focus.eventId === "string" && eventIds.has(focus.eventId) ? focus.eventId : undefined,
      pausedOn: day(focus.pausedOn),
    },
    starterPlanRetired: value.starterPlanRetired === true ? true : undefined,
    importedInboxIds: importIds(value.importedInboxIds),
    sidebarOrder: sidebarOrder.length ? sidebarOrder : undefined,
    todayOrder:
      orderDate && Array.isArray(order.keys)
        ? {
            date: orderDate,
            keys: [
              ...new Set(
                order.keys.filter(
                  (key): key is string => typeof key === "string" && validKeys.has(key),
                ),
              ),
            ],
          }
        : undefined,
    resume: {
      eventId: typeof resume.eventId === "string" && eventIds.has(resume.eventId) ? resume.eventId : undefined,
      taskId: typeof resume.taskId === "string" && ids.has(resume.taskId) ? resume.taskId : null,
      mode: MODES.includes(resume.mode as CoachMode) ? (resume.mode as CoachMode) : "focus",
      at: text(resume.at, 40),
      spread: spreadPreferences(resume.spread),
      routines:
        resume.routines === "habits" ? "habits" : resume.routines === "today" ? "today" : undefined,
      journal:
        resume.journal === "timeline"
          ? "timeline"
          : resume.journal === "today"
            ? "today"
            : undefined,
    },
    calendar: {
      importedAt: text(calendar.importedAt, 40),
      source: text(calendar.source, 200),
      events,
    },
  });
}

function spreadPreferences(value: unknown): SpreadPreferences | undefined {
  if (!record(value)) return undefined;
  return {
    groupBy: GROUPS.includes(value.groupBy as SpreadGroupBy)
      ? (value.groupBy as SpreadGroupBy)
      : "timeline",
    sort: SORTS.includes(value.sort as SpreadSort) ? (value.sort as SpreadSort) : "oldest",
    view: value.view === "today" ? "today" : value.view === "timeline" ? "timeline" : undefined,
    filters: spreadFilters(value.filters),
  };
}

function spreadFilters(value: unknown): SpreadFilters | undefined {
  if (!record(value)) return undefined;
  return {
    status: SPREAD_STATUSES.includes(value.status as SpreadStatusFilter)
      ? (value.status as SpreadStatusFilter)
      : "",
    project: text(value.project, 80) ?? "",
    tag: typeof value.tag === "string" ? normalizeTag(value.tag) : "",
  };
}

/**
 * Two records must never share an ID: every edit is matched by ID. Files written by 0.21 could
 * hold a moved routine task and its regenerated twin with the same ID; the later one is renamed.
 */
function uniqueIds(tasks: CoachTask[]): CoachTask[] {
  const seen = new Set<string>();
  return tasks.map((item) => {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      return item;
    }
    let suffix = 2;
    while (seen.has(`${item.id}-${suffix}`)) suffix += 1;
    const id = `${item.id}-${suffix}`.slice(0, 80);
    seen.add(id);
    return { ...item, id };
  });
}

export function serializeTracker(tracker: CoachTracker): string {
  return `${JSON.stringify(tracker, null, 2)}\n`;
}

function weekdayOf(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1, 12).getDay();
}

export function routineRunsOn(routine: CoachRoutine, day: string): boolean {
  if (!routine.active) return false;
  const weekday = weekdayOf(day);
  if (routine.repeat === "daily") return true;
  if (routine.repeat === "weekdays") return weekday >= 1 && weekday <= 5;
  return weekday === (routine.weekday ?? 1);
}

/** Create today's task for each routine that runs today, once. Missed days are not back-filled. */
export function spawnRoutines(tracker: CoachTracker, today: string, now: string): CoachTracker {
  const retired = tracker.retiredTasks ?? [];
  const existing = new Set([
    ...tracker.tasks.filter((item) => item.routineId)
      .map((item) => `${item.routineId}:${item.occurrence ?? item.date}`),
    ...retired.filter((item) => item.routineId).map((item) => `${item.routineId}:${item.occurrence}`),
  ]);
  const ids = new Set([...tracker.tasks, ...retired].map((item) => item.id));
  const freeId = (base: string) => {
    let id = base;
    for (let suffix = 2; ids.has(id); suffix += 1) id = `${base}-${suffix}`;
    ids.add(id);
    return id;
  };
  const created: CoachTask[] = tracker.routines
    .filter((item) => routineRunsOn(item, today) && !existing.has(`${item.id}:${today}`))
    .map((item) => ({
      id: freeId(`${item.id}-${today}`),
      occurrence: today,
      title: item.title,
      kind: item.kind,
      date: today,
      time: item.time,
      project: item.project,
      tags: item.tags,
      steps: item.steps.map((stepItem) => ({ ...stepItem })),
      link: item.link,
      notes: "",
      why: item.why,
      routineId: item.id,
      createdAt: now,
    }));
  return created.length ? { ...tracker, tasks: [...tracker.tasks, ...created] } : tracker;
}

/** Preview IDs are deterministic. Only the chosen occurrence is written when it is edited. */
export function routinePreviews(
  tracker: CoachTracker,
  dates: readonly string[],
  today: string,
): CoachTask[] {
  return dates
    .filter((date) => date > today)
    .flatMap((date) => spawnRoutines(tracker, date, "").tasks.slice(tracker.tasks.length));
}

export function saveRoutineOccurrence(
  tracker: CoachTracker,
  preview: CoachTask,
  today: string,
  at: string,
): CoachTracker {
  if (!preview.routineId || !preview.occurrence) return tracker;
  const current = routinePreviews(tracker, [preview.occurrence], today).find(
    (item) => item.routineId === preview.routineId && item.id === preview.id,
  );
  return current
    ? { ...tracker, tasks: [...tracker.tasks, { ...current, createdAt: at }] }
    : tracker;
}

export function isActionable(item: CoachTask): boolean {
  return item.entryType !== "note" && (item.entryType !== "event" || item.checkable === true);
}

export function entryTypeOf(item: CoachTask): CoachEntryType {
  return item.entryType ?? "task";
}

export function isOpen(item: CoachTask): boolean {
  return isActionable(item) && !item.doneAt;
}

function byTime(left: CoachTask, right: CoachTask): number {
  return (
    left.date.localeCompare(right.date) ||
    (left.time ?? "99:99").localeCompare(right.time ?? "99:99") ||
    left.createdAt.localeCompare(right.createdAt)
  );
}

/** Open tasks that belong on today's list: today's, plus anything earlier still open. */
export function hideRetiredPlan(tracker: CoachTracker, task: CoachTask): boolean {
  if (!tracker.starterPlanRetired || task.routineId !== PLAN_ROUTINE_ID ||
    tracker.routines.some((routine) => routine.id === PLAN_ROUTINE_ID && routine.active)) return false;
  const baseline = starterRoutines(task.createdAt)[0];
  return Boolean(baseline && task.title === baseline.title && task.kind === baseline.kind &&
    task.time === baseline.time && task.why === baseline.why && !task.project && !task.link &&
    !task.doneAt && !task.notes && !task.plan && !task.planPath && !task.reportPath && !task.doneLooksLike &&
    task.date === task.occurrence && task.tags.join() === baseline.tags.join() &&
    task.steps.length === baseline.steps.length && task.steps.every((step, index) => {
      const original = baseline.steps[index];
      return original && step.title === original.title && step.action === original.action &&
        !step.doneAt && !step.answer && !step.prompt && !step.link;
    }));
}

/** Retire the built-in planning prompt while keeping user-edited routines and task history. */
export function retireStarterPlan(tracker: CoachTracker): CoachTracker {
  if (tracker.starterPlanRetired) return tracker;
  const value: CoachTracker = {
    ...tracker,
    starterPlanRetired: true,
    routines: tracker.routines.map((routine) => {
      if (routine.id !== PLAN_ROUTINE_ID) return routine;
      const original = starterRoutines(routine.createdAt)[0];
      if (!original || routine.title !== original.title || routine.time !== original.time ||
        routine.kind !== original.kind || routine.repeat !== original.repeat || routine.weekday !== original.weekday ||
        routine.why !== original.why || routine.project || routine.link || routine.tags.join() !== original.tags.join() ||
        routine.steps.length !== original.steps.length ||
        routine.steps.some((step, index) => {
          const expected = original.steps[index];
          return step.title !== expected?.title || step.action !== expected?.action || step.link || step.prompt;
        })) return routine;
      return { ...routine, active: false };
    }),
  };
  const selected = value.tasks.find((item) => item.id === value.resume.taskId);
  return selected && hideRetiredPlan(value, selected)
    ? { ...value, resume: { ...value.resume, taskId: null } }
    : value;
}

function importIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids = [
    ...new Set(value.filter((id): id is string => typeof id === "string" && id.length <= 80)),
  ];
  return ids.length ? ids : undefined;
}

export function inboxItems(tracker: CoachTracker): CoachTask[] {
  return tracker.tasks
    .filter((item) => item.date === "" && !(item.journalDay && item.entryType === "note"))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

export function createInboxItem(title: string, notes: string, createdAt: string): CoachTask {
  return {
    id: newId("item"),
    title,
    kind: "todo",
    date: "",
    notes,
    createdAt,
    tags: [],
    steps: [],
  };
}

export function importInboxItems(
  tracker: CoachTracker,
  captures: readonly CoachTask[],
): CoachTracker {
  const imported = new Set(tracker.importedInboxIds);
  const existing = new Set(tracker.tasks.map((item) => item.id));
  const added = captures.filter(({ id }) => {
    if (imported.has(id)) return false;
    imported.add(id);
    return !existing.has(id);
  });
  return imported.size === (tracker.importedInboxIds?.length ?? 0)
    ? tracker
    : { ...tracker, tasks: [...tracker.tasks, ...added], importedInboxIds: [...imported] };
}

export function openForToday(tracker: CoachTracker, today: string): CoachTask[] {
  return tracker.tasks
    .filter(
      (item) =>
        isOpen(item) &&
        item.date !== "" &&
        item.date <= today &&
        (item.entryType !== "event" || item.date === today) &&
        !hideRetiredPlan(tracker, item),
    )
    .sort(byTime);
}

/** Keep Focus valid: one Now (auto-filled) and at most two Next, all open and due today or earlier. */
export function normalizeFocus(tracker: CoachTracker, today: string): CoachTracker {
  const open = openForToday(tracker, today);
  const openIds = new Set(open.map((item) => item.id));
  let now = tracker.focus.now && openIds.has(tracker.focus.now) ? tracker.focus.now : null;
  let next = tracker.focus.next.filter((id) => openIds.has(id) && id !== now);
  const eventId = !now && tracker.calendar.events.some((item) => item.id === tracker.focus.eventId && item.date === today && !item.doneAt)
    ? tracker.focus.eventId : undefined;
  if (!now && !eventId && tracker.focus.pausedOn !== today) {
    now = next[0] ?? open.find((item) => item.setAsideOn !== today)?.id ?? null;
    next = next.filter((id) => id !== now);
  }
  next = next.slice(0, MAX_NEXT);
  if (now === tracker.focus.now && eventId === tracker.focus.eventId && next.join() === tracker.focus.next.join()) return tracker;
  return { ...tracker, focus: { ...tracker.focus, now, next, eventId } };
}

export interface TodayGroups {
  now: CoachTask | null;
  next: CoachTask[];
  later: CoachTask[];
  done: CoachTask[];
}

export function todayGroups(tracker: CoachTracker, today: string): TodayGroups {
  const find = (id: string | null) => tracker.tasks.find((item) => item.id === id) ?? null;
  const now = find(tracker.focus.now);
  const next = tracker.focus.next
    .map((id) => find(id))
    .filter((item): item is CoachTask => item !== null);
  const focused = new Set([now?.id, ...next.map((item) => item.id)]);
  return {
    now,
    next,
    later: openForToday(tracker, today).filter((item) => !focused.has(item.id)),
    done: tracker.tasks
      .filter((item) => item.doneAt && (item.date === today || localDayOf(item.doneAt) === today))
      .sort((left, right) => (left.doneAt ?? "").localeCompare(right.doneAt ?? "")),
  };
}

function updateTask(
  tracker: CoachTracker,
  id: string,
  change: (item: CoachTask) => CoachTask,
): CoachTracker {
  let changed = false;
  const tasks = tracker.tasks.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    return change(item);
  });
  return changed ? { ...tracker, tasks } : tracker;
}

/** Make a task the one Now. The previous Now moves to the front of Next. */
export function setNow(tracker: CoachTracker, id: string, today: string): CoachTracker {
  const target = tracker.tasks.find((item) => item.id === id);
  if (!target || !isOpen(target)) return tracker;
  const previous = tracker.focus.now && tracker.focus.now !== id ? [tracker.focus.now] : [];
  const next = [...previous, ...tracker.focus.next.filter((item) => item !== id)].slice(
    0,
    MAX_NEXT,
  );
  const moved = updateTask(tracker, id, (item) => ({
    ...item,
    date: !item.date || item.date > today ? today : item.date,
    setAsideOn: undefined,
  }));
  return { ...moved, focus: { now: id, next }, resume: { ...moved.resume, taskId: id, eventId: undefined } };
}

/** Queue a task in Next. Returns the tracker unchanged when Next is full. */
export function queueNext(tracker: CoachTracker, id: string, today: string): CoachTracker {
  const target = tracker.tasks.find((item) => item.id === id);
  if (!target || !isOpen(target) || tracker.focus.now === id || tracker.focus.next.includes(id))
    return tracker;
  if (tracker.focus.next.length >= MAX_NEXT) return tracker;
  const moved = updateTask(tracker, id, (item) => ({
    ...item,
    date: !item.date || item.date > today ? today : item.date,
    setAsideOn: undefined,
  }));
  return { ...moved, focus: { ...moved.focus, next: [...moved.focus.next, id] } };
}

/** "Not now": take the task out of Focus. It stays on today's list under Later. */
export function notNow(tracker: CoachTracker, id: string, today: string): CoachTracker {
  // Marked for the day, so Focus normalisation does not pull a lone task straight back in.
  const marked = updateTask(tracker, id, (item) => ({ ...item, setAsideOn: today }));
  const focus = {
    ...marked.focus,
    now: marked.focus.now === id ? null : marked.focus.now,
    next: marked.focus.next.filter((item) => item !== id),
  };
  if (focus.now === null && !focus.eventId) {
    const candidate =
      focus.next[0] ??
      openForToday(marked, today).find(
        (item) => item.id !== id && item.setAsideOn !== today && !focus.next.includes(item.id),
      )?.id ??
      null;
    focus.now = candidate;
    focus.next = focus.next.filter((item) => item !== candidate);
  }
  return { ...marked, focus, resume: { ...marked.resume, taskId: focus.now } };
}

export function moveTaskToDay(tracker: CoachTracker, id: string, day: string): CoachTracker {
  if (!dayPattern.test(day)) return tracker;
  const moved = updateTask(tracker, id, (item) => ({
    ...item,
    date: day,
    setAsideOn: undefined,
    remindedAt: item.date === day ? item.remindedAt : undefined,
  }));
  return {
    ...moved,
    focus: {
      ...moved.focus,
      now: moved.focus.now === id ? null : moved.focus.now,
      next: moved.focus.next.filter((item) => item !== id),
    },
  };
}

export function nextStepIndex(item: CoachTask): number {
  return item.steps.findIndex((stepItem) => !stepItem.doneAt);
}

export function toggleStep(
  tracker: CoachTracker,
  taskId: string,
  stepId: string,
  at: string,
): CoachTracker {
  return updateTask(tracker, taskId, (item) => ({
    ...item,
    steps: item.steps.map((stepItem) =>
      stepItem.id === stepId ? { ...stepItem, doneAt: stepItem.doneAt ? undefined : at } : stepItem,
    ),
  }));
}

export function finishTask(
  tracker: CoachTracker,
  id: string,
  input: { at: string; outcome?: string; reportPath?: string },
  today: string,
): CoachTracker {
  if (!tracker.tasks.some((item) => item.id === id && isActionable(item))) return tracker;
  const finished = updateTask(tracker, id, (item) => ({
    ...item,
    doneAt: input.at,
    outcome: input.outcome?.trim() || item.outcome,
    reportPath: input.reportPath ?? item.reportPath,
    steps: item.steps.map((stepItem) => ({ ...stepItem, doneAt: stepItem.doneAt ?? input.at })),
  }));
  const done = finished.tasks.find((item) => item.id === id);
  const openIds = new Set(openForToday(finished, today).map((item) => item.id));
  const planned = done?.plan;
  const cleared = planned
    ? {
        // Finishing the planning task puts the chosen plan into Focus.
        ...finished,
        focus: {
          now: planned.now && openIds.has(planned.now) ? planned.now : null,
          next: planned.next.filter((item) => item !== planned.now && openIds.has(item)),
        },
      }
    : {
        ...finished,
        focus: {
          ...finished.focus,
          now: finished.focus.now === id ? null : finished.focus.now,
          next: finished.focus.next.filter((item) => item !== id),
        },
      };
  const normalized = normalizeFocus(cleared, today);
  // Keep showing the finished task (and its report) until the owner moves on.
  return { ...normalized, resume: { ...normalized.resume, taskId: id } };
}

export function reopenTask(tracker: CoachTracker, id: string): CoachTracker {
  return updateTask(tracker, id, (item) => ({ ...item, doneAt: undefined }));
}

export function updateTaskFields(
  tracker: CoachTracker,
  id: string,
  fields: Partial<Omit<CoachTask, "id" | "createdAt" | "occurrence" | "routineId">>,
): CoachTracker {
  return updateTask(tracker, id, (item) => {
    const changed = { ...item, ...fields };
    // A new day or time re-arms the reminder.
    if (changed.date !== item.date || changed.time !== item.time) changed.remindedAt = undefined;
    return changed;
  });
}

export function setJournalToDo(
  tracker: CoachTracker,
  id: string,
  journalDay: string,
  enabled: boolean,
): CoachTracker {
  const item = tracker.tasks.find((task) => task.id === id);
  if (!item || item.entryType === "event" || item.routineId) return tracker;
  return updateTaskFields(tracker, id, {
    entryType: enabled ? "task" : "note",
    journalDay: item.journalDay ?? journalDay,
  });
}

export function recordTaskOpened(tracker: CoachTracker, id: string, at: string): CoachTracker {
  return tracker.tasks.some((item) => item.id === id && !item.openedAt)
    ? updateTaskFields(tracker, id, { openedAt: at })
    : tracker;
}

export function removeTask(tracker: CoachTracker, id: string): CoachTracker {
  return {
    ...tracker,
    tasks: tracker.tasks.filter((item) => item.id !== id),
    focus: {
      ...tracker.focus,
      now: tracker.focus.now === id ? null : tracker.focus.now,
      next: tracker.focus.next.filter((item) => item !== id),
    },
    resume: tracker.resume.taskId === id ? { ...tracker.resume, taskId: null } : tracker.resume,
  };
}

export function archiveTask(tracker: CoachTracker, id: string, at: string): CoachTracker {
  const item = tracker.tasks.find((candidate) => candidate.id === id);
  if (!item) return tracker;
  return {
    ...removeTask(tracker, id),
    retiredTasks: [...(tracker.retiredTasks ?? []), {
      id, stage: "archived", at, item, routineId: item.routineId, occurrence: item.occurrence ?? item.date,
    }],
  };
}

export function changeRetiredTask(
  tracker: CoachTracker,
  id: string,
  action: "restore" | "delete" | "undo-delete" | "purge",
  at: string,
): CoachTracker {
  const retired = tracker.retiredTasks ?? [];
  const row = retired.find((item) => item.id === id);
  if (!row?.item) return tracker;
  if (action === "restore" && row.stage === "archived") {
    return {
      ...tracker,
      tasks: [...tracker.tasks, row.item],
      retiredTasks: retired.filter((item) => item.id !== id),
    };
  }
  const stage = row.stage === "archived" && action === "delete" ? "deleted" :
    row.stage === "deleted" && action === "undo-delete" ? "archived" :
    row.stage === "deleted" && action === "purge" ? "purged" : undefined;
  if (!stage) return tracker;
  return {
    ...tracker,
    retiredTasks: retired.map((item) => item.id === id
      ? { ...item, stage, at, item: stage === "purged" ? undefined : item.item }
      : item),
  };
}

/**
 * Steps are written one per line. Text after " | " on a line is that step's prompt,
 * so "List replies | Summarise these emails…" becomes a step with a prompt.
 */
export function parseStepLines(value: string, existing: TaskStep[] = []): TaskStep[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 30)
    .map((line) => {
      const [rawTitle = "", ...promptParts] = line.split(" | ");
      const title = rawTitle.trim().slice(0, 300);
      const prompt = promptParts.join(" | ").trim() || undefined;
      // Keep progress on steps whose wording did not change.
      const previous = existing.find((item) => item.title === title);
      return {
        id: previous?.id ?? newId("s"),
        title,
        prompt: prompt?.slice(0, 4000),
        link: previous?.link,
        action: previous?.action,
        answer: previous?.answer,
        doneAt: previous?.doneAt,
      };
    });
}

export function stepLines(steps: readonly Pick<TaskStep, "title" | "prompt">[]): string {
  return steps
    .map((item) => (item.prompt ? `${item.title} | ${item.prompt}` : item.title))
    .join("\n");
}

export function parseTagText(value: string): string[] {
  return tags(value.split(/[,\s]+/));
}

export interface SpreadGroup {
  key: string;
  label: string;
  tasks: CoachTask[];
}

export function spread(
  tracker: CoachTracker,
  groupBy: SpreadGroupBy,
  sort: SpreadSort,
): SpreadGroup[] {
  const ordered = [...tracker.tasks].sort((left, right) =>
    sort === "name"
      ? left.title.localeCompare(right.title)
      : sort === "newest"
        ? byTime(right, left)
        : byTime(left, right),
  );
  const groups = new Map<string, SpreadGroup>();
  const add = (key: string, label: string, item: CoachTask) => {
    const group = groups.get(key) ?? { key, label, tasks: [] };
    group.tasks.push(item);
    groups.set(key, group);
  };
  for (const item of ordered) {
    if (groupBy === "timeline") add(item.date, item.date || "Inbox", item);
    else if (groupBy === "project") add(item.project ?? "", item.project ?? "No project", item);
    else if (item.tags.length === 0) add("", "No tag", item);
    else for (const tag of item.tags) add(tag, `#${tag}`, item);
  }
  const result = [...groups.values()];
  if (groupBy === "timeline")
    result.sort((left, right) =>
      sort === "newest" ? right.key.localeCompare(left.key) : left.key.localeCompare(right.key),
    );
  else
    result.sort(
      (left, right) =>
        Number(left.key === "") - Number(right.key === "") || left.label.localeCompare(right.label),
    );
  return result;
}

export type TaskStatus = "done" | "now" | "next" | "due" | "todo" | "upcoming";

export function taskStatus(
  tracker: CoachTracker,
  item: CoachTask,
  today: string,
  nowTime: string,
): TaskStatus {
  if (item.doneAt) return "done";
  if (tracker.focus.now === item.id) return "now";
  if (tracker.focus.next.includes(item.id)) return "next";
  if (item.date > today) return "upcoming";
  if (item.date && (item.date < today || (item.time && item.time <= nowTime))) return "due";
  return "todo";
}

/** Reminders whose time has come today and that were not shown yet (in this run or before). */
export function dueReminders(
  tracker: CoachTracker,
  today: string,
  nowTime: string,
  announced: ReadonlySet<string> = new Set(),
): CoachTask[] {
  return tracker.tasks.filter(
    (item) =>
      item.kind === "reminder" &&
      !item.doneAt &&
      !item.remindedAt &&
      item.date === today &&
      item.time !== undefined &&
      item.time <= nowTime &&
      !announced.has(item.id),
  );
}

/** Record that reminders were shown, so the file remembers it across restarts. */
export function markReminded(tracker: CoachTracker, ids: readonly string[], at: string) {
  const wanted = new Set(ids);
  if (!wanted.size) return tracker;
  return {
    ...tracker,
    tasks: tracker.tasks.map((item) => (wanted.has(item.id) ? { ...item, remindedAt: at } : item)),
  };
}

function bullet(value: string | undefined) {
  return value?.trim() ? value.trim() : "—";
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** The local calendar day of an ISO timestamp (never the UTC date). */
export function localDayOf(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Local HH:MM of an ISO timestamp. */
export function localTimeOf(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(11, 16);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Local date, time and UTC offset, e.g. `2026-12-12 00:02 (UTC+08:00)`. */
export function localStamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const zone = `UTC${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return `${localDayOf(iso)} ${localTimeOf(iso)} (${zone})`;
}

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const MONTH_NAMES = [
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

/** "Friday, 11 Dec" for a YYYY-MM-DD day. */
export function shortDayLabel(key: string): string {
  const [year, month, date] = key.split("-").map(Number);
  const value = new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1, 12);
  return `${WEEKDAY_NAMES[value.getDay()]}, ${value.getDate()} ${MONTH_NAMES[value.getMonth()]}`;
}

/** "Continued from Friday, 11 Dec" when an open task comes from an earlier day. */
export function carryoverLabel(item: CoachTask, today: string): string | null {
  if (item.doneAt || !item.date || item.date >= today) return null;
  return `Continued from ${shortDayLabel(item.date)}`;
}

/** The action a step offers. */
export function stepAction(item: TaskStep): StepAction | undefined {
  return item.action;
}

export interface PlanTitles {
  now?: string;
  next: string[];
}

export function planTitles(tracker: CoachTracker, item: CoachTask): PlanTitles | undefined {
  if (!item.plan) return undefined;
  const title = (id: string | null) =>
    tracker.tasks.find((candidate) => candidate.id === id)?.title;
  return {
    now: title(item.plan.now),
    next: item.plan.next.map(title).filter((value): value is string => Boolean(value)),
  };
}

function planLines(titles: PlanTitles | undefined): string[] {
  if (!titles) return [];
  return [
    `- Now: ${bullet(titles.now)}`,
    ...(titles.next.length ? titles.next.map((title) => `- Next: ${title}`) : ["- Next: —"]),
  ];
}

function stepLinesForReport(item: CoachTask): string[] {
  return item.steps.map((stepItem) => {
    const done = stepItem.doneAt ? ` (${localTimeOf(stepItem.doneAt)})` : "";
    const answer = stepItem.answer?.trim() ? ` — ${stepItem.answer.trim()}` : "";
    return `- [${stepItem.doneAt ? "x" : " "}] ${stepItem.title}${done}${answer}`;
  });
}

function tidy(lines: string[]): string {
  return `${lines
    .filter((line, index, all) => line !== "" || all[index - 1] !== "")
    .join("\n")
    .trim()}\n`;
}

/** The done report Coach drafts. The owner only adds or edits the one-line outcome. */
export function draftReport(
  item: CoachTask,
  input: { at: string; outcome: string; plan?: PlanTitles },
): string {
  const lines = [
    `# ${item.title}`,
    "",
    `- Day: ${item.date}${item.time ? ` ${item.time}` : ""}`,
    `- Finished: ${localStamp(input.at)}`,
    item.project ? `- Project: ${item.project}` : "",
    item.tags.length ? `- Tags: ${item.tags.map((tag) => `#${tag}`).join(" ")}` : "",
    "",
    "## Outcome",
    "",
    bullet(input.outcome),
    "",
    "## Plan",
    "",
    `- Why: ${bullet(item.why)}`,
    `- Done looks like: ${bullet(item.doneLooksLike)}`,
    ...planLines(input.plan),
  ];
  if (item.steps.length) lines.push("", "## Steps", "", ...stepLinesForReport(item));
  if (item.notes.trim()) lines.push("", "## Notes", "", item.notes.trim());
  return tidy(lines);
}

/** A plan note saved before the work is done, so planning leaves its own record. */
export function draftPlanNote(item: CoachTask, input: { at: string; plan?: PlanTitles }): string {
  const lines = [
    `# Plan · ${item.title}`,
    "",
    `- Day: ${item.date}${item.time ? ` ${item.time}` : ""}`,
    `- Saved: ${localStamp(input.at)}`,
    "",
    "## Plan",
    "",
    `- Why: ${bullet(item.why)}`,
    `- Done looks like: ${bullet(item.doneLooksLike)}`,
    ...planLines(input.plan),
  ];
  if (item.steps.length) lines.push("", "## Steps", "", ...stepLinesForReport(item));
  if (item.notes.trim()) lines.push("", "## Notes", "", item.notes.trim());
  return tidy(lines);
}

/** Store the Now and Next chosen while planning and tick the planning step. */
export function savePlan(
  tracker: CoachTracker,
  taskId: string,
  choice: { now: string | null; next: string[] },
  at: string,
  stepId?: string,
): CoachTracker {
  const next = [...new Set(choice.next.filter((id) => id !== choice.now && id !== taskId))].slice(
    0,
    MAX_NEXT,
  );
  const now = choice.now === taskId ? null : choice.now;
  return updateTask(tracker, taskId, (item) => ({
    ...item,
    plan: { now, next, savedAt: at },
    steps: item.steps.map((stepItem) =>
      stepItem.id === stepId ? { ...stepItem, doneAt: stepItem.doneAt ?? at } : stepItem,
    ),
  }));
}

/** Save the line written for a `note` step and tick it. */
export function answerStep(
  tracker: CoachTracker,
  taskId: string,
  stepId: string,
  answer: string,
  at: string,
): CoachTracker {
  return updateTask(tracker, taskId, (item) => ({
    ...item,
    steps: item.steps.map((stepItem) =>
      stepItem.id === stepId
        ? { ...stepItem, answer: answer.trim() || undefined, doneAt: stepItem.doneAt ?? at }
        : stepItem,
    ),
  }));
}

/**
 * Keep report and plan links valid after a file or folder moves (Journal "Move", Files rename).
 * `from` and `to` are desktop-relative paths.
 */
export function relinkPaths(tracker: CoachTracker, from: string, to: string): CoachTracker {
  if (!from || from === to) return tracker;
  const relink = (value: string | undefined) => {
    if (!value) return value;
    if (value === from) return to;
    if (value.startsWith(`${from}/`)) return `${to}${value.slice(from.length)}`;
    return value;
  };
  let changed = false;
  const relinkItem = (item: CoachTask) => {
    const reportPath = relink(item.reportPath);
    const planPath = relink(item.planPath);
    const inboxPath = relink(item.inboxPath);
    const attachments = item.attachments?.map((path) => relink(path) ?? path);
    if (
      reportPath === item.reportPath &&
      planPath === item.planPath &&
      inboxPath === item.inboxPath &&
      attachments?.every((path, index) => path === item.attachments?.[index]) !== false
    )
      return item;
    changed = true;
    return { ...item, reportPath, planPath, inboxPath, attachments };
  };
  const tasks = tracker.tasks.map(relinkItem);
  const retiredTasks = tracker.retiredTasks?.map((row) => {
    if (!row.item) return row;
    const item = relinkItem(row.item);
    return item === row.item ? row : { ...row, item };
  });
  return changed ? { ...tracker, tasks, retiredTasks } : tracker;
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function mergeById<T extends { id: string }>(
  base: readonly T[],
  mine: readonly T[],
  theirs: readonly T[],
  conflicts: string[],
  label: (item: T) => string,
): T[] {
  const baseMap = new Map(base.map((item) => [item.id, item]));
  const mineMap = new Map(mine.map((item) => [item.id, item]));
  const theirMap = new Map(theirs.map((item) => [item.id, item]));
  const order = [...theirs.map((item) => item.id)];
  for (const item of mine) if (!theirMap.has(item.id)) order.push(item.id);
  const result: T[] = [];
  for (const id of order) {
    const original = baseMap.get(id);
    const mineItem = mineMap.get(id);
    const theirItem = theirMap.get(id);
    let chosen: T | undefined;
    if (sameValue(mineItem, original)) chosen = theirItem;
    else if (sameValue(theirItem, original) || sameValue(theirItem, mineItem)) chosen = mineItem;
    else {
      // Both sides changed the same record: keep the edit made in this window.
      chosen = mineItem ?? theirItem;
      const named = mineItem ?? theirItem;
      if (named) conflicts.push(label(named));
    }
    if (chosen) result.push(chosen);
  }
  return result;
}

export interface TrackerMerge {
  tracker: CoachTracker;
  /** Titles changed both here and outside Coach. This window's version was kept for those. */
  conflicts: string[];
}

/**
 * Three-way merge used when the tracker file changed outside Coach while this window held
 * unsaved edits. Records are matched by ID: one-sided changes are both kept; a record changed
 * on both sides keeps this window's edit and is reported so the outside copy can be preserved.
 */
export function mergeTrackers(
  base: CoachTracker,
  mine: CoachTracker,
  theirs: CoachTracker,
): TrackerMerge {
  const conflicts: string[] = [];
  const records = (tracker: CoachTracker) => [
    ...tracker.tasks.map((item) => ({ id: item.id, active: item, retired: undefined })),
    ...(tracker.retiredTasks ?? []).map((item) => ({ id: item.id, active: undefined, retired: item })),
  ];
  const items = mergeById(records(base), records(mine), records(theirs), conflicts,
    (row) => row.active?.title ?? row.retired?.item?.title ?? "Archived item");
  const purge = new Map([...(mine.retiredTasks ?? []), ...(theirs.retiredTasks ?? [])]
    .filter((row) => row.stage === "purged").map((row) => [row.id, row]));
  const tasks = items.flatMap((row) => row.active && !purge.has(row.id) ? [row.active] : []);
  const retiredTasks = [
    ...items.flatMap((row) => row.retired && !purge.has(row.id) ? [row.retired] : []),
    ...purge.values(),
  ];
  const taskActivity = mergeById(base.taskActivity ?? [], mine.taskActivity ?? [], theirs.taskActivity ?? [],
    conflicts, () => "Task activity").sort((a, b) => a.at.localeCompare(b.at));
  const routines = mergeById(
    base.routines,
    mine.routines,
    theirs.routines,
    conflicts,
    (item) => `Routine: ${item.title}`,
  );
  const pick = <T>(original: T, mineValue: T, theirValue: T): T =>
    sameValue(mineValue, original) ? theirValue : mineValue;
  const merged: CoachTracker = {
    version: 1,
    kind: "tracker",
    tasks,
    retiredTasks: retiredTasks.length ? retiredTasks : undefined,
    taskActivity: taskActivity.length ? taskActivity : undefined,
    routines,
    focus: pick(base.focus, mine.focus, theirs.focus),
    resume: pick(base.resume, mine.resume, theirs.resume),
    starterPlanRetired: mine.starterPlanRetired || theirs.starterPlanRetired,
    importedInboxIds: importIds([
      ...(mine.importedInboxIds ?? []),
      ...(theirs.importedInboxIds ?? []),
    ]),
    todayOrder: pick(base.todayOrder, mine.todayOrder, theirs.todayOrder),
    sidebarOrder: pick(base.sidebarOrder, mine.sidebarOrder, theirs.sidebarOrder),
    calendar: {
      ...pick(base.calendar, mine.calendar, theirs.calendar),
      events: mergeById(base.calendar.events, mine.calendar.events, theirs.calendar.events, conflicts, (item) => item.title),
    },
  };
  // Re-read through the tolerant parser so focus and resume only point at tasks that exist.
  return { tracker: parseTracker(serializeTracker(merged)), conflicts };
}

export function reportFileName(item: CoachTask): string {
  const safe = item.title
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `Report - ${safe || "Task"}`;
}

export function upcomingEvents(tracker: CoachTracker, day: string): CalendarEvent[] {
  return tracker.calendar.events
    .filter((item) => item.date === day)
    .sort((left, right) => (left.start ?? "00:00").localeCompare(right.start ?? "00:00"));
}
