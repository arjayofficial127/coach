import { describe, expect, it } from "vitest";
import { MARKDOWN_COMMANDS, runMarkdownCommand, searchMarkdownCommands } from "./markdown-commands";

describe("shared Markdown commands", () => {
  it("separates task summary from following text when inserted midline", () => {
    const result = runMarkdownCommand("task-summary", "before after", 6, 6);
    expect(result.content).toBe("before\n\nTasks: 0/0 complete · 0 open · 0 removed\n\n after");
  });
  it("inserts heading links without treating them as heading conversions", () => {
    expect(runMarkdownCommand("heading-link", "", 0, 0, { heading: "My Heading" }).content).toBe(
      "[My Heading](#my-heading)",
    );
  });
  it("changes only the active fenced block language", () => {
    const source = "before\n```js\nconst x = 1;\n```\nafter";
    expect(
      runMarkdownCommand(
        "code-language",
        source,
        source.indexOf("const"),
        source.indexOf("const"),
        { language: "typescript" },
      ).content,
    ).toBe(source.replace("```js", "```typescript"));
    expect(
      runMarkdownCommand("code-language", source, source.length, source.length, {
        language: "typescript",
      }).content,
    ).toBe(source);
  });
  it("appends a task count snapshot and preserves the original selection", () => {
    const source = "- [x] Done\n- [ ] Open\n- [-] Removed";
    expect(runMarkdownCommand("task-summary", source, 0, source.length).content).toBe(
      source + "\n\nTasks: 1/3 complete · 1 open · 1 removed",
    );
  });
  it("sorts table bodies numerically while retaining header and delimiter rows", () => {
    const source = "| Item | Count |\n| --- | --- |\n| A | 10 |\n| B | 2 |\n| C | ? |";
    const caret = source.indexOf("Count");
    expect(runMarkdownCommand("table-sort-number", source, caret, caret).content).toBe(
      "| Item | Count |\n| --- | --- |\n| B | 2 |\n| A | 10 |\n| C | ? |",
    );
  });
  it("transposes rectangular tables without dropping headers", () => {
    const source = "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |";
    expect(runMarkdownCommand("table-transpose", source, 2, 2).content).toBe(
      "| A | 1 | 3 |\n| --- | --- | --- |\n| B | 2 | 4 |",
    );
  });
  it("has unique stable command identifiers and explicit unavailable reasons", () => {
    expect(new Set(MARKDOWN_COMMANDS.map((item) => item.id)).size).toBe(MARKDOWN_COMMANDS.length);
    expect(
      MARKDOWN_COMMANDS.filter((item) => item.category === "AI").every((item) => item.unavailable),
    ).toBe(true);
  });
  it("formats only selected lines and preserves CRLF and neighboring source", () => {
    const source = "before\r\nfirst\r\nsecond\r\nafter";
    expect(runMarkdownCommand("task", source, 8, 21).content).toBe(
      "before\r\n- [ ] first\r\n- [ ] second\r\nafter",
    );
  });
  it("does not include the next line when selection ends at its start", () => {
    expect(runMarkdownCommand("heading-2", "one\ntwo\nthree", 0, 4).content).toBe(
      "## one\ntwo\nthree",
    );
    expect(runMarkdownCommand("task", "\nnext", 0, 0).content).toBe("- [ ] \nnext");
  });
  it("preserves fenced code during block transformations and excludes it from the TOC", () => {
    const source = "# Outside\n```md\n# Inside\n- [ ] literal\n```\nlast";
    expect(runMarkdownCommand("complete-task", source, 0, source.length).content).toBe(source);
    expect(
      runMarkdownCommand("table-of-contents", source, source.length, source.length).content,
    ).toContain("- [Outside](#outside)");
    expect(
      runMarkdownCommand("table-of-contents", source, source.length, source.length).content,
    ).not.toContain("[Inside]");
  });
  it("keeps task labels and independent priority while changing state", () => {
    const source = "  - [ ] ⭐ Important\nprose [ ] unchanged\n- [-] Cancelled";
    expect(runMarkdownCommand("complete-task", source, 0, source.length).content).toBe(
      "  - [x] ⭐ Important\nprose [ ] unchanged\n- [x] Cancelled",
    );
    expect(runMarkdownCommand("toggle-priority", source, 0, source.length).content).toBe(
      "  - [ ] Important\nprose [ ] unchanged\n- [-] ⭐ Cancelled",
    );
  });
  it("moves completed parent tasks together with their subtasks", () => {
    const source = "- [x] Parent\n  - [ ] Child\n- [ ] Open\n- [x] Done";
    expect(runMarkdownCommand("completed-last", source, 0, source.length).content).toBe(
      "- [ ] Open\n- [x] Parent\n  - [ ] Child\n- [x] Done",
    );
    const mixed = "- [x] Task\nA paragraph\n- [ ] Open";
    expect(runMarkdownCommand("completed-last", mixed, 0, mixed.length).content).toBe(mixed);
  });
  it("wraps and unwraps selection with caret inside delimiters", () => {
    const first = runMarkdownCommand("bold", "hello world", 6, 11);
    expect(first).toEqual({ content: "hello **world**", start: 8, end: 13 });
    expect(runMarkdownCommand("bold", first.content, first.start, first.end)).toEqual({
      content: "hello world",
      start: 6,
      end: 11,
    });
    expect(runMarkdownCommand("bold", "", 0, 0)).toEqual({ content: "****", start: 2, end: 2 });
  });
  it("chooses code fences longer than nested backticks", () => {
    expect(runMarkdownCommand("code-block", "```example```", 0, 13).content).toBe(
      "````\n```example```\n````",
    );
    expect(runMarkdownCommand("inline-code", "a`b", 0, 3).content).toBe("``a`b``");
  });
  it("inserts block boundaries without consuming neighboring text", () => {
    expect(runMarkdownCommand("divider", "beforeafter", 6, 6).content).toBe(
      "before\n\n---\n\nafter",
    );
  });
  it("moves first, middle and last lines and preserves line endings", () => {
    expect(runMarkdownCommand("move-up", "a\nb\nc", 4, 5)).toEqual({
      content: "a\nc\nb",
      start: 2,
      end: 3,
    });
    expect(runMarkdownCommand("move-down", "a\nb\nc", 0, 1)).toEqual({
      content: "b\na\nc",
      start: 2,
      end: 3,
    });
    expect(runMarkdownCommand("move-up", "a\r\nb\r\nc\r\n", 6, 7).content).toBe("a\r\nc\r\nb\r\n");
    expect(runMarkdownCommand("move-top", "a\nb\nc", 4, 5).content).toBe("c\na\nb");
    expect(runMarkdownCommand("move-bottom", "a\nb\nc", 0, 1).content).toBe("b\nc\na");
  });
  it("selects a section through child headings, ending before a peer", () => {
    const source = "# Root\n## First\ntext\n### Child\nchild\n## Next\nnext";
    const result = runMarkdownCommand(
      "select-section",
      source,
      source.indexOf("text"),
      source.indexOf("text"),
    );
    expect(source.slice(result.start, result.end)).toBe("## First\ntext\n### Child\nchild");
  });
  it("inserts date values deterministically across year boundaries", () => {
    const now = new Date(2026, 11, 31, 23, 5);
    expect(runMarkdownCommand("tomorrow", "", 0, 0, {}, now).content).toBe("2027-01-01");
    expect(runMarkdownCommand("current-time", "", 0, 0, {}, now).content).toBe("23:05");
    expect(runMarkdownCommand("iso-week", "", 0, 0, {}, new Date(2021, 0, 1)).content).toBe(
      "2020-W53",
    );
  });
  it("does not collide with existing footnote identifiers", () => {
    const source = "Hello[^note]\n\n[^note]: Old";
    const result = runMarkdownCommand("footnote", source, 5, 5, { text: "New" });
    expect(result.content).toBe("Hello[^note-2][^note]\n\n[^note]: Old\n\n[^note-2]: New");
  });
  it("edits the selected table column while preserving escaped pipes and inline code", () => {
    const source = "before\n\n| A | B |\n| --- | --- |\n| a\\|b | `x|y` |\n\nafter";
    const caret = source.indexOf("`x");
    expect(runMarkdownCommand("table-align-center", source, caret, caret).content).toBe(
      source.replace("| --- | --- |", "| --- | :---: |"),
    );
    expect(runMarkdownCommand("table-column-right", source, caret, caret).content).toBe(
      "before\n\n| A | B |  |\n| --- | --- | --- |\n| a\\|b | `x|y` |  |\n\nafter",
    );
  });
  it("does not delete table headers or change pipe-containing prose", () => {
    const table = "| A | B |\n| --- | --- |\n| 1 | 2 |";
    expect(runMarkdownCommand("table-delete-row", table, 2, 2).content).toBe(table);
    expect(runMarkdownCommand("table-format", "some | prose", 4, 4).content).toBe("some | prose");
  });
  it("supports aliases and keeps unavailable commands below usable results", () => {
    expect(searchMarkdownCommands("/todo", "slash", "", 0, 0)[0]?.id).toBe("task");
    expect(searchMarkdownCommands("/h2", "slash", "", 0, 0)[0]?.id).toBe("heading-2");
    expect(searchMarkdownCommands("table 3x4", "slash", "", 0, 0)[0]?.id).toBe("table");
    expect(searchMarkdownCommands("", "context", "- [ ] hello", 0, 0)[0]?.category).toBe("Tasks");
  });
  it("does not mutate source for host actions and unavailable commands", () => {
    for (const command of MARKDOWN_COMMANDS.filter((item) => item.kind === "action")) {
      expect(runMarkdownCommand(command.id, "source", 0, 3)).toEqual({
        content: "source",
        start: 0,
        end: 3,
      });
    }
  });
});
