import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { TaskActivity } from "../shared/coach-task-history";
import {
  type CoachTask,
  changeRetiredTask,
  localDayOf,
  localTimeOf,
  shortDayLabel,
} from "../shared/coach-tracker";
import { type CoachStore, localClock } from "./coach-tracker-store";
import { Icon } from "./icon";
import { isDayKey, shiftDay } from "./today-model";

export function dateLabel(day: string, today: string): string {
  if (!day) return "Unscheduled";
  if (day === today) return "Today";
  if (day === shiftDay(today, 1)) return "Tomorrow";
  return shortDayLabel(day);
}

function activityStamp(at: string): string {
  return `${shortDayLabel(localDayOf(at))} · ${localTimeOf(at)}`;
}

export function CoachTaskDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="coach-task-dialog"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="coach-task-dialog-head">
        <h2 id={heading}>{title}</h2>
        <button type="button" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function TaskTitle({ title, onSave }: { title: string; onSave: (value: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  const editing = draft !== null;
  useEffect(() => {
    if (!editing || !input.current) return;
    input.current.focus();
    input.current.select();
  }, [editing]);
  const done = () => {
    const value = input.current?.value.trim();
    if (!cancelled.current && value && value !== title) onSave(value);
    setDraft(null);
  };
  return (
    <h1 className="coach-title coach-editable-title">
      {draft === null ? (
        <button
          type="button"
          aria-label={`Rename ${title}`}
          onClick={() => {
            cancelled.current = false;
            setDraft(title);
          }}
        >
          {title}
        </button>
      ) : (
        <input
          ref={input}
          aria-label="Task title"
          value={draft}
          maxLength={300}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onBlur={done}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key !== "Escape" && event.key !== "Enter") return;
            event.preventDefault();
            if (event.key === "Escape") cancelled.current = true;
            event.currentTarget.blur();
          }}
        />
      )}
    </h1>
  );
}

export function TaskSchedule({
  item,
  today,
  onSave,
  onClose,
}: {
  item: CoachTask;
  today: string;
  onSave: (day: string, time?: string) => void;
  onClose: () => void;
}) {
  const [day, setDay] = useState(item.date);
  const [time, setTime] = useState(item.time ?? "");
  return (
    <CoachTaskDialog title="Schedule" onClose={onClose}>
      <form
        className="coach-task-dialog-fields"
        onSubmit={(event) => {
          event.preventDefault();
          if (!day || isDayKey(day)) onSave(day, day && time ? time : undefined);
        }}
      >
        <div className="coach-actions">
          <button type="button" onClick={() => setDay(today)}>
            Today
          </button>
          <button type="button" onClick={() => setDay(shiftDay(today, 1))}>
            Tomorrow
          </button>
        </div>
        <label className="coach-field">
          <span>Date</span>
          <input type="date" value={day} onChange={(event) => setDay(event.currentTarget.value)} />
        </label>
        {day && (
          <label className="coach-field">
            <span>Time</span>
            <input
              type="time"
              value={time}
              onChange={(event) => setTime(event.currentTarget.value)}
            />
          </label>
        )}
        <div className="coach-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="coach-primary">
            Save schedule
          </button>
        </div>
      </form>
    </CoachTaskDialog>
  );
}

export function TaskHistory({
  entries,
  item,
}: {
  entries: readonly TaskActivity[];
  item?: CoachTask;
}) {
  const records: Array<Pick<TaskActivity, "id" | "action" | "at" | "detail" | "note">> = [
    ...entries,
  ];
  function include(action: TaskActivity["action"], at?: string, detail?: string) {
    if (
      at &&
      Date.parse(at) !== 0 &&
      Number.isFinite(Date.parse(at)) &&
      !records.some((entry) => entry.action === action && entry.at === at)
    )
      records.push({ id: `original-${action}`, action, at, detail });
  }
  if (item) {
    include("Created", item.createdAt);
    include("Opened", item.openedAt);
    include("Completed", item.doneAt, item.outcome);
  }
  records.sort((a, b) => b.at.localeCompare(a.at));
  if (!records.length) return <p className="coach-quiet">No activity recorded.</p>;

  return (
    <ol className="coach-activity">
      {records.map((entry) => (
        <li key={entry.id}>
          <div>
            <strong>{entry.action}</strong>{" "}
            <time dateTime={entry.at}>{activityStamp(entry.at)}</time>
          </div>
          {entry.detail && <p>{entry.detail}</p>}
          {entry.note && (
            <details className="coach-note-revision">
              <summary>View change</summary>
              {entry.note.removed && (
                <p>
                  <b>Removed</b>
                  <br />
                  {entry.note.removed}
                </p>
              )}
              {entry.note.inserted && (
                <p>
                  <b>Added</b>
                  <br />
                  {entry.note.inserted}
                </p>
              )}
            </details>
          )}
        </li>
      ))}
    </ol>
  );
}

export function TaskArchive({ store, onClose }: { store: CoachStore; onClose: () => void }) {
  const { tracker, update } = store;
  const [stage, setStage] = useState<"archived" | "deleted" | "purged">("archived");
  const [confirm, setConfirm] = useState<string>();
  const [notice, setNotice] = useState("");
  const rows = (tracker.retiredTasks ?? [])
    .filter((row) => row.stage === stage)
    .sort((a, b) => b.at.localeCompare(a.at));
  const change = (id: string, action: Parameters<typeof changeRetiredTask>[2], message: string) => {
    update((value) => changeRetiredTask(value, id, action, localClock().iso));
    setNotice(message);
    setConfirm(undefined);
    if (action === "delete") setStage("deleted");
    if (action === "undo-delete") setStage("archived");
  };
  return (
    <CoachTaskDialog title="Archive" onClose={onClose}>
      <div className="coach-actions coach-archive-tabs">
        {(
          [
            ["archived", "Archived"],
            ["deleted", "Recently deleted"],
            ["purged", "Deletion history"],
          ] as const
        ).map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={stage === key}
            onClick={() => {
              setStage(key);
              setConfirm(undefined);
              setNotice("");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {notice && <p role="status">{notice}</p>}
      {rows.length === 0 && <p className="coach-quiet">No items here.</p>}
      <ul className="coach-archive-list">
        {rows.map((row) => (
          <li key={row.id}>
            <details>
              <summary>
                {row.item?.title ?? "Deleted item"} <small>{activityStamp(row.at)}</small>
              </summary>
              {row.item?.notes && <p className="coach-archive-notes">{row.item.notes}</p>}
              <TaskHistory
                item={row.item}
                entries={(tracker.taskActivity ?? []).filter((entry) => entry.taskId === row.id)}
              />
            </details>
            {stage === "archived" && (
              <div className="coach-actions">
                <button type="button" onClick={() => change(row.id, "restore", "Item restored.")}>
                  Restore
                </button>
                <button
                  type="button"
                  onClick={() => change(row.id, "delete", "Moved to Recently deleted.")}
                >
                  Delete
                </button>
              </div>
            )}
            {stage === "deleted" &&
              (confirm === row.id ? (
                <div className="coach-task-dialog-fields">
                  <p>
                    Permanently delete this tracker item? Its activity dates will stay. Separately
                    saved files stay in Files.
                  </p>
                  <div className="coach-actions">
                    <button type="button" onClick={() => setConfirm(undefined)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => change(row.id, "purge", "Item permanently deleted.")}
                    >
                      Confirm permanent deletion
                    </button>
                  </div>
                </div>
              ) : (
                <div className="coach-actions">
                  <button
                    type="button"
                    onClick={() =>
                      change(row.id, "undo-delete", "Deletion undone. Item is back in Archive.")
                    }
                  >
                    Undo deletion
                  </button>
                  <button type="button" onClick={() => setConfirm(row.id)}>
                    Delete permanently…
                  </button>
                </div>
              ))}
          </li>
        ))}
      </ul>
    </CoachTaskDialog>
  );
}
