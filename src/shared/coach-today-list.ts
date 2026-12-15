import {
  type CalendarEvent,
  type CoachTask,
  type CoachTracker,
  finishTask,
  isActionable,
  localDayOf,
  moveTaskToDay,
  openForToday,
  reopenTask,
  setNow,
  upcomingEvents,
} from "./coach-tracker";

export type TodayEntry =
  | { kind: "task"; key: string; item: CoachTask }
  | { kind: "event"; key: string; item: CalendarEvent };

export function todayEntries(tracker: CoachTracker, date: string): TodayEntry[] {
  const tasks = [
    ...openForToday(tracker, date),
    ...tracker.tasks.filter(
      (task) =>
        isActionable(task) &&
        task.date &&
        task.doneAt &&
        (task.date === date || localDayOf(task.doneAt) === date),
    ),
  ];
  const unrankedEvents = tracker.tasks.filter(
    (item) => item.entryType === "event" && item.date === date && !isActionable(item),
  );
  return [
    ...[...tasks, ...unrankedEvents].map((item) => ({
      kind: "task" as const,
      key: `task:${item.id}`,
      item,
    })),
    ...upcomingEvents(tracker, date).map((item) => ({
      kind: "event" as const,
      key: `event:${item.id}`,
      item,
    })),
  ].sort((a, b) => {
    const time = (entry: TodayEntry) =>
      entry.kind === "task" ? (entry.item.time ?? "99:99") : (entry.item.start ?? "00:00");
    return a.item.date.localeCompare(b.item.date) || time(a).localeCompare(time(b));
  });
}

export function isChecklistEntry(entry: TodayEntry): boolean {
  return entry.kind === "event" || isActionable(entry.item);
}

export function todayRanks(
  tracker: CoachTracker,
  date: string,
  entries = todayEntries(tracker, date),
): string[] {
  const available = new Set(entries.filter(isChecklistEntry).map(({ key }) => key));
  const ordered = tracker.todayOrder?.date === date ? tracker.todayOrder.keys : [];
  return [...ordered.filter((key) => available.delete(key)), ...available];
}

export function changeTodayRank(
  tracker: CoachTracker,
  date: string,
  key: string,
  rank: number,
): CoachTracker {
  const keys = todayRanks(tracker, date);
  const index = keys.indexOf(key);
  if (
    index === -1 ||
    !Number.isInteger(rank) ||
    rank < 1 ||
    rank > keys.length ||
    index === rank - 1
  )
    return tracker;
  keys.splice(index, 1);
  keys.splice(rank - 1, 0, key);
  return { ...tracker, todayOrder: { date, keys } };
}

export function setTodayFocus(
  tracker: CoachTracker,
  kind: TodayEntry["kind"],
  id: string,
  date: string,
): CoachTracker {
  const focused = kind === "task" ? tracker.focus.now === id : tracker.focus.eventId === id;
  if (focused)
    return { ...tracker, focus: { now: null, next: tracker.focus.next, pausedOn: date } };
  if (kind === "task") return { ...setNow(tracker, id, date), resume: tracker.resume };
  if (!tracker.calendar.events.some((item) => item.id === id && item.date === date && !item.doneAt))
    return tracker;
  return { ...tracker, focus: { now: null, next: tracker.focus.next, eventId: id } };
}

export function toggleTodayCompletion(
  tracker: CoachTracker,
  entry: TodayEntry,
  date: string,
  at: string,
): CoachTracker {
  const todayOrder = { date, keys: todayRanks(tracker, date) };
  if (entry.kind === "event") {
    const events = tracker.calendar.events.map((event) =>
      event.id === entry.item.id ? { ...event, doneAt: event.doneAt ? undefined : at } : event,
    );
    const focus =
      tracker.focus.eventId === entry.item.id
        ? { now: null, next: tracker.focus.next, pausedOn: date }
        : tracker.focus;
    return { ...tracker, todayOrder, focus, calendar: { ...tracker.calendar, events } };
  }
  const task = tracker.tasks.find((item) => item.id === entry.item.id);
  if (!task || !isActionable(task)) return tracker;
  const next = task.doneAt
    ? reopenTask(tracker, task.id)
    : finishTask(tracker, task.id, { at }, date);
  return { ...next, todayOrder, resume: tracker.resume };
}

export function selectTodayItem(
  tracker: CoachTracker,
  kind: TodayEntry["kind"],
  id: string,
): CoachTracker {
  return {
    ...tracker,
    resume: {
      ...tracker.resume,
      mode: "focus",
      taskId: kind === "task" ? id : null,
      eventId: kind === "event" ? id : undefined,
    },
  };
}

/** Scheduling moves the same item and appends it to today's existing priority order. */
export function scheduleInboxItem(
  tracker: CoachTracker,
  id: string,
  date: string,
  today: string,
): CoachTracker {
  if (!tracker.tasks.some((item) => item.id === id && item.date === "")) return tracker;
  const moved = moveTaskToDay(tracker, id, date);
  return date === today && moved.tasks.some((item) => item.id === id && isActionable(item))
    ? { ...moved, todayOrder: { date, keys: [...todayRanks(tracker, today), `task:${id}`] } }
    : moved;
}
