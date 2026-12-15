import { type MarkdownSelection, markdownSourcePosition } from "./markdown-command-target";

export function applyTextareaEdit(
  source: string,
  value: string,
  preferredLineEnding: "\r\n" | "\n" = "\n",
): string {
  const display = source.replace(/\r\n?/g, "\n");
  if (display === value) return source;

  let start = 0;
  while (start < display.length && start < value.length && display[start] === value[start]) {
    start += 1;
  }
  let oldEnd = display.length;
  let newEnd = value.length;
  while (oldEnd > start && newEnd > start && display[oldEnd - 1] === value[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const rangeStart = markdownSourcePosition(source, start);
  const rangeEnd = markdownSourcePosition(source, oldEnd);
  const replaced = source.slice(rangeStart, rangeEnd);
  const lineEnding =
    /\r\n|\n|\r/.exec(replaced)?.[0] ?? /\r\n|\n|\r/.exec(source)?.[0] ?? preferredLineEnding;
  return (
    source.slice(0, rangeStart) +
    value.slice(start, newEnd).replace(/\n/g, lineEnding) +
    source.slice(rangeEnd)
  );
}

export function markdownMatches(source: string, query: string): MarkdownSelection[] {
  if (!query) return [];

  const literal = query.replace(/[.*+?^$\u007b\u007d()|[\]\\]/g, "\\$&");
  return Array.from(source.matchAll(new RegExp(literal, "gi")), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
}
