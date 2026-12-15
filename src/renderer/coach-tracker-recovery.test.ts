import { describe, expect, it } from "vitest";
import { type CoachTask, emptyTracker, serializeTracker } from "../shared/coach-tracker";
import {
  isOutsideChangeError,
  parsePendingTracker,
  recoverTracker,
} from "./coach-tracker-recovery";

function task(id: string, notes = ""): CoachTask {
  return {
    id,
    title: `Task ${id}`,
    kind: "todo",
    date: "2026-12-11",
    tags: [],
    steps: [],
    notes,
    createdAt: "2026-12-11T09:00:00.000Z",
  };
}

const file = (...tasks: CoachTask[]) => serializeTracker({ ...emptyTracker(), tasks });

describe("tracker recovery", () => {
  it("applies an unsaved edit when the file did not change since", () => {
    const result = recoverTracker({
      base: file(task("a")),
      mine: file(task("a", "typed before closing")),
      file: file(task("a")),
      fileChangedSinceBase: false,
    });
    expect(result.tracker.tasks[0]?.notes).toBe("typed before closing");
    expect(result.conflicts).toEqual([]);
  });

  it("merges an unsaved edit with a newer file instead of dropping it", () => {
    const result = recoverTracker({
      base: file(task("a"), task("b")),
      mine: file(task("a", "mine"), task("b")),
      file: file(task("a"), task("b", "outside")),
      fileChangedSinceBase: true,
    });
    expect(result.tracker.tasks.map((item) => item.notes)).toEqual(["mine", "outside"]);
    expect(result.notice).toMatch(/merged/);
  });

  it("reports tasks changed in both places", () => {
    const result = recoverTracker({
      base: file(task("a")),
      mine: file(task("a", "mine")),
      file: file(task("a", "outside")),
      fileChangedSinceBase: true,
    });
    expect(result.tracker.tasks[0]?.notes).toBe("mine");
    expect(result.conflicts).toEqual(["Task a"]);
    expect(result.notice).toMatch(/outside copy/);
  });

  it("ignores unreadable pending copies and recognises outside-change errors", () => {
    expect(parsePendingTracker("{")).toBeNull();
    expect(parsePendingTracker(JSON.stringify({ desktopId: "d" }))).toBeNull();
    expect(
      isOutsideChangeError(
        new Error("This file changed outside Coach. Reopen it before saving your edits."),
      ),
    ).toBe(true);
    expect(isOutsideChangeError(new Error("Disk full"))).toBe(false);
  });
});
