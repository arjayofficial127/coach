export interface MarkdownSelection {
  start: number;
  end: number;
}

export function markdownOffset(content: string, line: number): number {
  let offset = 0;
  for (let i = 0; i < line; i++) {
    const next = content.indexOf("\n", offset);
    if (next < 0) return content.length;
    offset = next + 1;
  }
  return offset;
}

export function markdownSlashAllowed(content: string, offset: number): boolean {
  const before = content.slice(0, offset);
  const line = before.slice(before.lastIndexOf("\n") + 1);
  // A normal slash only opens at an empty block prefix. Ctrl+/ is the explicit alternative.
  if (!/^\s*(?:(?:[-*+] |\d+\. )(?:\[[ xX-]\] (?:⭐ )?)?|#{1,6} |> )?$/.test(line)) return false;
  let fence: { marker: string; length: number } | null = null;
  for (const source of before.split(/\r?\n/).slice(0, -1)) {
    const match = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(source);
    if (!match) continue;
    const marker = match[1] ?? "";
    if (!fence) fence = { marker: marker[0] ?? "", length: marker.length };
    else if (marker[0] === fence.marker && marker.length >= fence.length && !match[2]?.trim())
      fence = null;
  }
  return fence === null;
}

export function textareaMarkdownSelection(input: HTMLTextAreaElement): MarkdownSelection {
  const offset = Number(input.dataset.mdStart ?? 0);
  const source = input.dataset.mdSource;
  const map = (position: number) =>
    source === undefined
      ? position
      : markdownSourcePosition(source, position, input.dataset.mdCell === "true");
  return { start: offset + map(input.selectionStart), end: offset + map(input.selectionEnd) };
}

export function markdownSourcePosition(source: string, position: number, cell = false): number {
  let raw = 0;
  for (let display = 0; display < position && raw < source.length; display++, raw++) {
    if (
      (source[raw] === "\r" && source[raw + 1] === "\n") ||
      (cell && source[raw] === "\\" && source[raw + 1] === "|")
    )
      raw++;
  }
  return raw;
}

export function markdownDisplayPosition(source: string, position: number, cell = false): number {
  const prefix = source.slice(0, Math.max(0, position)).replace(/\r\n/g, "\n");
  return (cell ? prefix.replace(/\\\|/g, "|") : prefix).length;
}

export function markdownTableCellSource(row: string, column: number) {
  let start = /^\s*\|/.exec(row)?.[0].length ?? 0;
  const end = row.replace(/\|\s*$/, "").length;
  let current = 0;
  for (let index = start; index <= end; index++) {
    if (row[index] === "\\" && row[index + 1] === "|") {
      index++;
      continue;
    }
    if (index === end || row[index] === "|") {
      if (current === column) {
        const raw = row.slice(start, index);
        return { offset: start + raw.length - raw.trimStart().length, source: raw.trim() };
      }
      current++;
      start = index + 1;
    }
  }
  return { offset: end, source: "" };
}

// A mirror includes wrapping and scrolling, unlike multiplying the source row by line-height.
export function markdownCaretRect(input: HTMLTextAreaElement, offset = input.selectionStart) {
  const mirror = document.createElement("div");
  const style = getComputedStyle(input);
  for (const property of [
    "font",
    "line-height",
    "letter-spacing",
    "padding",
    "border-width",
    "box-sizing",
    "tab-size",
    "word-spacing",
  ])
    mirror.style.setProperty(property, style.getPropertyValue(property));
  const bounds = input.getBoundingClientRect();
  Object.assign(mirror.style, {
    position: "fixed",
    left: `${bounds.left}px`,
    top: `${bounds.top}px`,
    width: `${bounds.width}px`,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    visibility: "hidden",
    pointerEvents: "none",
  });
  mirror.textContent = input.value.slice(0, offset);
  const caret = document.createElement("span");
  caret.textContent = "\u200b";
  mirror.append(caret);
  document.body.append(mirror);
  const rect = caret.getBoundingClientRect();
  mirror.remove();
  return {
    left: rect.left - input.scrollLeft,
    top: rect.top - input.scrollTop,
    bottom: rect.bottom - input.scrollTop,
  };
}
