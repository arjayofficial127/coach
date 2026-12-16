import { Fragment, type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type MarkdownSelection, markdownSourcePosition } from "./markdown-command-target";
import { applyTextareaEdit } from "./markdown-source-edit";
import { parseWorkspaceMarkdown } from "./workspace-markdown-syntax";
import { parseMarkdownTaskLine, setMarkdownTaskStatus } from "./workspace-view-model";

function taskMarkers(source: string) {
  // Use the same list structure as Blocks so fenced examples stay plain text.
  if (!/\[[ xX-]\]/.test(source)) return [];
  const syntax = parseWorkspaceMarkdown(source);
  let offset = 0;
  return source.split("\n").flatMap((line, index) => {
    const lineStart = offset;
    offset += line.length + 1;
    const item = syntax.containers
      .get(index)
      ?.filter((entry) => entry.kind === "listItem" && entry.startLine === index)
      .at(-1);
    if (!item) return [];
    const task = parseMarkdownTaskLine(line, item.column);
    if (!task) return [];
    const start = lineStart + item.column;
    const bracketEnd = line.indexOf("]", item.column) + 1;
    const markerEnd = bracketEnd + (line.slice(bracketEnd).match(/^[\t ]*/)?.[0].length ?? 0);
    return [{ start, end: lineStart + markerEnd, line, lineStart, column: item.column, task }];
  });
}

export function WorkspaceTaskSourcePreview({
  content,
  sourceRef,
  onChange,
}: {
  content: string;
  sourceRef: RefObject<HTMLTextAreaElement | null>;
  onChange: (content: string, selection: MarkdownSelection) => void;
}) {
  const source = content.replace(/\r\n?/g, "\n");
  const markers = useMemo(() => taskMarkers(source), [source]);
  const [selection, setSelection] = useState<MarkdownSelection | null>(null);
  const preview = useRef<HTMLDivElement>(null);
  const visible = markers.length > 0;

  useLayoutEffect(() => {
    const input = sourceRef.current;
    const overlay = preview.current;
    if (!input || !overlay || !visible) return;
    const syncSelection = () => {
      const active = document.activeElement === input;
      setSelection((old) => {
        if (!active) return null;
        const { selectionStart: start, selectionEnd: end } = input;
        return old?.start === start && old.end === end ? old : { start, end };
      });
    };
    const syncScroll = () => {
      overlay.scrollTop = input.scrollTop;
      overlay.scrollLeft = input.scrollLeft;
    };
    const resize = () => {
      overlay.style.width = `${input.clientWidth}px`;
      overlay.style.height = `${input.clientHeight}px`;
      syncScroll();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(input);
    resize();
    syncSelection();
    input.addEventListener("scroll", syncScroll);
    input.addEventListener("selectionchange", syncSelection);
    input.addEventListener("focus", syncSelection);
    input.addEventListener("blur", syncSelection);
    return () => {
      observer.disconnect();
      input.removeEventListener("scroll", syncScroll);
      input.removeEventListener("selectionchange", syncSelection);
      input.removeEventListener("focus", syncSelection);
      input.removeEventListener("blur", syncSelection);
    };
  }, [sourceRef, visible]);

  if (!visible) return null;
  let offset = 0;
  return (
    <div ref={preview} className="ws-task-source-preview">
      {markers.map(({ start, end, line, lineStart, column, task }) => {
        const before = source.slice(offset, start);
        offset = end;
        const reveal =
          selection &&
          selection.start < end &&
          (selection.start === selection.end ? selection.end >= start : selection.end > start);
        return (
          <Fragment key={start}>
            <span aria-hidden="true">{before}</span>
            <span className={reveal ? undefined : "ws-task-source-mask"}>
              <span aria-hidden="true">{source.slice(start, end)}</span>
              {!reveal && (
                <span className="ws-task-source-checkbox" data-task-status={task.status}>
                  <input
                    type="checkbox"
                    aria-label={task.text.trim() || "Untitled checklist item"}
                    aria-checked={task.status === "removed" ? "mixed" : task.checked}
                    checked={task.checked}
                    tabIndex={-1}
                    onMouseDown={(event) => event.preventDefault()}
                    onChange={() => {
                      const updated = setMarkdownTaskStatus(
                        line,
                        task.status === "unchecked" ? "complete" : "unchecked",
                        column,
                      );
                      const next = applyTextareaEdit(
                        content,
                        source.slice(0, lineStart) +
                          updated +
                          source.slice(lineStart + line.length),
                      );
                      const cursor = markdownSourcePosition(next, end);
                      onChange(next, { start: cursor, end: cursor });
                    }}
                  />
                  <span aria-hidden="true">
                    {task.status === "complete" ? "✓" : task.status === "removed" ? "−" : ""}
                  </span>
                </span>
              )}
            </span>
          </Fragment>
        );
      })}
      <span aria-hidden="true">{source.slice(offset)}</span>
    </div>
  );
}
