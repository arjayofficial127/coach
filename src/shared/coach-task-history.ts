import type { CoachTask, CoachTracker } from "./coach-tracker";

const ACTIONS = [
  "Created",
  "Opened",
  "Renamed",
  "Notes edited",
  "Scheduled",
  "In focus",
  "Left focus",
  "Queued next",
  "Removed from Next",
  "Left for later",
  "Completed",
  "Reopened",
  "Checklist updated",
  "Attachments updated",
  "Report updated",
  "Plan updated",
  "Details edited",
  "Archived",
  "Restored",
  "Deleted",
  "Deletion undone",
  "Permanently deleted",
] as const;

type Action = (typeof ACTIONS)[number];

interface NoteRevision {
  offset: number;
  removed: string;
  inserted: string;
}

export interface TaskActivity {
  id: string;
  taskId: string;
  at: string;
  action: Action;
  detail?: string;
  note?: NoteRevision;
}

export interface RetiredTask {
  id: string;
  stage: "archived" | "deleted" | "purged";
  at: string;
  item?: CoachTask;
  routineId?: string;
  occurrence?: string;
}

export function parseTaskActivity(value: unknown): TaskActivity[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const activities = value.flatMap((row): TaskActivity[] => {
    if (!row || typeof row !== "object") return [];
    const { id, taskId, at, action, detail, note } = row;
    if (
      typeof id !== "string" ||
      typeof taskId !== "string" ||
      typeof at !== "string" ||
      !Number.isFinite(Date.parse(at)) ||
      !ACTIONS.includes(action)
    )
      return [];
    return [
      {
        id: id.slice(0, 80),
        taskId: taskId.slice(0, 80),
        at,
        action,
        detail: typeof detail === "string" ? detail.slice(0, 2000) : undefined,
        note:
          note &&
          Number.isInteger(note.offset) &&
          note.offset >= 0 &&
          typeof note.removed === "string" &&
          typeof note.inserted === "string"
            ? {
                offset: note.offset,
                removed: note.removed.slice(0, 20000),
                inserted: note.inserted.slice(0, 20000),
              }
            : undefined,
      },
    ];
  });
  return activities.length
    ? [...new Map(activities.map((entry) => [entry.id, entry])).values()]
    : undefined;
}

function noteDiff(before: string, after: string): NoteRevision {
  let offset = 0;
  let endBefore = before.length;
  let endAfter = after.length;
  while (offset < endBefore && offset < endAfter && before[offset] === after[offset]) offset++;
  while (endBefore > offset && endAfter > offset && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  return {
    offset,
    removed: before.slice(offset, endBefore),
    inserted: after.slice(offset, endAfter),
  };
}

function same(before: unknown, after: unknown): boolean {
  return JSON.stringify(before) === JSON.stringify(after);
}

function schedule(item: CoachTask): string {
  return [item.date, item.time].filter(Boolean).join(" · ") || "Unscheduled";
}

export function redactPurgedActivity(tracker: CoachTracker): CoachTracker {
  const purged = new Set(
    tracker.retiredTasks?.filter((item) => item.stage === "purged").map((item) => item.id),
  );
  if (
    !purged.size ||
    !tracker.taskActivity?.some((row) => purged.has(row.taskId) && (row.detail || row.note))
  )
    return tracker;
  return {
    ...tracker,
    taskActivity: tracker.taskActivity.map((row) =>
      purged.has(row.taskId)
        ? { id: row.id, taskId: row.taskId, at: row.at, action: row.action }
        : row,
    ),
  };
}

/** Record actual tracker transitions, including actions from the sidebar and Journal. */
export function recordTaskActivity(
  before: CoachTracker,
  after: CoachTracker,
  at: string,
): CoachTracker {
  if (before === after) return after;
  const activity = [...(after.taskActivity ?? [])];
  const push = (taskId: string, action: Action, detail?: string, note?: NoteRevision, time = at) =>
    activity.push({ id: globalThis.crypto.randomUUID(), taskId, at: time, action, detail, note });
  const previous = new Map(before.tasks.map((item) => [item.id, item]));
  const retiredBefore = new Map(before.retiredTasks?.map((item) => [item.id, item]));
  for (const item of after.tasks) {
    const old = previous.get(item.id);
    if (!old) {
      if (retiredBefore.has(item.id)) push(item.id, "Restored");
      else {
        push(item.id, "Created", schedule(item), item.notes ? noteDiff("", item.notes) : undefined);
        if (item.openedAt) push(item.id, "Opened", undefined, undefined, item.openedAt);
      }
    } else {
      const record = (action: Action, detail?: string, time?: string) =>
        push(item.id, action, detail, undefined, time);
      if (old.title !== item.title) record("Renamed", `${old.title} → ${item.title}`);
      if (old.notes !== item.notes) {
        const last = activity.at(-1);
        // Text entered between autosaves is one revision. Store only the changed text.
        if (
          last?.taskId === item.id &&
          last.action === "Notes edited" &&
          last.note &&
          Date.parse(at) - Date.parse(last.at) >= 0 &&
          Date.parse(at) - Date.parse(last.at) < 500
        ) {
          const { offset, inserted, removed } = last.note;
          const original =
            old.notes.slice(0, offset) + removed + old.notes.slice(offset + inserted.length);
          if (original === item.notes) activity.pop();
          else
            activity[activity.length - 1] = { ...last, at, note: noteDiff(original, item.notes) };
        } else push(item.id, "Notes edited", undefined, noteDiff(old.notes, item.notes));
      }
      if (
        (!old.openedAt && item.openedAt) ||
        (after.resume.mode === "focus" &&
          after.resume.taskId === item.id &&
          (before.resume.taskId !== item.id || before.resume.mode !== "focus"))
      )
        record("Opened", undefined, old.openedAt ? at : item.openedAt);
      if (schedule(old) !== schedule(item))
        record("Scheduled", `${schedule(old)} → ${schedule(item)}`);
      if (old.setAsideOn !== item.setAsideOn && item.setAsideOn) record("Left for later");
      if (old.doneAt !== item.doneAt)
        record(
          item.doneAt ? "Completed" : "Reopened",
          item.doneAt ? item.outcome : undefined,
          item.doneAt,
        );
      if (!same(old.steps, item.steps)) record("Checklist updated");
      if (!same(old.attachments, item.attachments)) record("Attachments updated");
      if (old.reportPath !== item.reportPath) record("Report updated");
      if (old.planPath !== item.planPath || !same(old.plan, item.plan)) record("Plan updated");
      const details = (task: CoachTask) => [
        task.entryType,
        task.kind,
        task.tags,
        task.project,
        task.assignee,
        task.place,
        task.link,
        task.why,
        task.doneLooksLike,
        task.checkable,
        task.endTime,
      ];
      if (!same(details(old), details(item))) record("Details edited");
    }
    if (before.focus.now !== after.focus.now) {
      if (after.focus.now === item.id) push(item.id, "In focus");
      else if (before.focus.now === item.id) push(item.id, "Left focus");
    }
    const wasNext = before.focus.next.includes(item.id);
    if (wasNext !== after.focus.next.includes(item.id))
      push(item.id, wasNext ? "Removed from Next" : "Queued next");
  }
  for (const item of after.retiredTasks ?? []) {
    const stage = retiredBefore.get(item.id)?.stage;
    if (stage === item.stage) continue;
    push(
      item.id,
      item.stage === "purged"
        ? "Permanently deleted"
        : item.stage === "deleted"
          ? "Deleted"
          : stage === "deleted"
            ? "Deletion undone"
            : "Archived",
    );
  }
  return redactPurgedActivity(
    activity.length || after.taskActivity
      ? { ...after, taskActivity: activity.length ? activity : undefined }
      : after,
  );
}
