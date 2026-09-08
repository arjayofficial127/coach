/** biome-ignore-all lint/suspicious/noArrayIndexKey: Markdown table cells are identified by stable source row and column positions. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "./icon";
import {
  type MarkdownSelection,
  markdownDisplayPosition,
  markdownOffset,
  markdownTableCellSource,
} from "./markdown-command-target";
import { WorkspaceTaskControl } from "./workspace-task-control";
import {
  insertMarkdownBlock,
  isMarkdownTableDelimiter,
  markdownBlockSource,
  markdownTableCells,
  moveMarkdownBlock,
  parseMarkdownTaskLine,
  removeMarkdownBlock,
  removeMarkdownLine,
  replaceMarkdownLine,
  setMarkdownTaskPriority,
  setMarkdownTaskStatus,
  splitMarkdownLine,
  writeMarkdownTableRow,
} from "./workspace-view-model";

interface PendingFocus {
  line: number;
  offset: number;
}

interface BlockRange {
  start: number;
  end: number;
}

const caretAtStart = (element: HTMLTextAreaElement) =>
  element.selectionStart === 0 && element.selectionEnd === 0;

export function WorkspaceMarkdownEditor({
  content,
  onChange,
  onEmbed,
  disabled = false,
  commandSelection,
  onInsertBlock,
}: {
  content: string;
  onChange: (content: string) => void;
  onEmbed?: (target: string) => ReactNode;
  disabled?: boolean;
  commandSelection?: MarkdownSelection & { version: number };
  onInsertBlock?: (offset: number, point: { left: number; top: number }) => void;
}) {
  const lines = content.split(/\r?\n/);
  const [revealedTaskLine, setRevealedTaskLine] = useState<number | null>(null);
  const [hoveredBlock, setHoveredBlock] = useState<BlockRange | null>(null);
  const [dropTarget, setDropTarget] = useState<
    (BlockRange & { placement: "before" | "after" }) | null
  >(null);
  const pendingFocus = useRef<PendingFocus | null>(null);
  const lineInputs = useRef(new Map<number, HTMLTextAreaElement>());
  const hoveredBlockRef = useRef<BlockRange | null>(null);
  const editorRef = useRef<HTMLElement | null>(null);
  const draggedBlockRef = useRef<{
    block: BlockRange;
    pointerId: number;
    y: number;
    content: string;
    moved: boolean;
  } | null>(null);
  const blockClipboard = useRef("");

  useEffect(() => {
    if (!commandSelection) return;
    const inputs = Array.from(
      editorRef.current?.querySelectorAll<HTMLTextAreaElement>("textarea[data-md-start]") ?? [],
    );
    const target =
      inputs.find((input) => {
        const start = Number(input.dataset.mdStart);
        return (
          commandSelection.start >= start &&
          commandSelection.start <= start + (input.dataset.mdSource ?? input.value).length
        );
      }) ??
      inputs.find((input) => Number(input.dataset.mdStart) >= commandSelection.start) ??
      inputs.at(-1);
    if (!target) return;
    const start = Number(target.dataset.mdStart);
    target.focus();
    target.setSelectionRange(
      markdownDisplayPosition(
        target.dataset.mdSource ?? target.value,
        commandSelection.start - start,
        target.dataset.mdCell === "true",
      ),
      markdownDisplayPosition(
        target.dataset.mdSource ?? target.value,
        commandSelection.end - start,
        target.dataset.mdCell === "true",
      ),
    );
  }, [commandSelection]);

  const hoverBlock = (block: BlockRange | null) => {
    hoveredBlockRef.current = block;
    setHoveredBlock(block);
  };

  useEffect(() => {
    const cutHoveredBlock = (event: KeyboardEvent) => {
      if (
        disabled ||
        event.key.toLowerCase() !== "x" ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey
      )
        return;
      const block = hoveredBlockRef.current;
      if (!block || !navigator.clipboard?.writeText) return;
      const target = event.target;
      const targetBlock =
        target instanceof Element ? target.closest<HTMLElement>("[data-block-start]") : null;
      if (
        target instanceof HTMLTextAreaElement &&
        target.selectionStart !== target.selectionEnd &&
        Number(targetBlock?.dataset.blockStart) === block.start
      )
        return;
      event.preventDefault();
      const source = markdownBlockSource(content, block.start, block.end);
      void navigator.clipboard
        .writeText(source)
        .then(() => {
          blockClipboard.current = source;
          const next = removeMarkdownBlock(content, block.start, block.end);
          pendingFocus.current = {
            line: Math.min(block.start, Math.max(0, next.split(/\r?\n/).length - 1)),
            offset: 0,
          };
          hoveredBlockRef.current = null;
          setHoveredBlock(null);
          onChange(next);
        })
        .catch(() => undefined);
    };
    const pasteHoveredBlock = (event: ClipboardEvent) => {
      if (disabled || !blockClipboard.current) return;
      const targetBlock =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-block-start]")
          : null;
      const block =
        hoveredBlockRef.current ??
        (targetBlock
          ? {
              start: Number(targetBlock.dataset.blockStart),
              end: Number(targetBlock.dataset.blockEnd),
            }
          : null);
      const pasted = event.clipboardData?.getData("text/plain") ?? "";
      if (
        !block ||
        pasted.replaceAll("\r\n", "\n") !== blockClipboard.current.replaceAll("\r\n", "\n")
      )
        return;
      event.preventDefault();
      const result = insertMarkdownBlock(content, block.start, blockClipboard.current);
      pendingFocus.current = { line: result.line, offset: Number.MAX_SAFE_INTEGER };
      onChange(result.content);
    };
    document.addEventListener("keydown", cutHoveredBlock);
    document.addEventListener("paste", pasteHoveredBlock);
    return () => {
      document.removeEventListener("keydown", cutHoveredBlock);
      document.removeEventListener("paste", pasteHoveredBlock);
    };
  }, [content, disabled, onChange]);

  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    pendingFocus.current = null;
    const input = lineInputs.current.get(pending.line);
    if (!input) return;
    input.focus();
    const offset = Math.min(pending.offset, input.value.length);
    input.setSelectionRange(offset, offset);
  });

  const bindLineInput = (line: number) => (node: HTMLTextAreaElement | null) => {
    if (node) lineInputs.current.set(line, node);
    else lineInputs.current.delete(line);
  };
  const updateLine = (line: number, value: string, focusOffset?: number) => {
    if (focusOffset !== undefined) pendingFocus.current = { line, offset: focusOffset };
    onChange(replaceMarkdownLine(content, line, value));
  };
  const editableLine = (
    line: number,
    value: string,
    sourcePrefix = "",
    className = "ws-view-line",
    onBlur?: () => void,
  ) => (
    <textarea
      ref={bindLineInput(line)}
      data-md-start={markdownOffset(content, line) + sourcePrefix.length}
      className={className}
      rows={1}
      value={value}
      disabled={disabled}
      aria-label={`Edit line ${line + 1}`}
      onBlur={onBlur}
      onKeyDown={(event) => {
        if (
          event.key === "Enter" &&
          !event.shiftKey &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey
        ) {
          event.preventDefault();
          pendingFocus.current = { line: line + 1, offset: 0 };
          onChange(
            splitMarkdownLine(
              content,
              line,
              value,
              event.currentTarget.selectionStart,
              event.currentTarget.selectionEnd,
              sourcePrefix,
            ),
          );
          return;
        }
        if (
          event.key !== "Backspace" ||
          value.length > 0 ||
          line === 0 ||
          !caretAtStart(event.currentTarget)
        )
          return;
        event.preventDefault();
        pendingFocus.current = { line: line - 1, offset: Number.MAX_SAFE_INTEGER };
        onChange(removeMarkdownLine(content, line));
      }}
      onChange={(event) => {
        const next = event.target.value;
        const source = `${sourcePrefix}${next}`;
        const task = parseMarkdownTaskLine(source);
        if (task && !parseMarkdownTaskLine(lines[line] ?? ""))
          pendingFocus.current = { line, offset: task.text.length };
        updateLine(line, source);
      }}
    />
  );

  const blocks: ReactNode[] = [];
  const pointerTarget = (y: number) => {
    const rows = Array.from(editorRef.current?.children ?? []).filter(
      (node): node is HTMLElement =>
        node instanceof HTMLElement && node.hasAttribute("data-block-start"),
    );
    const row = rows.find((node) => y < node.getBoundingClientRect().bottom) ?? rows.at(-1);
    if (!row) return null;
    const bounds = row.getBoundingClientRect();
    return {
      start: Number(row.dataset.blockStart),
      end: Number(row.dataset.blockEnd),
      placement: y < bounds.top + bounds.height / 2 ? ("before" as const) : ("after" as const),
    };
  };
  const cancelMove = () => {
    draggedBlockRef.current = null;
    setDropTarget(null);
  };
  const appendBlock = (child: ReactNode, start: number, end = start) => {
    const block = { start, end };
    const target = dropTarget?.start === start ? dropTarget : null;
    blocks.push(
      <fieldset
        className="ws-view-block"
        key={`block-${start}`}
        aria-label={`Row ${start + 1}`}
        data-block-start={start}
        data-block-end={end}
        data-block-hovered={hoveredBlock?.start === start ? "true" : undefined}
        data-drop-placement={target?.placement}
        onPointerEnter={() => hoverBlock(block)}
        onPointerLeave={() => hoverBlock(null)}
      >
        <button
          type="button"
          className="ws-view-drag-handle"
          draggable={false}
          data-action-popover="none"
          disabled={disabled}
          aria-label={`Move row ${start + 1}`}
          onPointerDown={(event) => {
            if (disabled || event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
            draggedBlockRef.current = {
              block,
              pointerId: event.pointerId,
              y: event.clientY,
              content,
              moved: false,
            };
          }}
          onPointerMove={(event) => {
            const drag = draggedBlockRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            if (Math.abs(event.clientY - drag.y) >= 4) drag.moved = true;
            if (drag.moved) setDropTarget(pointerTarget(event.clientY));
          }}
          onPointerUp={(event) => {
            const drag = draggedBlockRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            const destination = pointerTarget(event.clientY);
            cancelMove();
            event.currentTarget.releasePointerCapture(event.pointerId);
            if (!drag.moved || !destination || disabled || drag.content !== content) return;
            const result = moveMarkdownBlock(
              content,
              drag.block.start,
              drag.block.end,
              destination.start,
              destination.end,
              destination.placement,
            );
            if (result.content === content) return;
            pendingFocus.current = { line: result.line, offset: Number.MAX_SAFE_INTEGER };
            onChange(result.content);
          }}
          onPointerCancel={cancelMove}
          onLostPointerCapture={cancelMove}
          onKeyDown={(event) => {
            if (event.key === "Escape") cancelMove();
          }}
        >
          <Icon name="move" />
        </button>
        {onInsertBlock && (
          <button
            type="button"
            className="ws-command-view-plus"
            disabled={disabled}
            aria-label={`Insert block at row ${start + 1}`}
            data-action-popover="none"
            onClick={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              onInsertBlock(markdownOffset(content, start), {
                left: bounds.right,
                top: bounds.top,
              });
            }}
          >
            <Icon name="plus" />
          </button>
        )}
        <div className="ws-view-block-content">{child}</div>
      </fieldset>,
    );
  };
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex] ?? "";
    const fence = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      const first = lineIndex;
      const marker = fence[1] ?? "```";
      let last = first + 1;
      while (
        last < lines.length &&
        !new RegExp(`^\\s{0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[last] ?? "")
      )
        last++;
      const start = markdownOffset(content, first + 1);
      const end = last < lines.length ? markdownOffset(content, last) : content.length;
      const raw = content.slice(start, end);
      appendBlock(
        <div className="ws-view-fenced-code">
          <small>{fence[2]?.trim() || "Code"}</small>
          <textarea
            className="ws-view-line"
            data-md-start={start}
            data-md-source={raw}
            rows={Math.max(2, last - first - 1)}
            value={raw}
            disabled={disabled}
            aria-label={`Edit code on line ${first + 1}`}
            onChange={(event) => {
              const ending = content.includes("\r\n") ? "\r\n" : "\n";
              let value = event.target.value.replace(/\r?\n/g, ending);
              if (last < lines.length && value && !value.endsWith("\n")) value += ending;
              onChange(content.slice(0, start) + value + content.slice(end));
            }}
          />
        </div>,
        first,
        Math.min(last, lines.length - 1),
      );
      lineIndex = Math.min(last, lines.length - 1);
      continue;
    }
    const task = parseMarkdownTaskLine(line);
    if (task) {
      if (revealedTaskLine === lineIndex) {
        appendBlock(
          <div className="ws-view-source-task" key={lineIndex}>
            {editableLine(lineIndex, line, "", "ws-view-line ws-view-task-source", () => {
              if (parseMarkdownTaskLine(line)) setRevealedTaskLine(null);
            })}
          </div>,
          lineIndex,
        );
      } else {
        appendBlock(
          <div
            className="ws-checkline ws-view-checkline"
            data-action-popover="none"
            data-task-status={task.status}
            data-task-priority={task.priority ? "true" : undefined}
            key={lineIndex}
          >
            <WorkspaceTaskControl
              status={task.status}
              priority={task.priority}
              disabled={disabled}
              onStatusChange={(status) =>
                updateLine(lineIndex, setMarkdownTaskStatus(line, status))
              }
              onPriorityChange={(priority) =>
                updateLine(lineIndex, setMarkdownTaskPriority(line, priority))
              }
            />
            <textarea
              ref={bindLineInput(lineIndex)}
              data-md-start={markdownOffset(content, lineIndex) + task.prefix.length}
              className="ws-view-line"
              rows={1}
              value={task.text}
              aria-label={`Edit task on line ${lineIndex + 1}`}
              disabled={disabled}
              onChange={(event) => updateLine(lineIndex, `${task.prefix}${event.target.value}`)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.altKey &&
                  !event.ctrlKey &&
                  !event.metaKey
                ) {
                  event.preventDefault();
                  pendingFocus.current = { line: lineIndex + 1, offset: 0 };
                  onChange(
                    splitMarkdownLine(
                      content,
                      lineIndex,
                      task.text,
                      event.currentTarget.selectionStart,
                      event.currentTarget.selectionEnd,
                      task.prefix,
                    ),
                  );
                  return;
                }
                if (event.key !== "ArrowLeft" || !caretAtStart(event.currentTarget)) return;
                event.preventDefault();
                pendingFocus.current = { line: lineIndex, offset: task.prefix.length };
                setRevealedTaskLine(lineIndex);
              }}
            />
          </div>,
          lineIndex,
        );
      }
      continue;
    }

    const embed = /^!\[\[([^\]\n]{1,500})\]\]$/.exec(line.trim());
    if (embed && onEmbed) {
      appendBlock(
        <div className="ws-view-embed" key={lineIndex}>
          {onEmbed(embed[1]?.split("|")[0] ?? "")}
        </div>,
        lineIndex,
      );
      continue;
    }

    if (line.includes("|") && isMarkdownTableDelimiter(lines[lineIndex + 1] ?? "")) {
      const rowIndexes = [lineIndex];
      const headerRowIndex = lineIndex;
      lineIndex++;
      while (lineIndex + 1 < lines.length && (lines[lineIndex + 1] ?? "").includes("|"))
        rowIndexes.push(++lineIndex);
      appendBlock(
        <div className="ws-markdown-table ws-view-table" key={rowIndexes[0]}>
          <table>
            <thead>
              <tr>
                {markdownTableCells(lines[headerRowIndex] ?? "").map((cell, column) => (
                  <th key={column}>
                    <textarea
                      rows={1}
                      data-md-start={
                        markdownOffset(content, headerRowIndex) +
                        markdownTableCellSource(lines[headerRowIndex] ?? "", column).offset
                      }
                      data-md-source={
                        markdownTableCellSource(lines[headerRowIndex] ?? "", column).source
                      }
                      data-md-cell="true"
                      value={cell}
                      disabled={disabled}
                      aria-label={`Edit table heading ${column + 1}`}
                      onChange={(event) => {
                        const cells = markdownTableCells(lines[headerRowIndex] ?? "");
                        cells[column] = event.target.value;
                        updateLine(headerRowIndex, writeMarkdownTableRow(cells));
                      }}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rowIndexes.slice(1).map((rowIndex) => (
                <tr key={rowIndex}>
                  {markdownTableCells(lines[rowIndex] ?? "").map((cell, column) => (
                    <td key={column}>
                      <textarea
                        rows={1}
                        data-md-start={
                          markdownOffset(content, rowIndex) +
                          markdownTableCellSource(lines[rowIndex] ?? "", column).offset
                        }
                        data-md-source={
                          markdownTableCellSource(lines[rowIndex] ?? "", column).source
                        }
                        data-md-cell="true"
                        value={cell}
                        disabled={disabled}
                        aria-label={`Edit table row ${rowIndex + 1}, column ${column + 1}`}
                        onChange={(event) => {
                          const cells = markdownTableCells(lines[rowIndex] ?? "");
                          cells[column] = event.target.value;
                          updateLine(rowIndex, writeMarkdownTableRow(cells));
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
        headerRowIndex,
        lineIndex,
      );
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const quote = /^(>\s?)(.*)$/.exec(line);
    const list = /^(\s*(?:[-*]|\d+\.)\s+)(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 1;
      appendBlock(
        <div className={`ws-view-heading ws-view-heading-${level}`} key={lineIndex}>
          {editableLine(lineIndex, heading[2] ?? "", `${heading[1]} `)}
        </div>,
        lineIndex,
      );
    } else if (quote) {
      appendBlock(
        <blockquote className="ws-view-quote" key={lineIndex}>
          {editableLine(lineIndex, quote[2] ?? "", quote[1] ?? "> ")}
        </blockquote>,
        lineIndex,
      );
    } else if (list) {
      appendBlock(
        <div className="ws-view-listline" key={lineIndex}>
          <span aria-hidden="true">•</span>
          {editableLine(lineIndex, list[2] ?? "", list[1] ?? "- ")}
        </div>,
        lineIndex,
      );
    } else {
      appendBlock(<div key={lineIndex}>{editableLine(lineIndex, line)}</div>, lineIndex);
    }
  }

  return (
    <article ref={editorRef} className="ws-markdown ws-markdown-editor" data-markdown-view-editor>
      {blocks}
    </article>
  );
}
