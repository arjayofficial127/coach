import { describe, expect, it } from "vitest";
import {
  changeTodayRank,
  reorderSidebarRows,
  sidebarRowOrder,
  stepTodayRank,
  scheduleInboxItem,
  selectTodayItem,
  setTodayFocus,
  todayEntries,
  todayRanks,
  toggleTodayCompletion,
} from "./coach-today-list";
import {
  type CoachTask,
  createInboxItem,
  recordTaskOpened,
  setJournalToDo,
  routinePreviews,
  saveRoutineOccurrence,
  updateTaskFields,
  importInboxItems,
  inboxItems,
  emptyTracker,
  normalizeFocus,
  parseTracker,
  removeTask,
  retireStarterPlan,
  serializeTracker,
  spawnRoutines,
  starterRoutines,
} from "./coach-tracker";

const day = "2026-12-14";
const at = "2026-12-14T02:00:00.000Z";
const task = (id: string, time: string): CoachTask => ({
  id,
  title: id,
  time,
  date: day,
  kind: "todo",
  tags: [],
  steps: [],
  createdAt: at,
  notes: "",
});
const setup = () => ({
  ...emptyTracker(),
  tasks: [task("review", "10:00"), task("draft", "14:00")],
  calendar: { events: [{ id: "meeting", date: day, start: "09:30", title: "Team check-in" }] },
});

describe("Today checklist", () => {
  it("keeps focus and opened details independent when moving between tasks and events", () => {
    let value = setTodayFocus(setup(), "task", "review", day);
    value = selectTodayItem(value, "task", "draft");
    expect(value.resume.taskId).toBe("draft");
    expect(value.focus.now).toBe("review");
    value = setTodayFocus(value, "event", "meeting", day);
    value = normalizeFocus(parseTracker(serializeTracker(value)), day);
    expect(value.resume.taskId).toBe("draft");
    expect(value.focus.eventId).toBe("meeting");
    expect(selectTodayItem(value, "event", "meeting").resume).toMatchObject({
      taskId: null,
      eventId: "meeting",
    });
  });

  it("saves ranks separately from chronology and remembers event completion", () => {
    const original = setup();
    let value = changeTodayRank(original, day, "task:draft", 1);
    expect(todayEntries(value, day).map((entry) => entry.key)).toEqual([
      "event:meeting",
      "task:review",
      "task:draft",
    ]);
    const event = todayEntries(value, day)[0];
    if (!event) throw new Error("missing event");
    value = toggleTodayCompletion(value, event, day, at);
    value = parseTracker(serializeTracker(value));
    expect(todayRanks(value, day)).toEqual(["task:draft", "task:review"]);
    expect(value.calendar.events[0]?.doneAt).toBe(at);
    expect(stepTodayRank(value, day, "event:meeting", -1)).toBe(value);

    value = stepTodayRank(value, day, "task:review", -1);
    expect(todayRanks(value, day)).toEqual(["task:review", "task:draft"]);
    value = toggleTodayCompletion(value, event, day, at);
    expect(value.calendar.events[0]?.doneAt).toBeUndefined();
    expect(todayRanks(value, day)).toEqual(["task:review", "event:meeting", "task:draft"]);
  });

  it("persists drag order independently of numeric priority and swaps adjacent priorities", () => {
    const original = setup();
    const natural = todayEntries(original, day).map((entry) => entry.key);
    const [meeting, review, draft] = natural;
    if (!meeting || !review || !draft) throw new Error("missing fixture rows");
    const dragged = reorderSidebarRows(original, natural, draft, meeting, "before");
    const restored = parseTracker(serializeTracker(dragged));
    expect(sidebarRowOrder(restored, natural)).toEqual([draft, meeting, review]);
    expect(todayRanks(restored, day)).toEqual(natural);
    const lowered = stepTodayRank(restored, day, review, 1);
    expect(todayRanks(lowered, day)).toEqual([meeting, draft, review]);
    expect(sidebarRowOrder(lowered, natural)).toEqual([draft, meeting, review]);
    expect(stepTodayRank(lowered, day, review, -1).todayOrder?.keys).toEqual(natural);
    expect(stepTodayRank(lowered, day, review, 1)).toBe(lowered);
    expect(reorderSidebarRows(lowered, [meeting, review], draft, review, "after")).toBe(lowered);
  });

  it("schedules an Inbox item in place and appends today's priority", () => {
    const capture = {
      ...createInboxItem("Research", "Read chapter one", at),
      link: "https://example.com/",
    };
    const original = setup();
    const value = parseTracker(
      serializeTracker({ ...original, tasks: [...original.tasks, capture] }),
    );
    expect(inboxItems(value)).toEqual([expect.objectContaining(capture)]);
    expect(todayRanks(value, day)).toEqual(todayRanks(original, day));
    expect(normalizeFocus({ ...emptyTracker(), tasks: [capture] }, day).focus.now).toBeNull();
    const future = scheduleInboxItem(value, capture.id, "2026-12-16", day);
    expect(inboxItems(future)).toEqual([]);
    expect(todayRanks(future, day)).toEqual(todayRanks(original, day));
    const scheduled = scheduleInboxItem(value, capture.id, day, day);
    expect(inboxItems(scheduled)).toEqual([]);
    expect(scheduled.tasks.find((item) => item.id === capture.id)).toEqual(
      expect.objectContaining({ ...capture, date: day }),
    );
    expect(todayRanks(scheduled, day)).toEqual([
      ...todayRanks(original, day),
      `task:${capture.id}`,
    ]);
  });

  it("imports each legacy capture once, even after scheduling, removing and reloading", () => {
    const capture = {
      ...createInboxItem("Test", "Body", at),
      id: "inbox-legacy",
      inboxPath: "Inbox/Test.md",
    };
    const original = importInboxItems(emptyTracker(), [capture, capture]);
    expect(inboxItems(original)).toEqual([capture]);
    const scheduled = scheduleInboxItem(original, capture.id, day, day);
    expect(importInboxItems(scheduled, [capture])).toBe(scheduled);
    const removed = parseTracker(serializeTracker(removeTask(scheduled, capture.id)));
    expect(importInboxItems(removed, [capture])).toBe(removed);
    expect(removed.tasks).toEqual([]);
  });

  it("dates a note without a checkbox and gives an event an optional checkbox", () => {
    const note = {
      ...createInboxItem("Meeting ideas", "Discussion points", at),
      entryType: "note" as const,
    };
    const event = {
      ...createInboxItem("Release", "Publish the changelog", at),
      entryType: "event" as const,
      date: day,
    };
    const original = { ...emptyTracker(), tasks: [note, event] };
    const dated = scheduleInboxItem(original, note.id, day, day);
    expect(dated.tasks[0]).toMatchObject({
      id: note.id,
      entryType: "note",
      date: day,
      notes: "Discussion points",
    });
    expect(todayEntries(dated, day).map(({ item }) => item.id)).toEqual([event.id]);
    expect(todayRanks(dated, day)).toEqual([]);
    const checkable = updateTaskFields(dated, event.id, { checkable: true });
    expect(todayRanks(parseTracker(serializeTracker(checkable)), day)).toEqual([
      `task:${event.id}`,
    ]);
    const task = updateTaskFields(checkable, note.id, { entryType: "task" });
    expect(todayRanks(task, day)).toHaveLength(2);
    expect(task.tasks[0]).toMatchObject({ id: note.id, notes: "Discussion points" });
  });

  it("toggles a Journal entry into Today without changing its Journal page or metadata", () => {
    const previousDay = "2026-12-13";
    const item = {
      ...createInboxItem("AU GA", "Write the notes", at),
      journalDay: previousDay,
      entryType: "note" as const,
      date: day,
      time: "10:00",
      tags: ["work"],
      assignee: "Me",
      place: "Online",
    };
    const journal = { ...emptyTracker(), tasks: [item] };
    const opened = recordTaskOpened(journal, item.id, at);
    const enabled = setJournalToDo(opened, item.id, previousDay, true);
    expect(todayEntries(enabled, day).map((entry) => entry.item.id)).toEqual([item.id]);
    const saved = parseTracker(serializeTracker(enabled));
    expect(saved.tasks[0]).toMatchObject({ ...item, openedAt: at, entryType: "task" });
    const disabled = setJournalToDo(saved, item.id, day, false);
    expect(todayEntries(disabled, day)).toEqual([]);
    expect(disabled.tasks[0]).toMatchObject({ ...item, openedAt: at });
    expect(recordTaskOpened(disabled, item.id, "2026-12-14T11:00:00.000Z")).toBe(disabled);
  });

  it("keeps edited future occurrences and current history after a rule is removed", () => {
    const source = starterRoutines(at)[1];
    if (!source) throw new Error("missing starter");
    const rule = { ...source, repeat: "daily" as const };
    const nextDay = "2026-12-15";
    const otherDay = "2026-12-16";
    const current = spawnRoutines({ ...emptyTracker(), routines: [rule] }, day, at);
    const previews = routinePreviews(current, [nextDay, otherDay], day);
    expect(previews.map((item) => item.date)).toEqual([nextDay, otherDay]);
    expect(current.tasks).toHaveLength(1);
    const first = previews[0];
    if (!first) throw new Error("missing occurrence");
    const saved = saveRoutineOccurrence(current, first, day, at);
    expect(saveRoutineOccurrence(saved, first, day, at)).toBe(saved);
    const edited = updateTaskFields(saved, first.id, { notes: "Preserve the future note" });
    const removed = parseTracker(serializeTracker({ ...edited, routines: [] }));
    expect(removed.tasks).toHaveLength(2);
    expect(removed.tasks.find((item) => item.id === first.id)).toMatchObject({
      date: nextDay,
      notes: "Preserve the future note",
    });
    expect(routinePreviews(removed, [nextDay, otherDay], day)).toEqual([]);
    expect(spawnRoutines(edited, nextDay, at)).toBe(edited);
  });

  it("retires the unchanged starter without erasing its saved occurrence or customized routines", () => {
    const original = starterRoutines(at);
    const value = spawnRoutines({ ...emptyTracker(), routines: original }, day, at);
    const plan = value.tasks.find((item) => item.title === "Plan the day");
    if (!plan) throw new Error("missing starter");
    const retired = retireStarterPlan(selectTodayItem(value, "task", plan.id));
    expect(retired.routines.find((item) => item.id === plan.routineId)?.active).toBe(false);
    expect(retired.tasks.some((item) => item.id === plan.id)).toBe(true);
    expect(todayEntries(retired, day).some(({ item }) => item.id === plan.id)).toBe(false);
    expect(retired.resume.taskId).toBeNull();
    const customized = retireStarterPlan({
      ...value,
      routines: original.map((item) =>
        item.id === plan.routineId ? { ...item, title: "My plan" } : item,
      ),
    });
    expect(customized.routines.find((item) => item.id === plan.routineId)?.active).toBe(true);
  });
});
