import { useRef } from "react";
import type { MarkdownTaskStatus } from "./workspace-view-model";

export const TASK_PRIORITY_HOLD_MS = 600;

const stateLabel: Record<MarkdownTaskStatus, string> = {
  unchecked: "Unchecked",
  complete: "Complete",
  removed: "Removed",
};

export function WorkspaceTaskControl({
  status,
  priority,
  disabled = false,
  onStatusChange,
  onPriorityChange,
}: {
  status: MarkdownTaskStatus;
  priority: boolean;
  disabled?: boolean;
  onStatusChange: (status: MarkdownTaskStatus) => void;
  onPriorityChange: (priority: boolean) => void;
}) {
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);

  const cancelHold = () => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };
  const startHold = () => {
    if (disabled) return;
    cancelHold();
    held.current = false;
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      held.current = true;
      onPriorityChange(true);
    }, TASK_PRIORITY_HOLD_MS);
  };

  return (
    <div className="ws-task-controls">
      <span
        className="ws-task-status-marker"
        title="Click to toggle completion · Hold to mark priority"
        data-task-status={status}
      >
        <input
          type="checkbox"
          checked={status === "complete"}
          aria-checked={status === "removed" ? "mixed" : status === "complete"}
          aria-label={`${stateLabel[status]} task. Click to toggle completion; hold to mark priority.`}
          disabled={disabled}
          onPointerDown={(event) => {
            if (event.button === 0) startHold();
          }}
          onPointerUp={cancelHold}
          onPointerCancel={cancelHold}
          onPointerLeave={cancelHold}
          onContextMenu={(event) => {
            if (held.current) event.preventDefault();
          }}
          onClick={(event) => {
            cancelHold();
            if (!held.current) return;
            held.current = false;
            event.preventDefault();
          }}
          onChange={() => onStatusChange(status === "unchecked" ? "complete" : "unchecked")}
        />
        <span aria-hidden="true">
          {status === "complete" ? "✓" : status === "removed" ? "−" : ""}
        </span>
      </span>
      {!disabled && (
        <fieldset className="ws-task-status-options" aria-label="Task status">
          <button
            type="button"
            aria-pressed={status === "complete"}
            onClick={() => onStatusChange("complete")}
          >
            <span aria-hidden="true">✓</span> Complete
          </button>
          <button
            type="button"
            aria-pressed={status === "removed"}
            onClick={() => onStatusChange("removed")}
          >
            <span aria-hidden="true">−</span> Remove
          </button>
        </fieldset>
      )}
      <button
        type="button"
        className="ws-task-priority-marker"
        data-priority={priority ? "true" : undefined}
        aria-label={priority ? "Remove priority" : "Mark as priority"}
        aria-pressed={priority}
        title={priority ? "Remove priority" : "Mark as priority"}
        disabled={disabled}
        onClick={() => onPriorityChange(!priority)}
      >
        <span aria-hidden="true">{priority ? "★" : "☆"}</span>
      </button>
    </div>
  );
}
