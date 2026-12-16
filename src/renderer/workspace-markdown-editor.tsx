/** biome-ignore-all lint/suspicious/noArrayIndexKey: Markdown table cells are identified by stable source row and column positions. */
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Icon } from "./icon";
import {
  type MarkdownSelection,
  markdownCaretRect,
  markdownDisplayPosition,
  markdownTableCellSource,
} from "./markdown-command-target";
import { applyTextareaEdit } from "./markdown-source-edit";
import { WorkspaceMarkdownInput } from "./workspace-markdown-input";
import { type MarkdownEditorRow, renderMarkdownStructure } from "./workspace-markdown-structure";
import { type MarkdownInlineActions, parseWorkspaceMarkdown } from "./workspace-markdown-syntax";
import { WorkspaceMarkdownTable } from "./workspace-markdown-table";
import { WorkspaceTaskControl, WorkspaceTaskPreview } from "./workspace-task-control";
import {
  continueMarkdownTask,
  insertMarkdownBlock,
  markdownBlockSource,
  markdownLineEnding,
  markdownTableCells,
  moveMarkdownBlock,
  nextMarkdownListPrefix,
  parseMarkdownTaskLine,
  removeMarkdownBlock,
  removeMarkdownLine,
  replaceMarkdownLine,
  replaceMarkdownTableCell,
  setMarkdownTaskPriority,
  setMarkdownTaskStatus,
  splitMarkdownLine,
  writeMarkdownTaskText,
} from "./workspace-view-model";

interface PendingFocus {
  line: number;
  offset: number;
  ifFocusLost?: boolean;
}

interface BlockRange {
  start: number;
  end: number;
}

const caretAtStart = (element: HTMLTextAreaElement) =>
  element.selectionStart === 0 && element.selectionEnd === 0;

function tableAmount(value: string): string | null {
  const text = value.trim().replace(/^[*_`]+|[*_`]+$/g, "");
  const prefixedCurrency =
    /^[+−-]?(?:(?:[A-Z]{2,3}\s*)?\p{Sc}\s*|[A-Z]{3}\s+)\d[\d.,\s]*(?:\/\s*[\p{L}\d-]+)?$/u;
  const suffixedCurrency = /^[+−-]?\d[\d.,\s]*(?:\p{Sc}|[A-Z]{3})(?:\s*\/\s*[\p{L}\d-]+)?$/u;
  const number = /^[+−-]?\d[\d.,\u00a0\u202f]*%?$/;
  return prefixedCurrency.test(text) || suffixedCurrency.test(text) || number.test(text)
    ? text
    : null;
}

function tableColumns(rows: string[][]) {
  const count = rows.reduce((maximum, row) => Math.max(maximum, row.length), 0);
  const stats = Array.from({ length: count }, (_, column) => {
    let amount = 0;
    let prose = 0;
    for (let row = 1; row < rows.length; row++) {
      const value = rows[row]?.[column] ?? "";
      const numeric = tableAmount(value);
      if (numeric) amount = Math.max(amount, numeric.length);
      else prose = Math.max(prose, value.length);
    }
    return { amount, prose };
  });
  let flexible = count - 1;
  for (let column = 1; column < count; column += 1) {
    if ((stats[column]?.prose ?? 0) > (stats[flexible]?.prose ?? 0)) flexible = column;
  }
  const widths = stats.map(({ amount, prose }, column) =>
    Math.max(
      column === 0 ? 18 : 13,
      column === flexible && prose > 27 ? 34 : Math.min(22, prose + 4),
      amount ? amount + 4 : 0,
    ),
  );
  return { widths, flexible, minimum: widths.reduce((total, width) => total + width, 0) };
}

export function WorkspaceMarkdownEditor({
  content,
  onChange,
  onEmbed,
  disabled: inputDisabled = false,
  previewOnly = false,
  commandSelection,
  onInsertBlock,
  onLink,
  renderAsset,
  hiddenViewLines,
  preparedSyntax,
}: MarkdownInlineActions & {
  content: string;
  onChange: (content: string) => void;
  onEmbed?: (target: string) => ReactNode;
  disabled?: boolean;
  previewOnly?: boolean;
  hiddenViewLines?: ReadonlySet<number>;
  preparedSyntax?: ReturnType<typeof parseWorkspaceMarkdown>;
  commandSelection?: MarkdownSelection & { version: number };
  onInsertBlock?: (offset: number, point: { left: number; top: number }) => void;
}) {
  const disabled = inputDisabled || previewOnly;
  const { lines, offsets, syntax } = useMemo(
    () => ({
      lines: content.split(/\r?\n/),
      offsets: [0, ...Array.from(content.matchAll(/\n/g), (match) => match.index + 1)],
      syntax: preparedSyntax ?? parseWorkspaceMarkdown(content),
    }),
    [content, preparedSyntax],
  );
  const sourceOffset = (line: number) => offsets[line] ?? content.length;
  const renderInline = (line: number, start: number, end: number) =>
    syntax.renderLine(line, sourceOffset(line) + start, sourceOffset(line) + end, {
      onLink,
      renderAsset,
      onFootnote: jumpToFootnote,
    });
  const [revealedTaskLine, setRevealedTaskLine] = useState<number | null>(null);
  const [hoveredBlock, setHoveredBlock] = useState<BlockRange | null>(null);
  const [dropTarget, setDropTarget] = useState<
    (BlockRange & { placement: "before" | "after" }) | null
  >(null);
  const pendingFocus = useRef<PendingFocus | null>(null);
  const pendingMove = useRef<number | null>(null);
  const preferredColumn = useRef<number | null>(null);
  const lineInputs = useRef(new Map<number, HTMLTextAreaElement>());
  const hoveredBlockRef = useRef<BlockRange | null>(null);
  const editorRef = useRef<HTMLElement | null>(null);
  const footnoteOrigins = useRef(new Map<string, number>());
  const focusFootnoteTarget = (target?: HTMLElement) => {
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  };
  const jumpToFootnote = (identifier: string, offset: number) => {
    const definitions = editorRef.current?.querySelectorAll<HTMLElement>(
      "[data-md-footnote-definition]",
    );
    const target = Array.from(definitions ?? []).find(
      (element) => element.dataset.mdFootnoteDefinition === identifier,
    );
    if (!target) return;
    footnoteOrigins.current.set(identifier, offset);
    focusFootnoteTarget(target);
  };
  const jumpBackToFootnote = (identifier: string) => {
    const references = editorRef.current?.querySelectorAll<HTMLElement>(
      "[data-md-footnote-reference]",
    );
    const candidates = Array.from(references ?? []).filter(
      (element) => element.dataset.mdFootnoteReference === identifier,
    );
    const offset = footnoteOrigins.current.get(identifier);
    focusFootnoteTarget(
      candidates.find((element) => Number(element.dataset.mdFootnoteOffset) === offset) ??
        candidates[0],
    );
  };
  const draggedBlockRef = useRef<{
    block: BlockRange;
    pointerId: number;
    y: number;
    content: string;
    moved: boolean;
  } | null>(null);
  const blockClipboard = useRef("");

  useLayoutEffect(() => {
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

  useLayoutEffect(() => {
    const moved = pendingMove.current;
    if (moved === null) return;
    pendingMove.current = null;
    editorRef.current
      ?.querySelector<HTMLElement>(`[data-block-start="${moved}"] > .ws-view-drag-handle`)
      ?.focus();
  });

  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    pendingFocus.current = null;
    const input = lineInputs.current.get(pending.line);
    if (!input) return;
    if (pending.ifFocusLost && document.activeElement === input) return;
    input.focus();
    const offset = Math.min(pending.offset, input.value.length);
    input.setSelectionRange(offset, offset);
  });

  const navigate = (event: ReactKeyboardEvent<HTMLElement>) => {
    const input = event.target;
    const key = event.key;
    const vertical = key === "ArrowUp" || key === "ArrowDown";
    if (!vertical) preferredColumn.current = null;
    if (
      disabled ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      !(input instanceof HTMLTextAreaElement) ||
      input.selectionStart !== input.selectionEnd
    )
      return;
    if (!vertical && key !== "ArrowLeft" && key !== "ArrowRight") return;

    const direction = key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1;
    const position = input.selectionStart;
    const edge = direction < 0 ? 0 : input.value.length;
    if (
      position !== edge &&
      (!vertical ||
        Math.abs(markdownCaretRect(input, position).top - markdownCaretRect(input, edge).top) > 1)
    )
      return;

    const fields = Array.from(
      event.currentTarget.querySelectorAll<HTMLTextAreaElement>("textarea[data-md-start]:enabled"),
    );
    const index = fields.indexOf(input);
    if (index < 0) return;
    let target = fields[index + direction];
    if (vertical && input.dataset.mdCell === "true") {
      const cell = input.closest("th, td");
      const row = cell?.closest("tr");
      const table = row?.closest("table");
      if (cell && row && table) {
        const column = Array.from(row.cells).indexOf(cell as HTMLTableCellElement);
        const neighbor = table.rows[row.rowIndex + direction];
        const sameColumn =
          neighbor?.cells[column]?.querySelector<HTMLTextAreaElement>("textarea:enabled");
        if (sameColumn) target = sameColumn;
        else {
          const block = input.closest("[data-block-start]");
          const outside =
            direction < 0 ? fields.slice(0, index).reverse() : fields.slice(index + 1);
          target = outside.find((candidate) => !block?.contains(candidate));
        }
      }
    }
    if (!target) return;
    event.preventDefault();
    target.focus();
    let offset = direction < 0 ? target.value.length : 0;
    if (vertical) {
      const lineStart = position ? input.value.lastIndexOf("\n", position - 1) + 1 : 0;
      preferredColumn.current ??= position - lineStart;
      const targetStart = direction < 0 ? target.value.lastIndexOf("\n") + 1 : 0;
      const targetEnd = direction < 0 ? target.value.length : target.value.indexOf("\n");
      offset = Math.min(
        targetStart + preferredColumn.current,
        targetEnd < 0 ? target.value.length : targetEnd,
      );
    }
    target.setSelectionRange(offset, offset);
  };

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
    {
      className,
      onBlur,
      previewStart = 0,
      preview,
      lastLine = line,
      multiline = false,
      label,
      taskOffset = 0,
      listPrefix,
    }: {
      className?: string;
      onBlur?: () => void;
      previewStart?: number;
      preview?: ReactNode;
      lastLine?: number;
      multiline?: boolean;
      label?: string;
      taskOffset?: number;
      listPrefix?: string;
    } = {},
  ) => (
    <WorkspaceMarkdownInput
      previewOnly={previewOnly}
      bind={bindLineInput(line)}
      start={sourceOffset(line)}
      source={value}
      preview={preview ?? renderInline(line, previewStart, value.length)}
      className={className}
      value={value}
      disabled={disabled}
      aria-label={label ?? `Edit line ${line + 1}`}
      onBlur={onBlur}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || multiline || lastLine !== line) return;
        if (
          listPrefix &&
          !value.slice(listPrefix.length).trim() &&
          event.currentTarget.selectionStart === event.currentTarget.selectionEnd &&
          ((event.key === "Enter" &&
            !event.shiftKey &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey) ||
            (event.key === "Backspace" && event.currentTarget.selectionStart === listPrefix.length))
        ) {
          event.preventDefault();
          const prefix = value.slice(0, taskOffset);
          updateLine(line, prefix, prefix.length);
          return;
        }
        if (
          event.key === "Enter" &&
          !event.shiftKey &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey
        ) {
          event.preventDefault();
          const { selectionStart, selectionEnd } = event.currentTarget;
          if (listPrefix && selectionStart >= listPrefix.length) {
            const next = nextMarkdownListPrefix(listPrefix, taskOffset);
            pendingFocus.current = { line: line + 1, offset: next.length };
            onChange(
              replaceMarkdownLine(
                content,
                line,
                `${value.slice(0, selectionStart)}
${next}${value.slice(selectionEnd)}`,
              ),
            );
            return;
          }
          pendingFocus.current = { line: line + 1, offset: 0 };
          onChange(
            splitMarkdownLine(
              content,
              line,
              value,
              event.currentTarget.selectionStart,
              event.currentTarget.selectionEnd,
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
        const entered = event.target.value;
        const shortcut =
          !multiline &&
          lastLine === line &&
          entered === `${lines[line] ?? ""} ` &&
          /^(\[\]|\[ \]|\[x\]) $/i.exec(entered);
        const next = shortcut
          ? shortcut[1]?.toLowerCase() === "[x]"
            ? "- [x] "
            : "- [ ] "
          : entered;
        const task = !multiline && parseMarkdownTaskLine(next, taskOffset);
        if (task && !parseMarkdownTaskLine(lines[line] ?? "", taskOffset))
          pendingFocus.current = {
            line,
            offset: Math.max(0, event.currentTarget.selectionStart - task.prefix.length),
          };
        else
          pendingFocus.current = {
            line,
            offset: event.currentTarget.selectionStart,
            ifFocusLost: true,
          };
        onChange(replaceMarkdownLine(content, line, next, lastLine));
      }}
    />
  );

  const blocks: MarkdownEditorRow[] = [];
  const pointerTarget = (y: number) => {
    const rows = Array.from(
      editorRef.current?.querySelectorAll<HTMLElement>("[data-block-start]") ?? [],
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
    if (previewOnly) {
      blocks.push({
        containers: syntax.containers.get(start) ?? [],
        element: (
          <div className="ws-view-preview-block" key={start}>
            {child}
          </div>
        ),
      });
      return;
    }
    const block = { start, end };
    const target = dropTarget?.start === start ? dropTarget : null;
    const element = (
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
          aria-description="Use Up or Down to move this block."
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
            if (disabled || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
            const rows = Array.from(
              editorRef.current?.querySelectorAll<HTMLElement>("[data-block-start]") ?? [],
            );
            const index = rows.findIndex((row) => Number(row.dataset.blockStart) === start);
            const before = event.key === "ArrowUp";
            const neighbor = rows[index + (before ? -1 : 1)];
            if (index < 0 || !neighbor) return;
            event.preventDefault();
            const result = moveMarkdownBlock(
              content,
              start,
              end,
              Number(neighbor.dataset.blockStart),
              Number(neighbor.dataset.blockEnd),
              before ? "before" : "after",
            );
            if (result.content !== content) {
              pendingMove.current = result.line;
              onChange(result.content);
            }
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
              onInsertBlock(sourceOffset(start), {
                left: bounds.right,
                top: bounds.top,
              });
            }}
          >
            <Icon name="plus" />
          </button>
        )}
        <div className="ws-view-block-content">{child}</div>
      </fieldset>
    );
    blocks.push({ containers: syntax.containers.get(start) ?? [], element });
  };
  let renderLineCount = lines.length;
  if (previewOnly) {
    while (renderLineCount > 0 && !lines[renderLineCount - 1]?.trim()) renderLineCount--;
  }
  for (let lineIndex = 0; lineIndex < renderLineCount; lineIndex++) {
    if (hiddenViewLines?.has(lineIndex)) continue;
    const line = lines[lineIndex] ?? "";
    const containers = syntax.containers.get(lineIndex) ?? [];
    const listItem = containers
      .filter((container) => container.kind === "listItem" && container.startLine === lineIndex)
      .at(-1);
    const code = syntax.code.get(lineIndex);
    const fence = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence && code && !containers.length) {
      const first = lineIndex;
      const marker = fence[1] ?? "```";
      let last = first + 1;
      while (
        last < lines.length &&
        !new RegExp(`^\\s{0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[last] ?? "")
      )
        last++;
      const start = sourceOffset(first + 1);
      const end = sourceOffset(last);
      const raw = content.slice(start, end);
      appendBlock(
        <div className="ws-view-fenced-code">
          <small>{fence[2]?.trim() || "Code"}</small>
          {previewOnly ? (
            <pre className="ws-markdown-code-preview">
              <code>{raw}</code>
            </pre>
          ) : (
            <textarea
              className="ws-view-line"
              data-action-popover="none"
              data-md-start={start}
              data-md-source={raw}
              rows={Math.max(2, last - first - 1)}
              value={raw}
              disabled={disabled}
              aria-label={`Edit code on line ${first + 1}`}
              onChange={(event) => {
                const ending = markdownLineEnding(raw || content);
                let value = applyTextareaEdit(raw, event.target.value, ending);
                if (last < lines.length && value && !value.endsWith("\n")) value += ending;
                onChange(content.slice(0, start) + value + content.slice(end));
              }}
            />
          )}
        </div>,
        first,
        Math.min(last, lines.length - 1),
      );
      lineIndex = Math.min(last, lines.length - 1);
      continue;
    }
    if (code) {
      const raw = content.slice(
        sourceOffset(lineIndex),
        sourceOffset(code.endLine) + (lines[code.endLine]?.length ?? 0),
      );
      appendBlock(
        <div className="ws-view-fenced-code">
          <small>{code.language}</small>
          {editableLine(lineIndex, raw, {
            lastLine: code.endLine,
            multiline: true,
            label: `Edit code on line ${lineIndex + 1}`,
            preview: (
              <pre className="ws-markdown-code-preview">
                <code>{code.value}</code>
              </pre>
            ),
          })}
        </div>,
        lineIndex,
        code.endLine,
      );
      lineIndex = code.endLine;
      continue;
    }
    const taskOffset = listItem?.column ?? 0;
    const task = listItem && parseMarkdownTaskLine(line, taskOffset);
    if (task) {
      if (revealedTaskLine === lineIndex) {
        appendBlock(
          <div className="ws-view-source-task" key={lineIndex}>
            {editableLine(lineIndex, line, {
              className: "ws-view-line ws-view-task-source",
              onBlur: () => {
                if (parseMarkdownTaskLine(line, taskOffset)) setRevealedTaskLine(null);
              },
              taskOffset,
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
            {previewOnly ? (
              <WorkspaceTaskPreview status={task.status} priority={task.priority} />
            ) : (
              <WorkspaceTaskControl
                status={task.status}
                priority={task.priority}
                disabled={disabled}
                onStatusChange={(status) =>
                  updateLine(lineIndex, setMarkdownTaskStatus(line, status, taskOffset))
                }
                onPriorityChange={(priority) =>
                  updateLine(lineIndex, setMarkdownTaskPriority(line, priority, taskOffset))
                }
              />
            )}
            <WorkspaceMarkdownInput
              previewOnly={previewOnly}
              bind={bindLineInput(lineIndex)}
              start={sourceOffset(lineIndex) + task.prefix.length}
              source={task.text}
              preview={renderInline(lineIndex, task.prefix.length, line.length)}
              value={task.text}
              aria-label={`Edit task on line ${lineIndex + 1}`}
              disabled={disabled}
              onChange={(event) =>
                updateLine(lineIndex, writeMarkdownTaskText(task, event.target.value))
              }
              onPaste={(event) => {
                const pasted = event.clipboardData.getData("text/plain");
                if (!pasted.includes("\n") || event.clipboardData.getData("text/html")) return;
                event.preventDefault();
                const result = continueMarkdownTask(
                  content,
                  lineIndex,
                  task,
                  taskOffset,
                  event.currentTarget.selectionStart,
                  event.currentTarget.selectionEnd,
                  pasted,
                );
                pendingFocus.current = { line: result.line, offset: result.offset };
                onChange(result.content);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.altKey &&
                  !event.ctrlKey &&
                  !event.metaKey
                ) {
                  event.preventDefault();
                  const result = continueMarkdownTask(
                    content,
                    lineIndex,
                    task,
                    taskOffset,
                    event.currentTarget.selectionStart,
                    event.currentTarget.selectionEnd,
                  );
                  pendingFocus.current = { line: result.line, offset: result.offset };
                  onChange(result.content);
                  return;
                }
                if (!caretAtStart(event.currentTarget)) return;
                if (event.key === "Backspace" && !task.text.trim()) {
                  event.preventDefault();
                  updateLine(lineIndex, line.slice(0, taskOffset), taskOffset);
                  return;
                }
                if (event.key !== "ArrowLeft") return;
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

    const table = syntax.tables.get(lineIndex);
    if (table) {
      const rowIndexes = [lineIndex];
      const headerRowIndex = lineIndex;
      const rowSource = (rowIndex: number) =>
        (lines[rowIndex] ?? "").slice(table.rowColumns.get(rowIndex) ?? 0);
      const tableCell = (rowIndex: number, column: number, value: string, label: string) => {
        const row = rowSource(rowIndex);
        const columnStart = table.rowColumns.get(rowIndex) ?? 0;
        const { offset, source } = markdownTableCellSource(row, column);
        return (
          <WorkspaceMarkdownInput
            previewOnly={previewOnly}
            start={sourceOffset(rowIndex) + columnStart + offset}
            source={source}
            cell
            preview={renderInline(
              rowIndex,
              columnStart + offset,
              columnStart + offset + source.length,
            )}
            value={value}
            wrap={rowIndex !== headerRowIndex && tableAmount(value) ? "off" : undefined}
            disabled={disabled}
            aria-label={label}
            onChange={(event) =>
              updateLine(
                rowIndex,
                (lines[rowIndex] ?? "").slice(0, columnStart) +
                  replaceMarkdownTableCell(row, column, event.target.value),
              )
            }
          />
        );
      };
      lineIndex++;
      while (lineIndex < table.endLine) rowIndexes.push(++lineIndex);
      const rows = rowIndexes.map((rowIndex) => markdownTableCells(rowSource(rowIndex)));
      const { widths, flexible, minimum } = tableColumns(rows);
      appendBlock(
        <WorkspaceMarkdownTable minimumWidth={minimum}>
          <table>
            <colgroup>
              {widths.map((width, column) => (
                <col
                  key={column}
                  style={{ width: column === flexible ? undefined : `${width}ch` }}
                />
              ))}
            </colgroup>
            <thead>
              <tr>
                {(rows[0] ?? []).map((cell, column) => (
                  <th
                    key={column}
                    scope="col"
                    style={{ textAlign: table.align?.[column] ?? undefined }}
                  >
                    {tableCell(headerRowIndex, column, cell, `Edit table heading ${column + 1}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rowIndexes.slice(1).map((rowIndex, row) => (
                <tr key={rowIndex}>
                  {(rows[row + 1] ?? []).map((cell, column) => (
                    <td
                      key={column}
                      data-numeric={tableAmount(cell) ? "true" : undefined}
                      style={{ textAlign: table.align?.[column] ?? undefined }}
                    >
                      {tableCell(
                        rowIndex,
                        column,
                        cell,
                        `Edit table row ${rowIndex + 1}, column ${column + 1}`,
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </WorkspaceMarkdownTable>,
        headerRowIndex,
        lineIndex,
      );
      continue;
    }

    const heading = syntax.headings.get(lineIndex);
    const list = listItem && /^(?:[-*+]|\d{1,9}[.)])(?:[\t ]+|$)/.exec(line.slice(listItem.column));
    let previewStart = 0;
    for (const container of containers) {
      if (container.kind === "blockquote") {
        previewStart += /^[\t ]*>[\t ]?/.exec(line.slice(previewStart))?.[0].length ?? 0;
      }
      if (container.kind === "footnote" && container.startLine === lineIndex) {
        const marker = /^\[\^[^\]]+\]:[\t ]*/.exec(line.slice(container.column));
        if (marker) previewStart = container.column + marker[0].length;
      }
    }
    if (heading) {
      const Heading = `h${heading.depth}` as const;
      const last = heading.endLine;
      const source = content.slice(
        sourceOffset(lineIndex),
        sourceOffset(last) + (lines[last]?.length ?? 0),
      );
      const previewLines = lines.slice(lineIndex, Math.max(last, lineIndex + 1));
      appendBlock(
        <div className={`ws-view-heading ws-view-heading-${heading.depth}`} key={lineIndex}>
          {editableLine(lineIndex, source, {
            lastLine: last,
            preview: (
              <Heading>
                {previewLines.map((row, index) => (
                  <span key={sourceOffset(lineIndex + index)}>
                    {index > 0 && " "}
                    {renderInline(
                      lineIndex + index,
                      /^ {0,3}#{1,6}(?:[\t ]+|$)/.exec(row)?.[0].length ?? 0,
                      row.length,
                    )}
                  </span>
                ))}
              </Heading>
            ),
          })}
        </div>,
        lineIndex,
        heading.endLine,
      );
      lineIndex = heading.endLine;
    } else if (syntax.thematicBreaks.has(lineIndex)) {
      appendBlock(editableLine(lineIndex, line, { preview: <hr /> }), lineIndex);
    } else if (list && listItem?.kind === "listItem") {
      appendBlock(
        <div className="ws-view-listline" key={lineIndex}>
          <span aria-hidden="true">
            {listItem.ordinal === undefined
              ? "•"
              : `${listItem.ordinal}${/^\d+\)/.test(list[0]) ? ")" : "."}`}
          </span>
          {editableLine(lineIndex, line, {
            previewStart: listItem.column + list[0].length,
            taskOffset: listItem.column,
            listPrefix: line.slice(0, listItem.column + list[0].length),
          })}
        </div>,
        lineIndex,
      );
    } else {
      const indent = containers.some(
        (container) => container.kind === "listItem" || container.kind === "footnote",
      )
        ? (/^[\t ]*/.exec(line.slice(previewStart))?.[0].length ?? 0)
        : 0;
      appendBlock(
        <div key={lineIndex}>
          {editableLine(lineIndex, line, { previewStart: previewStart + indent })}
        </div>,
        lineIndex,
      );
    }
  }

  return (
    // The textareas and block handles supply the focus targets for this delegated keyboard handler.
    <article
      ref={editorRef}
      className="ws-markdown ws-markdown-editor"
      data-markdown-view-editor
      onKeyDown={navigate}
      onPointerDown={() => {
        preferredColumn.current = null;
      }}
    >
      {renderMarkdownStructure(blocks, syntax.footnotes, jumpBackToFootnote)}
    </article>
  );
}
