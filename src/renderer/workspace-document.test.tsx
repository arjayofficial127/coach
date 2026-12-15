import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { newNativeWorkspaceTab, type WorkspaceTab } from "./local-workspace-model";
import { WorkspaceDocument } from "./workspace-document";

describe("workspace title controls", () => {
  const render = (content: string, draft = content, saving = false) =>
    renderToStaticMarkup(
      <WorkspaceDocument
        tab={{
          document: {
            desktopId: "work",
            name: "Thought.md",
            relativePath: "Inbox/Thought.md",
            fileType: "markdown",
            content,
            updatedAt: "2026-09-03T00:00:00.000Z",
          },
          draft,
          history: [],
        }}
        saving={saving}
        onChange={() => {}}
        onSave={() => {}}
        onLink={() => {}}
        onSplit={() => {}}
        onReload={() => {}}
        onRename={() => {}}
      />,
    );
  it("opens straight into writing with a closed tools menu and no idle Save button", () => {
    const html = render("# Thought\n\nBody");
    expect(html).toContain("Body</textarea>");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('class="ws-document-tools"');
    expect(html).not.toContain('class="ws-file-details"');
    expect(html).not.toContain('class="primary-action"');
    expect(html.match(/Saved locally/g)).toHaveLength(1);
    expect(html).not.toContain("Session history");
    expect(html).not.toContain("characters");
    expect(html).toContain('aria-pressed="false">Source</button>');
    expect(html).toContain('aria-pressed="true">Inline</button>');
    expect(html).toContain('aria-label="Find and replace"');
    expect(html).toContain('aria-label="Outline"');
    expect(html).not.toContain(">Preview</button>");
  });
  it("reports autosave state without requiring a Save button", () => {
    expect(render("saved", "changed")).toContain("Unsaved changes");
    expect(render("saved", "changed")).not.toContain('class="primary-action"');
    expect(render("saved", "changed", true)).toContain("Saving…");
    expect(render("saved", "changed", true)).not.toContain("Saved locally");
  });
  it("does not print a generated capture title repeatedly on the page", () => {
    const html = render('---\ncoach_type: "inbox-item"\n---\n\n# Thought\n\nThought');
    expect(html).toContain('data-markdown-view-editor="true"');
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).not.toContain(">Thought</textarea>");
    expect(html).not.toContain("coach_type");
  });
  it("makes the authored Markdown heading the only page title", () => {
    const html = render("# A human document title\n\nFirst paragraph");
    expect(html).toMatch(/<h1>.*A human document title.*<\/h1>/);
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain('data-document-name="Thought.md"');
    expect(html).not.toContain('aria-label="Document title"');
  });
  it("offers a distinct Markdown title for headingless files", () => {
    const html = render("A paragraph without a heading.");
    expect(html).toContain('aria-label="Document title"');
    expect(html).toContain('placeholder="Add a title"');
  });
  it("restores a saved Source preference for the exact file", () => {
    const getItem = vi.fn(() => "code");
    vi.stubGlobal("localStorage", { getItem, setItem: vi.fn() });
    try {
      const html = render("# Thought\n\nBody");
      expect(html).toContain('aria-pressed="true">Source</button>');
      expect(html).toContain('aria-pressed="false">Inline</button>');
      expect(html).toContain('placeholder="Continue your thought…"');
      expect(getItem).toHaveBeenCalledWith("coach.workspace.editor-mode.v1:work:Inbox/Thought.md");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("keeps hostile source inert while making it editable", () => {
    const html = render("<img src=x onerror=evil()>");
    expect(html).toContain("&lt;img");
    expect(html).not.toContain("<img");
  });
  it("uses the same document editor for local Markdown and labels explicit saves", () => {
    const htmlFor = (tab: WorkspaceTab) =>
      renderToStaticMarkup(
        <WorkspaceDocument
          tab={tab}
          saving={false}
          onChange={() => {}}
          onSave={() => {}}
          onLink={() => {}}
          onSplit={() => {}}
          onReload={() => {}}
        />,
      );
    const file = htmlFor(
      newNativeWorkspaceTab(
        {
          id: "note-token",
          name: "Native note.md",
          path: "/tmp/Native note.md",
          content: "Keep this **editable**.",
          revision: "revision-token",
        },
        "work",
      ),
    );
    expect(file).toContain('data-markdown-view-editor="true"');
    expect(file).toMatch(/<strong>.*editable.*<\/strong>/);
    expect(file).toContain('data-document-name="Native note.md"');
    expect(file).toContain('placeholder="Add a title"');
    expect(file).toContain("Ctrl+S to save");
    expect(htmlFor(newNativeWorkspaceTab(undefined, "work"))).toContain("Not saved yet");
  });
  it("exposes an editable title without repeating the full path subtitle", () => {
    const html = renderToStaticMarkup(
      <WorkspaceDocument
        tab={{
          document: {
            desktopId: "work",
            name: "Brief.text",
            relativePath: "Brief.text",
            fileType: "text",
            content: "saved",
            updatedAt: "2026-09-03T00:00:00.000Z",
          },
          draft: "changed",
          history: [],
        }}
        saving={false}
        onChange={() => {}}
        onSave={() => {}}
        onLink={() => {}}
        onSplit={() => {}}
        onReload={() => {}}
        onRenameTitle={async () => null}
      />,
    );
    expect(html).toContain('aria-label="Document title"');
    expect(html).toContain('value="Brief"');
    expect(html).not.toContain("<small>Brief.text</small>");
    expect(html).toContain("Unsaved changes");
    expect(html).not.toContain('disabled=""');
    expect(html).not.toMatch(/\breadOnly=""/i);
  });
});
