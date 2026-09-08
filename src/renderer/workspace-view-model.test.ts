import { describe, expect, it } from "vitest";
import {
  insertMarkdownBlock,
  isMarkdownTableDelimiter,
  markdownBlockSource,
  markdownTableCells,
  moveMarkdownBlock,
  nextMarkdownTaskStatus,
  parseMarkdownTaskLine,
  removeMarkdownBlock,
  removeMarkdownLine,
  replaceMarkdownLine,
  setMarkdownTaskChecked,
  setMarkdownTaskPriority,
  setMarkdownTaskStatus,
  splitMarkdownLine,
  writeMarkdownTableRow,
} from "./workspace-view-model";

describe("Markdown view editing", () => {
  it("recognizes task syntax only after its trailing space", () => {
    expect(parseMarkdownTaskLine("- [ ]")).toBeNull();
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

  it("reads and writes Markdown table rows", () => {
    expect(isMarkdownTableDelimiter("| :--- | ---: |")).toBe(true);
    expect(markdownTableCells("| Name | Status |")).toEqual(["Name", "Status"]);
    expect(writeMarkdownTableRow(["Task", "In | review"])).toBe("| Task | In \\| review |");
    expect(markdownTableCells("| Task | In \\| review |")).toEqual(["Task", "In | review"]);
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
