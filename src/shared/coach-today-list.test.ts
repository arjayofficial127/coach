import { describe, expect, it } from "vitest";
import {
  changeTodayRank,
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
    expect(todayRanks(value, day)).toEqual(["task:draft", "event:meeting", "task:review"]);
    expect(value.calendar.events[0]?.doneAt).toBe(at);
    expect(toggleTodayCompletion(value, event, day, at).calendar.events[0]?.doneAt).toBeUndefined();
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
