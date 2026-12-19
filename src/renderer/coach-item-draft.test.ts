import { describe, expect, it } from "vitest";
import { recordTaskActivity } from "../shared/coach-task-history";
import { todayRanks } from "../shared/coach-today-list";
import {
  type CoachTask,
  emptyTracker,
  finishTask,
  updateTaskFields,
} from "../shared/coach-tracker";
import { applyItemDraft } from "./coach-item-draft";

const day = "2026-12-19";
const at = "2026-12-19T04:00:00Z";
const item: CoachTask = {
  id: "dune",
  title: "Dune",
  date: day,
  kind: "guided",
  notes: "Book seats",
  tags: ["film"],
  steps: [{ id: "step", title: "Find showtimes", action: "note", doneAt: at }],
  attachments: ["Planner/Coach/Attachments/dune.pdf"],
  routineId: "routine-1",
  occurrence: day,
  createdAt: at,
};

describe("item edits", () => {
  it("commits title, notes, and type together, preserving item identity and history", () => {
    const tracker = { ...emptyTracker(), tasks: [item] };
    const result = applyItemDraft(tracker, item, day, {
      title: { base: item.title, value: "Dune screening" },
      notes: { base: item.notes, value: "Book two seats" },
      entryType: { base: "task", value: "event" },
    });
    expect(result.problem).toBeUndefined();
    const logged = recordTaskActivity(tracker, result.tracker, at, false);
    expect(logged.tasks[0]).toMatchObject({
      ...item,
      title: "Dune screening",
      notes: "Book two seats",
      entryType: "event",
    });
    expect(todayRanks(logged, day)).toEqual([]);
    expect(logged.taskActivity?.find((row) => row.action === "Type changed")?.change).toEqual({
      before: "To-do",
      after: "Event",
    });
    expect(logged.taskActivity?.filter((row) => row.action === "Notes edited")).toHaveLength(1);
  });

  it("keeps unrelated immediate updates when saving a draft but rejects a changed field", () => {
    const tracker = { ...emptyTracker(), tasks: [item] };
    const finished = finishTask(tracker, item.id, { at }, day);
    const done = finished.tasks[0] as CoachTask;
    const changes = { title: { base: item.title, value: "Dune screening" } };
    expect(applyItemDraft(finished, done, day, changes).tracker.tasks[0]).toMatchObject({
      doneAt: at,
      title: "Dune screening",
    });
    const renamed = updateTaskFields(finished, item.id, { title: "Matinee" });
    const result = applyItemDraft(renamed, renamed.tasks[0] as CoachTask, day, changes);
    expect(result.problem).toContain("A field changed");
    expect(result.tracker).toBe(renamed);
  });

  it("validates an event conversion before applying any edits", () => {
    const inboxItem = { ...item, date: "", entryType: "note" as const };
    const tracker = { ...emptyTracker(), tasks: [inboxItem] };
    const result = applyItemDraft(tracker, inboxItem, day, {
      entryType: { base: "note", value: "event" },
    });
    expect(result.problem).toBe("Choose a valid date.");
    expect(result.tracker).toBe(tracker);
  });
});
