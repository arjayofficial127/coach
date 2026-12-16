import { describe, expect, it } from "vitest";
import { executeMarkdownCommand } from "./markdown-command-operation";
import {
  markdownDisplayPosition,
  markdownOffset,
  markdownSlashAllowed,
  markdownSourcePosition,
  markdownTableCellSource,
} from "./markdown-command-target";

describe("Markdown command source targeting", () => {
  it("does not hijack paths, URLs, inline text or fenced code", () => {
    for (const text of ["C:", "https:", "hello", "```js\n", "~~~\n"])
      expect(markdownSlashAllowed(text, text.length)).toBe(false);
    for (const text of ["", "- [ ] ", "## ", "```\ncode\n```\n"])
      expect(markdownSlashAllowed(text, text.length)).toBe(true);
  });
  it("maps trimmed table cells and escaped pipes to precise source spans", () => {
    const row = "| Name | In \\| review |";
    const cell = markdownTableCellSource(row, 1);
    expect(cell).toEqual({ offset: 9, source: "In \\| review" });
    expect(row.slice(cell.offset + markdownSourcePosition(cell.source, 5, true))).toBe("review |");
    expect(markdownDisplayPosition(cell.source, 6, true)).toBe(5);
  });
  it("accounts for textarea CRLF normalization", () => {
    expect(markdownOffset("a\r\nb", 1)).toBe(3);
    expect(markdownSourcePosition("a\r\nb", 2)).toBe(3);
    expect(markdownDisplayPosition("a\r\nb", 3)).toBe(2);
    expect(markdownDisplayPosition("a\r\nb", 0)).toBe(0);
    expect(markdownDisplayPosition("", 0)).toBe(0);
  });
  it("plus inserts a new task without converting the existing row", () => {
    expect(
      executeMarkdownCommand("task", { content: "Keep me", start: 0, end: 0, entry: "plus" }, {})
        .content,
    ).toBe("- [ ] \nKeep me");
    expect(
      executeMarkdownCommand("task", { content: "Keep me", start: 0, end: 0, entry: "slash" }, {})
        .content,
    ).toBe("- [ ] Keep me");
  });
});
