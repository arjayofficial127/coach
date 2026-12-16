import { useRef } from "react";
import { type MarkdownTaskStatus, nextMarkdownTaskStatus } from "./workspace-view-model";

export const TASK_PRIORITY_HOLD_MS = 600;

const stateLabel: Record<MarkdownTaskStatus, string> = {
  unchecked: "Unchecked",
  complete: "Complete",
  removed: "Removed",
};

function taskGlyph(status: MarkdownTaskStatus) {
  return status === "complete" ? "✓" : status === "removed" ? "−" : "";
}

export function WorkspaceTaskPreview({
  status,
  priority,
}: {
  status: MarkdownTaskStatus;
  priority: boolean;
}) {
  return (
    <>
      <span
        className="ws-task-status-marker"
        data-task-status={status}
        role="img"
        aria-label={`${stateLabel[status]} task`}
      >
        {taskGlyph(status)}
      </span>
      {priority && (
        <span className="ws-task-preview-priority" role="img" aria-label="Priority">
          ★
        </span>
      )}
    </>
  );
}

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
      <span className="ws-task-status-marker" data-task-status={status}>
        <input
          type="checkbox"
          checked={status === "complete"}
          aria-checked={status === "removed" ? "mixed" : status === "complete"}
          aria-label={`${stateLabel[status]} task`}
          disabled={disabled}
          onPointerDown={(event) => {
            if (event.button === 0) startHold();
          }}
          onMouseDown={(event) => {
            if (event.button === 0 && document.activeElement instanceof HTMLTextAreaElement)
              event.preventDefault();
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
          onChange={() => onStatusChange(nextMarkdownTaskStatus(status))}
        />
        <span aria-hidden="true">{taskGlyph(status)}</span>
      </span>
      <button
        type="button"
        className="ws-task-priority-marker"
        data-priority={priority ? "true" : undefined}
        aria-label={priority ? "Remove priority" : "Mark as priority"}
        aria-pressed={priority}
        disabled={disabled}
        onClick={() => onPriorityChange(!priority)}
      >
        <span aria-hidden="true">{priority ? "★" : "☆"}</span>
      </button>
    </div>
  );
}
