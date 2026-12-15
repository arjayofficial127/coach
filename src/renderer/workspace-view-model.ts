import { markdownTableCellSource } from "./markdown-command-target";
import { applyTextareaEdit } from "./markdown-source-edit";

export interface MarkdownTaskLine {
  prefix: string;
  status: MarkdownTaskStatus;
  checked: boolean;
  priority: boolean;
  text: string;
}

export type MarkdownTaskStatus = "unchecked" | "complete" | "removed";

export function nextMarkdownTaskStatus(status: MarkdownTaskStatus): MarkdownTaskStatus {
  if (status === "unchecked") return "complete";
  if (status === "complete") return "removed";
  return "unchecked";
}

export function markdownLineEnding(content: string): "\r\n" | "\n" {
  return content.includes("\r\n") ? "\r\n" : "\n";
}

function sourceLine(content: string, line: number) {
  if (line < 0) return null;
  let start = 0;
  for (let current = 0; current < line; current++) {
    const newline = content.indexOf("\n", start);
    if (newline < 0) return null;
    start = newline + 1;
  }
  const newline = content.indexOf("\n", start);
  return {
    start,
    end: newline < 0 ? content.length : newline - Number(content[newline - 1] === "\r"),
    next: newline < 0 ? null : newline + 1,
  };
}

export function replaceMarkdownLine(
  content: string,
  lineIndex: number,
  value: string,
  lastLine = lineIndex,
): string {
  const first = sourceLine(content, lineIndex);
  const last = lastLine === lineIndex ? first : sourceLine(content, lastLine);
  if (!first || !last || first.start > last.start) return content;
  const ending =
    last.next === null ? markdownLineEnding(content) : content[last.end] === "\r" ? "\r\n" : "\n";
  const replacement = applyTextareaEdit(
    content.slice(first.start, last.end),
    value.replace(/\r\n/g, "\n"),
    ending,
  );
  return content.slice(0, first.start) + replacement + content.slice(last.end);
}

export function removeMarkdownLine(content: string, lineIndex: number): string {
  if (lineIndex <= 0 || !sourceLine(content, lineIndex)) return content;
  return removeMarkdownBlock(content, lineIndex, lineIndex);
}

export function splitMarkdownLine(
  content: string,
  lineIndex: number,
  value: string,
  selectionStart: number,
  selectionEnd: number,
  sourcePrefix = "",
): string {
  const start = Math.max(0, Math.min(selectionStart, value.length));
  const end = Math.max(start, Math.min(selectionEnd, value.length));
  return replaceMarkdownLine(
    content,
    lineIndex,
    `${sourcePrefix}${value.slice(0, start)}\n${value.slice(end)}`,
  );
}

export function markdownBlockSource(content: string, startLine: number, endLine: number): string {
  const lastLine = content.split(/\r?\n/).length - 1;
  const start = Math.max(0, Math.min(startLine, lastLine));
  const end = Math.max(start, Math.min(endLine, lastLine));
  return content.slice(sourceLine(content, start)?.start, sourceLine(content, end)?.end);
}

export function removeMarkdownBlock(content: string, startLine: number, endLine: number): string {
  const lastLine = content.split(/\r?\n/).length - 1;
  const start = Math.max(0, Math.min(startLine, lastLine));
  const end = Math.max(start, Math.min(endLine, lastLine));
  const first = sourceLine(content, start);
  const last = sourceLine(content, end);
  if (!first || !last) return content;
  if (last.next !== null) return content.slice(0, first.start) + content.slice(last.next);
  return content.slice(0, sourceLine(content, start - 1)?.end ?? 0);
}

export function insertMarkdownBlock(
  content: string,
  targetLine: number,
  block: string,
): { content: string; line: number } {
  const lastLine = content.split(/\r?\n/).length - 1;
  const insertAt = Math.max(0, Math.min(targetLine, lastLine));
  const target = sourceLine(content, insertAt);
  if (target && target.start === target.end) {
    return {
      content: content.slice(0, target.start) + block + content.slice(target.end),
      line: insertAt,
    };
  }
  return { content: insertSourceBlock(content, insertAt, block), line: insertAt };
}

function insertSourceBlock(content: string, line: number, block: string) {
  const target = sourceLine(content, line);
  const ending =
    target?.next != null ? content.slice(target.end, target.next) : markdownLineEnding(content);
  return target
    ? content.slice(0, target.start) + block + ending + content.slice(target.start)
    : content + ending + block;
}

export function moveMarkdownBlock(
  content: string,
  sourceStart: number,
  sourceEnd: number,
  targetStart: number,
  targetEnd: number,
  placement: "before" | "after",
): { content: string; line: number } {
  if (targetStart <= sourceEnd && targetEnd >= sourceStart) return { content, line: sourceStart };
  const block = markdownBlockSource(content, sourceStart, sourceEnd);
  const remaining = removeMarkdownBlock(content, sourceStart, sourceEnd);
  const count = sourceEnd - sourceStart + 1;
  const adjustedStart = targetStart > sourceEnd ? targetStart - count : targetStart;
  const adjustedEnd = targetEnd > sourceEnd ? targetEnd - count : targetEnd;
  const insertAt = placement === "before" ? adjustedStart : adjustedEnd + 1;
  return { content: insertSourceBlock(remaining, insertAt, block), line: insertAt };
}

const markdownTaskPattern =
  /^([\t ]*(?:[-*+]|\d{1,9}[.)])[\t ]+\[)([ xX-])(\](?:[\t ]+|$))(⭐[\t ]+)?(.*)$/;

export function parseMarkdownTaskLine(line: string, markerOffset = 0): MarkdownTaskLine | null {
  const match = markdownTaskPattern.exec(line.slice(markerOffset));
  if (!match) return null;
  const marker = match[2]?.toLowerCase();
  const status: MarkdownTaskStatus =
    marker === "x" ? "complete" : marker === "-" ? "removed" : "unchecked";
  return {
    prefix: `${line.slice(0, markerOffset)}${match[1]}${match[2]}${match[3]}${match[4] ?? ""}`,
    status,
    checked: status === "complete",
    priority: Boolean(match[4]),
    text: match[5] ?? "",
  };
}

export function nextMarkdownListPrefix(prefix: string, markerOffset: number): string {
  const marker = /^(\d{1,9})([.)])/.exec(prefix.slice(markerOffset));
  if (!marker?.[1]) return prefix;
  const next = String(Math.min(999999999, Number(marker[1]) + 1));
  return prefix.slice(0, markerOffset) + next + prefix.slice(markerOffset + marker[1].length);
}

export function writeMarkdownTaskText(task: MarkdownTaskLine, text: string): string {
  return task.prefix + (/^[^\s]/.test(text) && task.prefix.endsWith("]") ? " " : "") + text;
}

export function continueMarkdownTask(
  content: string,
  line: number,
  task: MarkdownTaskLine,
  markerOffset: number,
  start: number,
  end: number,
  pasted = "\n",
): { content: string; line: number; offset: number } {
  if (pasted === "\n" && !task.text.trim() && start === end) {
    return {
      content: replaceMarkdownLine(content, line, task.prefix.slice(0, markerOffset)),
      line,
      offset: markerOffset,
    };
  }
  const pieces = pasted.replace(/\r\n?/g, "\n").split("\n");
  const first = writeMarkdownTaskText(task, task.text.slice(0, start) + (pieces.shift() ?? ""));
  const last = pieces.length - 1;
  let prefix = setMarkdownTaskPriority(task.prefix, false, markerOffset);
  prefix = setMarkdownTaskStatus(prefix, "unchecked", markerOffset);
  prefix = `${prefix.trimEnd()} `;
  const rows = pieces.map((piece, index) => {
    prefix = nextMarkdownListPrefix(prefix, markerOffset);
    return prefix + piece + (index === last ? task.text.slice(end) : "");
  });
  return {
    content: replaceMarkdownLine(content, line, [first, ...rows].join("\n")),
    line: line + rows.length,
    offset: pieces.at(-1)?.length ?? 0,
  };
}

export function setMarkdownTaskChecked(line: string, checked: boolean): string {
  return setMarkdownTaskStatus(line, checked ? "complete" : "unchecked");
}

export function setMarkdownTaskStatus(
  line: string,
  status: MarkdownTaskStatus,
  markerOffset = 0,
): string {
  const match = markdownTaskPattern.exec(line.slice(markerOffset));
  if (!match?.[1]) return line;
  const offset = markerOffset + match[1].length;
  const marker = status === "complete" ? "x" : status === "removed" ? "-" : " ";
  return line.slice(0, offset) + marker + line.slice(offset + 1);
}

export function setMarkdownTaskPriority(line: string, priority: boolean, markerOffset = 0): string {
  const match = markdownTaskPattern.exec(line.slice(markerOffset));
  if (!match?.[1] || !match[3] || Boolean(match[4]) === priority) return line;
  const offset = markerOffset + match[1].length + match[3].length + 1;
  return (
    line.slice(0, offset) +
    (priority ? (match[3] === "]" ? " ⭐ " : "⭐ ") : "") +
    line.slice(offset + (match[4]?.length ?? 0))
  );
}

export function markdownTableCells(row: string): string[] {
  const source = row.replace(/^\s*\|/, "").replace(/\|\s*$/, "");
  const cells: string[] = [];
  let cell = "";
  for (let index = 0; index < source.length; index++) {
    const character = source[index];
    if (character === "\\" && source[index + 1] === "|") {
      cell += "|";
      index++;
    } else if (character === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += character;
    }
  }
  cells.push(cell.trim());
  return cells;
}

export function replaceMarkdownTableCell(row: string, column: number, value: string): string {
  const { offset, source } = markdownTableCellSource(row, column);
  const replacement = value.replaceAll("|", "\\|").replace(/\r?\n/g, " ");
  return row.slice(0, offset) + replacement + row.slice(offset + source.length);
}

export function writeMarkdownTableRow(cells: readonly string[]): string {
  return `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
}

export function isMarkdownTableDelimiter(line: string): boolean {
  const cells = markdownTableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}
