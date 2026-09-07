import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WorkspaceMarkdownEditor } from "./workspace-markdown-editor";

describe("Markdown view editor", () => {
  it("renders tasks as real checkboxes and Markdown tables as editable tables", () => {
    const html = renderToStaticMarkup(
      <WorkspaceMarkdownEditor
        content={"- [ ] Open\n- [x] Done\n\n| Name | Status |\n| --- | --- |\n| Task | Next |"}
        onChange={() => undefined}
      />,
    );
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('checked=""');
    expect(html).toContain("<table>");
    expect(html).toContain('aria-label="Edit table heading 1"');
    expect(html).toContain('aria-label="Move row 1"');
    expect(html).toContain('aria-label="Move row 4"');
    expect(html).toContain('draggable="true"');
    expect(html).not.toContain("| --- | --- |");
  });
});
