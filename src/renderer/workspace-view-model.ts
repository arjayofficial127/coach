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

export function replaceMarkdownLine(content: string, lineIndex: number, value: string): string {
  const ending = markdownLineEnding(content);
  const lines = content.split(/\r?\n/);
  if (lineIndex < 0 || lineIndex >= lines.length) return content;
  lines.splice(lineIndex, 1, ...value.split(/\r?\n/));
  return lines.join(ending);
}

export function removeMarkdownLine(content: string, lineIndex: number): string {
  const lines = content.split(/\r?\n/);
  if (lineIndex <= 0 || lineIndex >= lines.length) return content;
  lines.splice(lineIndex, 1);
  return lines.join(markdownLineEnding(content));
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
  const lines = content.split(/\r?\n/);
  const start = Math.max(0, Math.min(startLine, lines.length - 1));
  const end = Math.max(start, Math.min(endLine, lines.length - 1));
  return lines.slice(start, end + 1).join(markdownLineEnding(content));
}

export function removeMarkdownBlock(content: string, startLine: number, endLine: number): string {
  const lines = content.split(/\r?\n/);
  const start = Math.max(0, Math.min(startLine, lines.length - 1));
  const end = Math.max(start, Math.min(endLine, lines.length - 1));
  lines.splice(start, end - start + 1);
  return lines.join(markdownLineEnding(content));
}

export function insertMarkdownBlock(
  content: string,
  targetLine: number,
  block: string,
): { content: string; line: number } {
  const ending = markdownLineEnding(content);
  const lines = content.split(/\r?\n/);
  const insertAt = Math.max(0, Math.min(targetLine, lines.length - 1));
  const blockLines = block.split(/\r?\n/);
  if (lines.length === 1 && lines[0] === "") lines.splice(0, 1, ...blockLines);
  else if (lines[insertAt] === "") lines.splice(insertAt, 1, ...blockLines);
  else lines.splice(insertAt, 0, ...blockLines);
  return { content: lines.join(ending), line: insertAt };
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
  const ending = markdownLineEnding(content);
  const lines = content.split(/\r?\n/);
  const block = lines.splice(sourceStart, sourceEnd - sourceStart + 1);
  const count = block.length;
  const adjustedStart = targetStart > sourceEnd ? targetStart - count : targetStart;
  const adjustedEnd = targetEnd > sourceEnd ? targetEnd - count : targetEnd;
  const insertAt = placement === "before" ? adjustedStart : adjustedEnd + 1;
  lines.splice(insertAt, 0, ...block);
  return { content: lines.join(ending), line: insertAt };
}

export function parseMarkdownTaskLine(line: string): MarkdownTaskLine | null {
  const match = /^(\s*[-*] \[)([ xX-])(\] )(⭐\s+)?(.*)$/.exec(line);
  if (!match) return null;
  const marker = match[2]?.toLowerCase();
  const status: MarkdownTaskStatus =
    marker === "x" ? "complete" : marker === "-" ? "removed" : "unchecked";
  return {
    prefix: `${match[1]}${match[2]}${match[3]}${match[4] ?? ""}`,
    status,
    checked: status === "complete",
    priority: Boolean(match[4]),
    text: match[5] ?? "",
  };
}

export function setMarkdownTaskChecked(line: string, checked: boolean): string {
  return setMarkdownTaskStatus(line, checked ? "complete" : "unchecked");
}

export function setMarkdownTaskStatus(line: string, status: MarkdownTaskStatus): string {
  const task = parseMarkdownTaskLine(line);
  if (!task) return line;
  const marker = status === "complete" ? "x" : status === "removed" ? "-" : " ";
  return line.replace(/\[([ xX-])\]/, `[${marker}]`);
}

export function setMarkdownTaskPriority(line: string, priority: boolean): string {
  const task = parseMarkdownTaskLine(line);
  if (!task || task.priority === priority) return line;
  if (priority) return line.replace(/^(\s*[-*] \[[ xX-]\] )/, "$1⭐ ");
  return line.replace(/^(\s*[-*] \[[ xX-]\] )⭐\s+/, "$1");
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

export function writeMarkdownTableRow(cells: readonly string[]): string {
  return `| ${cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ")} |`;
}

export function isMarkdownTableDelimiter(line: string): boolean {
  const cells = markdownTableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}
