import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import { applyTextareaEdit } from "./markdown-source-edit";
import {
  continueMarkdownTask,
  insertMarkdownBlock,
  isMarkdownTableDelimiter,
  markdownBlockSource,
  markdownTableCells,
  moveMarkdownBlock,
  nextMarkdownListPrefix,
  nextMarkdownTaskStatus,
  parseMarkdownTaskLine,
  removeMarkdownBlock,
  removeMarkdownLine,
  replaceMarkdownLine,
  replaceMarkdownTableCell,
  setMarkdownTaskChecked,
  setMarkdownTaskPriority,
  setMarkdownTaskStatus,
  splitMarkdownLine,
  writeMarkdownTableRow,
  writeMarkdownTaskText,
} from "./workspace-view-model";

describe("Markdown view editing", () => {
  it("recognizes empty task syntax with or without a trailing space", () => {
    expect(parseMarkdownTaskLine("- [ ]")?.text).toBe("");
    expect(parseMarkdownTaskLine("- [ ]Adjacent")).toBeNull();
    const task = parseMarkdownTaskLine("- [ ]");
    assert.ok(task);
    expect(writeMarkdownTaskText(task, "Exam")).toBe("- [ ] Exam");
    expect(setMarkdownTaskPriority("- [ ]", true)).toBe("- [ ] ⭐ ");
    expect(parseMarkdownTaskLine("- [ ] ")).toEqual({
      prefix: "- [ ] ",
      status: "unchecked",
      checked: false,
      priority: false,
      text: "",
    });
    expect(parseMarkdownTaskLine("  * [X] Done")).toEqual({
      prefix: "  * [X] ",
      status: "complete",
      checked: true,
      priority: false,
      text: "Done",
    });
    expect(parseMarkdownTaskLine("- [-] ⭐ Not doing this")).toEqual({
      prefix: "- [-] ⭐ ",
      status: "removed",
      checked: false,
      priority: true,
      text: "Not doing this",
    });
  });

  it("stores checkbox changes as conventional Markdown without changing the task text", () => {
    expect(setMarkdownTaskChecked("- [ ] Ship it", true)).toBe("- [x] Ship it");
    expect(setMarkdownTaskChecked("  * [X] Ship it", false)).toBe("  * [ ] Ship it");
  });

  it("stores removed and priority task states without changing the task text", () => {
    expect(setMarkdownTaskStatus("- [ ] Ship it", "removed")).toBe("- [-] Ship it");
    expect(setMarkdownTaskStatus("- [-] ⭐ Ship it", "complete")).toBe("- [x] ⭐ Ship it");
    expect(setMarkdownTaskPriority("- [ ] Ship it", true)).toBe("- [ ] ⭐ Ship it");
    expect(setMarkdownTaskPriority("- [-] ⭐ Ship it", false)).toBe("- [-] Ship it");
  });

  it("toggles plus and ordered task markers without changing their nesting or spelling", () => {
    expect(parseMarkdownTaskLine("  + [ ] Do this")?.text).toBe("Do this");
    expect(setMarkdownTaskStatus("> > 12) [X]  Ship it", "unchecked", 4)).toBe(
      "> > 12) [ ]  Ship it",
    );
    expect(setMarkdownTaskPriority(">   +\t[ ]  Ship it", true, 2)).toBe(">   +\t[ ]  ⭐ Ship it");
  });

  it("cycles every task status with one action", () => {
    expect(nextMarkdownTaskStatus("unchecked")).toBe("complete");
    expect(nextMarkdownTaskStatus("complete")).toBe("removed");
    expect(nextMarkdownTaskStatus("removed")).toBe("unchecked");
  });

  it("edits one line without changing the document line-ending style", () => {
    expect(replaceMarkdownLine("one\r\ntwo\r\n", 1, "second\nthird")).toBe(
      "one\r\nsecond\r\nthird\r\n",
    );
    expect(removeMarkdownLine("one\r\n\r\ntwo", 1)).toBe("one\r\ntwo");
    expect(removeMarkdownLine("one\n", 1)).toBe("one");
    expect(removeMarkdownLine("one\ntwo", 0)).toBe("one\ntwo");
    expect(splitMarkdownLine("- [ ] first task\r\nnext", 0, "first task", 5, 5, "- [ ] ")).toBe(
      "- [ ] first\r\n task\r\nnext",
    );
    expect(splitMarkdownLine("hello world", 0, "hello world", 6, 11)).toBe("hello \n");
  });

  it("continues a prioritized task with a fresh unchecked item and preserves line endings", () => {
    const content = "> 9) [X] ⭐ Review notes\r\nnext";
    const task = parseMarkdownTaskLine("> 9) [X] ⭐ Review notes", 2);
    assert.ok(task);
    expect(continueMarkdownTask(content, 0, task, 2, 7, 7)).toEqual({
      content: "> 9) [X] ⭐ Review \r\n> 10) [ ] notes\r\nnext",
      line: 1,
      offset: 0,
    });
    expect(nextMarkdownListPrefix(">   9) ", 4)).toBe(">   10) ");
  });

  it("exits an empty task and continues multiline clipboard text without duplicating completion", () => {
    const empty = "> - [ ]";
    const emptyTask = parseMarkdownTaskLine(empty, 2);
    assert.ok(emptyTask);
    expect(continueMarkdownTask(empty, 0, emptyTask, 2, 0, 0)).toEqual({
      content: "> ",
      line: 0,
      offset: 2,
    });
    const filled = "- [x]  Before after";
    const task = parseMarkdownTaskLine(filled);
    assert.ok(task);
    expect(continueMarkdownTask(filled, 0, task, 0, 7, 7, "A\r\nB")).toEqual({
      content: "- [x]  Before A\n- [ ] Bafter",
      line: 1,
      offset: 1,
    });
  });

  it("reads and writes Markdown table rows", () => {
    expect(isMarkdownTableDelimiter("| :--- | ---: |")).toBe(true);
    expect(markdownTableCells("| Name | Status |")).toEqual(["Name", "Status"]);
    expect(writeMarkdownTableRow(["Task", "In | review"])).toBe("| Task | In \\| review |");
    expect(markdownTableCells("| Task | In \\| review |")).toEqual(["Task", "In | review"]);
  });

  it("only changes the selected source range including in mixed-ending documents", () => {
    expect(replaceMarkdownLine("one\r\ntwo\nthree\r\n", 1, "new\nline")).toBe(
      "one\r\nnew\nline\nthree\r\n",
    );
    expect(applyTextareaEdit("one\r\ntwo\nthree\r\n", "one\nnew\nthree\n", "\n")).toBe(
      "one\r\nnew\nthree\r\n",
    );
    expect(
      replaceMarkdownTableCell("|  Unchanged |  Before   | Raw \\| text|", 1, "After | edit"),
    ).toBe("|  Unchanged |  After \\| edit   | Raw \\| text|");
    const mixed = "first\r\nsecond\nthird\r\nfourth";
    expect(markdownBlockSource(mixed, 1, 2)).toBe("second\nthird");
    expect(removeMarkdownBlock(mixed, 1, 1)).toBe("first\r\nthird\r\nfourth");
    expect(moveMarkdownBlock(mixed, 3, 3, 2, 2, "before").content).toBe(
      "first\r\nsecond\nfourth\r\nthird",
    );
  });

  it("cuts, pastes, and reorders complete rendered blocks", () => {
    const content = "# Tasks\r\n- [ ] First\r\n- [x] Second\r\nCalls";
    expect(markdownBlockSource(content, 1, 1)).toBe("- [ ] First");
    expect(removeMarkdownBlock(content, 1, 1)).toBe("# Tasks\r\n- [x] Second\r\nCalls");
    expect(insertMarkdownBlock("# Tasks\r\n\r\nCalls", 1, "- [ ] First")).toEqual({
      content: "# Tasks\r\n- [ ] First\r\nCalls",
      line: 1,
    });
    expect(moveMarkdownBlock(content, 1, 1, 2, 2, "after")).toEqual({
      content: "# Tasks\r\n- [x] Second\r\n- [ ] First\r\nCalls",
      line: 2,
    });
    expect(moveMarkdownBlock(content, 2, 2, 0, 0, "before")).toEqual({
      content: "- [x] Second\r\n# Tasks\r\n- [ ] First\r\nCalls",
      line: 0,
    });
  });
});
