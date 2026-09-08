import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceMarkdownEditor } from "./workspace-markdown-editor";

describe("Markdown view editor", () => {
  it("renders multi-state tasks, priority markers, and Markdown tables", () => {
    const html = renderToStaticMarkup(
      <WorkspaceMarkdownEditor
        content={
          "- [ ] Open\n- [x] Done\n- [-] ⭐ Skipped priority\n\n| Name | Status |\n| --- | --- |\n| Task | Next |"
        }
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('type="checkbox"');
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
});
