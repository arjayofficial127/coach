import { describe, expect, it } from "vitest";
import {
  changeTodayRank,
  selectTodayItem,
  setTodayFocus,
  todayEntries,
  todayRanks,
  toggleTodayCompletion,
} from "./coach-today-list";
import {
  type CoachTask,
  emptyTracker,
  normalizeFocus,
  parseTracker,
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
