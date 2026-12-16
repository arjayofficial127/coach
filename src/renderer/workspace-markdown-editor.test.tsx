import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceMarkdownEditor } from "./workspace-markdown-editor";

describe("Markdown view editor", () => {
  it("renders multi-state tasks, priority markers, and Markdown tables", () => {
    const html = renderToStaticMarkup(
      <WorkspaceMarkdownEditor
        content={
          "- [ ]\n- [ ] Open\n- [x] Done\n- [-] ⭐ Skipped priority\n\n| Name | Status |\n| --- | --- |\n| Task | Next |"
        }
        onChange={() => undefined}
      />,
    );
    expect(html.match(/type="checkbox"/g)).toHaveLength(4);
    expect(html).toContain('aria-label="Edit task on line 1"');
    expect(html).toContain('aria-checked="mixed"');
    expect(html).toContain('data-task-status="removed"');
    expect(html).toContain('data-task-priority="true"');
    expect(html).toContain('data-action-popover="none"');
    expect(html).not.toContain("Click to toggle completion");
    expect(html).not.toContain('aria-label="Task status"');
    expect(html).not.toContain("⭐ Skipped priority");
    expect(html).toContain(">Skipped priority</textarea>");
    expect(html).toContain("<table>");
    expect(html).toContain('aria-label="Edit table heading 1"');
    expect(html).toContain('aria-label="Move row 1"');
    expect(html).toContain('aria-label="Move row 5"');
    expect(html).toContain('draggable="false"');
    expect(html).not.toContain("| --- | --- |");
  });

  it("renders read-only task markers and preserves trailing blank blocks in preview", () => {
    const html = renderToStaticMarkup(
      <WorkspaceMarkdownEditor
        content={"- [ ] Close all tickets\n- [x] Done\n- [-] ⭐ Skipped\n\n\n"}
        onChange={() => undefined}
        previewOnly
      />,
    );
    expect(html).toContain('aria-label="Unchecked task"');
    expect(html).toContain('aria-label="Complete task"');
    expect(html).toContain('aria-label="Removed task"');
    expect(html.match(/aria-label="Priority"/g)).toHaveLength(1);
    expect(html.match(/class="ws-view-preview-block"/g)).toHaveLength(6);
    expect(html).not.toMatch(/<(button|input|textarea)\b/);
  });

  it("renders inline syntax while preserving the original editable source", () => {
    const html = renderToStaticMarkup(
      <WorkspaceMarkdownEditor
        content={
          "Read **Delivery owner**, _with care_, ~~optional~~ and `ready`.\n" +
          "[Offer guide][guide] and ![Diagram](./diagram.png).\n" +
          "\n[guide]: https://example.com/guide\n\n" +
          "Dependencies\n------------\n\n" +
          "| Pack | State |\n| --- | --- |\n| **Core** | ~~Pending~~ |"
        }
        onChange={() => undefined}
        onLink={() => undefined}
        renderAsset={(target, alt) => <span data-asset={target}>{alt}</span>}
      />,
    );
    expect(html).toMatch(/<strong>.*Delivery owner.*<\/strong>/);
    expect(html).toMatch(/<em>.*with care.*<\/em>/);
    expect(html).toMatch(/<del>.*optional.*<\/del>/);
    expect(html).toMatch(/<code>.*ready.*<\/code>/);
    expect(html).toContain('title="https://example.com/guide"');
    expect(html).toContain('data-asset="./diagram.png">Diagram');
    expect(html).toMatch(/<h2>.*Dependencies.*<\/h2>/);
    expect(html).toContain("Read **Delivery owner**, _with care_, ~~optional~~ and `ready`.");
    expect(html).toMatch(/<strong>.*Core.*<\/strong>/);
  });

  it("groups nested quotes and lists and renders all three task marker styles", () => {
    const html = renderToStaticMarkup(
      <WorkspaceMarkdownEditor
        content={[
          "> First quote row",
          "> Continued quote row",
          "> > Nested quote",
          ">",
          "> 1. [x] Numbered task",
          ">    + [ ] Plus task",
          ">      - [-] Removed task",
        ].join("\r\n")}
        onChange={() => undefined}
      />,
    );
    expect(html).toMatch(/<blockquote\b(?:(?!<\/blockquote>).)*<blockquote\b/s);
    expect(html).toMatch(/<ol\b.*<li\b.*<ul\b.*<li\b/s);
    expect(html.match(/type="checkbox"/g)).toHaveLength(3);
    expect(html).toContain('data-task-status="removed"');
    expect(html).toContain("Plus task</textarea>");
    expect(html).not.toContain("&gt; Continued quote row</span>");
  });

  it("renders sequential numbering even when source markers repeat", () => {
    const html = renderToStaticMarkup(
      <WorkspaceMarkdownEditor
        content={"9) First\n10) New\n10) Existing"}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('aria-hidden="true">11)</span>');
    expect(html).toContain("10) Existing</textarea>");
  });

  it("creates numbered footnote targets and retains native nested code source", () => {
    const html = renderToStaticMarkup(
      <WorkspaceMarkdownEditor
        content={[
          "Before[^work]. Again[^work].",
          "",
          "[^work]: A **real** footnote.",
          "",
          "> ```ts",
          "> const count = 1;",
          "> ```",
          "",
          "    one indented statement",
          "    another indented statement",
        ].join("\n")}
        onChange={() => undefined}
      />,
    );
    expect(html.match(/data-md-footnote-reference="work"/g)).toHaveLength(2);
    expect(html).toContain('<sup class="ws-markdown-footnote-reference">');
    expect(html).toContain('aria-label="Go to footnote 1"');
    expect(html).toContain('data-md-footnote-definition="work"');
    expect(html).toContain('data-md-footnote-back="work"');
    expect(html).toContain('<pre class="ws-markdown-code-preview"><code>const count = 1;</code>');
    expect(html).toContain("&gt; const count = 1;\n&gt; ```</textarea>");
    expect(html.match(/class="ws-view-fenced-code"/g)).toHaveLength(2);
  });
});
