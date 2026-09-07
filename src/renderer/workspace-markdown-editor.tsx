/** biome-ignore-all lint/suspicious/noArrayIndexKey: Markdown table cells are identified by stable source row and column positions. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  isMarkdownTableDelimiter,
  markdownTableCells,
  parseMarkdownTaskLine,
  removeMarkdownLine,
  replaceMarkdownLine,
  setMarkdownTaskChecked,
  splitMarkdownLine,
  writeMarkdownTableRow,
} from "./workspace-view-model";

interface PendingFocus {
  line: number;
  offset: number;
}

const caretAtStart = (element: HTMLTextAreaElement) =>
  element.selectionStart === 0 && element.selectionEnd === 0;

export function WorkspaceMarkdownEditor({
  content,
  onChange,
  onEmbed,
  disabled = false,
}: {
  content: string;
  onChange: (content: string) => void;
  onEmbed?: (target: string) => ReactNode;
  disabled?: boolean;
}) {
  const lines = content.split(/\r?\n/);
  const [revealedTaskLine, setRevealedTaskLine] = useState<number | null>(null);
  const pendingFocus = useRef<PendingFocus | null>(null);
  const lineInputs = useRef(new Map<number, HTMLTextAreaElement>());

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
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex] ?? "";
    const task = parseMarkdownTaskLine(line);
    if (task) {
      if (revealedTaskLine === lineIndex) {
        blocks.push(
          <div className="ws-view-source-task" key={lineIndex}>
            {editableLine(lineIndex, line, "", "ws-view-line ws-view-task-source", () => {
              if (parseMarkdownTaskLine(line)) setRevealedTaskLine(null);
            })}
          </div>,
        );
      } else {
        blocks.push(
          <label className="ws-checkline ws-view-checkline" key={lineIndex}>
            <input
              type="checkbox"
              checked={task.checked}
              disabled={disabled}
              onChange={(event) =>
                updateLine(lineIndex, setMarkdownTaskChecked(line, event.target.checked))
              }
            />
            <textarea
              ref={bindLineInput(lineIndex)}
              className="ws-view-line"
              rows={1}
              value={task.text}
              aria-label={`Edit task on line ${lineIndex + 1}`}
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
          </label>,
        );
      }
      continue;
    }

    const embed = /^!\[\[([^\]\n]{1,500})\]\]$/.exec(line.trim());
    if (embed && onEmbed) {
      blocks.push(
        <div className="ws-view-embed" key={lineIndex}>
          {onEmbed(embed[1]?.split("|")[0] ?? "")}
        </div>,
      );
      continue;
    }

    if (line.includes("|") && isMarkdownTableDelimiter(lines[lineIndex + 1] ?? "")) {
      const rowIndexes = [lineIndex];
      const headerRowIndex = lineIndex;
      lineIndex++;
      while (lineIndex + 1 < lines.length && (lines[lineIndex + 1] ?? "").includes("|"))
        rowIndexes.push(++lineIndex);
      blocks.push(
        <div className="ws-markdown-table ws-view-table" key={rowIndexes[0]}>
          <table>
            <thead>
              <tr>
                {markdownTableCells(lines[headerRowIndex] ?? "").map((cell, column) => (
                  <th key={column}>
                    <textarea
                      rows={1}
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
      );
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const quote = /^(>\s?)(.*)$/.exec(line);
    const list = /^(\s*(?:[-*]|\d+\.)\s+)(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 1;
      blocks.push(
        <div className={`ws-view-heading ws-view-heading-${level}`} key={lineIndex}>
          {editableLine(lineIndex, heading[2] ?? "", `${heading[1]} `)}
        </div>,
      );
    } else if (quote) {
      blocks.push(
        <blockquote className="ws-view-quote" key={lineIndex}>
          {editableLine(lineIndex, quote[2] ?? "", quote[1] ?? "> ")}
        </blockquote>,
      );
    } else if (list) {
      blocks.push(
        <div className="ws-view-listline" key={lineIndex}>
          <span aria-hidden="true">•</span>
          {editableLine(lineIndex, list[2] ?? "", list[1] ?? "- ")}
        </div>,
      );
    } else {
      blocks.push(<div key={lineIndex}>{editableLine(lineIndex, line)}</div>);
    }
  }

  return (
    <article className="ws-markdown ws-markdown-editor" data-markdown-view-editor>
      {blocks}
    </article>
  );
}
