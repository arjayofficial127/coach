import { type ChangeEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import type { ItemField, ItemValues } from "./coach-item-draft";
import { dateLabel } from "./coach-task-controls";

interface FieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  display?: string;
  type?: "text" | "date" | "time" | "multiline";
  options?: readonly { value: string; label: string; disabled?: boolean }[];
}

function InlineField({ label, value, onChange, display, type = "text", options }: FieldProps) {
  const [editing, setEditing] = useState(false);
  const initial = useRef(value);
  const trigger = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (editing) editor.current?.querySelector<HTMLElement>("input, textarea, select")?.focus();
  }, [editing]);

  const read = display ?? options?.find((option) => option.value === value)?.label ?? value;
  const field = {
    id,
    value,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      onChange(event.currentTarget.value),
    onBlur: () => setEditing(false),
    onKeyDown: (
      event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
    ) => {
      if (event.defaultPrevented || event.nativeEvent.isComposing) return;
      if (event.key !== "Escape" && (event.key !== "Enter" || type === "multiline" || options))
        return;
      event.preventDefault();
      if (event.key === "Escape") onChange(initial.current);
      setEditing(false);
      window.requestAnimationFrame(() => trigger.current?.focus());
    },
  };
  return (
    <div className={`coach-inline-field${type === "multiline" ? " wide" : ""}`}>
      <label id={`${id}-label`} htmlFor={id}>
        {label}
      </label>
      {editing ? (
        <div ref={editor}>
          {options ? (
            <select {...field}>
              {options.map((option) => (
                <option key={option.value} value={option.value} disabled={option.disabled}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : type === "multiline" ? (
            <textarea {...field} rows={4} />
          ) : (
            <input {...field} type={type} />
          )}
        </div>
      ) : (
        <button
          id={id}
          type="button"
          ref={trigger}
          aria-labelledby={`${id}-label ${id}-value`}
          data-action-popover="none"
          onClick={() => {
            initial.current = value;
            setEditing(true);
          }}
        >
          <span id={`${id}-value`} className={read ? undefined : "coach-quiet"}>
            {read || "—"}
          </span>
        </button>
      )}
    </div>
  );
}

const types = [
  { value: "note", label: "Note" },
  { value: "task", label: "To-do" },
  { value: "event", label: "Event" },
];
const kinds = [
  { value: "todo", label: "Standard" },
  { value: "guided", label: "Guided" },
  { value: "reminder", label: "Reminder" },
];
const checkbox = [
  { value: "", label: "Off" },
  { value: "yes", label: "On" },
];

export function CoachItemFields({
  values,
  change,
  today,
  priorityCount,
  done,
  status,
  onStatus,
}: {
  values: ItemValues;
  change: (field: ItemField, value: string) => void;
  today: string;
  priorityCount: number;
  done: boolean;
  status: string;
  onStatus?: () => void;
}) {
  const event = values.entryType === "event";
  const task = values.entryType === "task";
  const actionable = task || (event && values.checkable === "yes");
  const rankable = actionable && !done && Boolean(values.date && values.date <= today);
  function field(name: ItemField, props: Omit<FieldProps, "value" | "onChange">) {
    return (
      <InlineField
        key={name}
        {...props}
        value={values[name]}
        onChange={(value) => change(name, value)}
      />
    );
  }

  return (
    <section className="coach-item-details" aria-label="Details">
      <h2>Details</h2>
      <div className="coach-item-fields">
        {field("entryType", { label: "Type", options: types })}
        {field("date", { label: "Date", type: "date", display: dateLabel(values.date, today) })}
        {values.date && field("time", { label: event ? "Start time" : "Time", type: "time" })}
        {event && values.date && field("endTime", { label: "End time", type: "time" })}
        {event && field("checkable", { label: "Completion checkbox", options: checkbox })}
        {task && field("kind", { label: "Task behavior", options: kinds })}
        {actionable && (
          <div className="coach-inline-field">
            <span className="coach-inline-label">Status</span>
            {onStatus ? (
              <button
                type="button"
                aria-label={`Status ${status}`}
                aria-haspopup="dialog"
                onClick={onStatus}
              >
                {status}
              </button>
            ) : (
              <span className="coach-inline-status">To do</span>
            )}
          </div>
        )}
        {rankable &&
          field("priority", {
            label: "Priority",
            options: [
              { value: "", label: "Automatic", disabled: true },
              ...Array.from({ length: priorityCount }, (_, index) => ({
                value: String(index + 1),
                label: String(index + 1),
              })),
            ],
          })}
        {field("assignee", { label: "Assignee" })}
        {field("place", { label: "Place" })}
        {field("tags", { label: "Tags" })}
        {field("project", { label: "Project" })}
        {field("link", { label: "Link" })}
        {field("journalDay", { label: "Journal date", type: "date" })}
        {actionable && field("steps", { label: "Checklist steps", type: "multiline" })}
        {actionable && done && field("outcome", { label: "Completion note", type: "multiline" })}
      </div>
    </section>
  );
}
