import { describe, expect, it } from "vitest";
import { recordTaskActivity } from "./coach-task-history";
import {
  archiveTask,
  changeRetiredTask,
  createInboxItem,
  emptyTracker,
  mergeTrackers,
  parseTracker,
  serializeTracker,
  spawnRoutines,
  starterRoutines,
  updateTaskFields,
} from "./coach-tracker";

const day = "2026-12-16";
const at = `${day}T06:00:00.000Z`;
const stampAfter = (ms: number) => new Date(Date.parse(at) + ms).toISOString();
const draft = { ...createInboxItem("Before", "", at), entryType: "task" as const, date: day };
const initial = { ...emptyTracker(), tasks: [draft] };

describe("Coach task activity and archive", () => {
  it("records renamed and scheduled tasks with timestamped note revisions across reloads", () => {
    let value = recordTaskActivity(
      initial,
      updateTaskFields(initial, draft.id, {
        title: "After",
        date: "2026-12-17",
        notes: "A",
      }),
      at,
    );
    value = recordTaskActivity(
      value,
      updateTaskFields(value, draft.id, { notes: "AB" }),
      stampAfter(100),
    );
    value = recordTaskActivity(
      value,
      updateTaskFields(value, draft.id, { notes: "ABC" }),
      stampAfter(200),
    );
    value = recordTaskActivity(
      value,
      updateTaskFields(value, draft.id, { notes: "AXC" }),
      stampAfter(1200),
    );
    const loaded = parseTracker(serializeTracker(value));
    expect(loaded.taskActivity?.map((entry) => entry.action)).toEqual([
      "Renamed",
      "Notes edited",
      "Scheduled",
      "Notes edited",
      "Notes edited",
    ]);
    expect(
      loaded.taskActivity
        ?.filter((entry) => entry.action === "Notes edited")
        .map((entry) => [entry.at, entry.note]),
    ).toEqual([
      [at, { offset: 0, removed: "", inserted: "A" }],
      [stampAfter(200), { offset: 1, removed: "", inserted: "BC" }],
      [stampAfter(1200), { offset: 1, removed: "B", inserted: "X" }],
    ]);
  });

  it("records separate revisions for explicit saves made in quick succession", () => {
    const one = recordTaskActivity(
      initial,
      updateTaskFields(initial, draft.id, { notes: "a" }),
      at,
      false,
    );
    const two = recordTaskActivity(
      one,
      updateTaskFields(one, draft.id, { notes: "ab" }),
      stampAfter(10),
      false,
    );
    expect(two.taskActivity?.filter((entry) => entry.action === "Notes edited")).toHaveLength(2);
  });

  it("keeps title changes and attached filenames when reloaded", () => {
    const edited = updateTaskFields(initial, draft.id, {
      title: "New title",
      attachments: ["Planner/Coach/Attachments/private-folder/Agenda.pdf"],
    });
    const value = parseTracker(serializeTracker(recordTaskActivity(initial, edited, at)));
    expect(value.taskActivity).toMatchObject([
      { action: "Renamed", change: { before: "Before", after: "New title" } },
      { action: "Attachments updated", files: ["Agenda.pdf"] },
    ]);
    expect(value.taskActivity?.[1]?.detail).toBeUndefined();
  });

  it("archives, undoes deletion after reload, restores, and keeps a redacted permanent deletion record", () => {
    const edit = updateTaskFields(initial, draft.id, { notes: "Retain until purged" });
    let value = recordTaskActivity(initial, edit, at);
    const apply = (change: (tracker: typeof value) => typeof value) => {
      value = parseTracker(
        serializeTracker(recordTaskActivity(value, change(value), stampAfter(2000))),
      );
    };
    apply((state) => archiveTask(state, draft.id, at));
    expect(value.tasks).toEqual([]);
    apply((state) => changeRetiredTask(state, draft.id, "delete", at));
    apply((state) => changeRetiredTask(state, draft.id, "undo-delete", at));
    apply((state) => changeRetiredTask(state, draft.id, "restore", at));
    expect(value.tasks[0]?.notes).toBe("Retain until purged");
    const active = value;
    apply((state) => archiveTask(state, draft.id, at));
    apply((state) => changeRetiredTask(state, draft.id, "delete", at));
    apply((state) => changeRetiredTask(state, draft.id, "purge", at));
    expect(value.tasks).toEqual([]);
    expect(value.retiredTasks?.[0]).toMatchObject({ id: draft.id, stage: "purged" });
    expect(value.retiredTasks?.[0]?.item).toBeUndefined();
    expect(value.taskActivity?.map((entry) => entry.action)).toEqual([
      "Notes edited",
      "Archived",
      "Deleted",
      "Deletion undone",
      "Restored",
      "Archived",
      "Deleted",
      "Permanently deleted",
    ]);
    expect(serializeTracker(value)).not.toContain("Retain until purged");
    const concurrent = updateTaskFields(active, draft.id, { title: "Other window" });
    const merged = mergeTrackers(active, concurrent, value).tracker;
    expect(merged.tasks).toEqual([]);
    expect(merged.retiredTasks?.[0]?.stage).toBe("purged");
  });

  it("does not recreate an archived routine occurrence", () => {
    const rule = starterRoutines(at)[2];
    if (!rule) throw Error("Missing routine fixture");
    const value = spawnRoutines({ ...emptyTracker(), routines: [rule] }, day, at);
    const item = value.tasks[0];
    if (!item) throw Error("Missing occurrence fixture");
    const archived = archiveTask(value, item.id, at);
    expect(spawnRoutines(parseTracker(serializeTracker(archived)), day, at).tasks).toEqual([]);
  });
});
