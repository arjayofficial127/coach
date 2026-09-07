import { describe, expect, it, vi } from "vitest";
import type {
  LatticeApi,
  WorkspaceDirectoryEntry,
  WorkspaceFileDocument,
} from "../shared/contracts";
import {
  acceptSavedDocument,
  extendTextToLine,
  insertMarkdown,
  loadWorkspaceIndex,
  noteBody,
  noteReferences,
  parseWorkspaceEditorMode,
  parseWorkspaceOpenTabsState,
  renamedWorkspacePath,
  renameWorkspaceTabs,
  reorderWorkspaceFolderEntries,
  resolveNoteReference,
  sortWorkspaceFolderEntries,
  textLineRange,
  textLineSelection,
  workspaceEditorModeStorageKey,
  workspaceErrorMessage,
  workspaceFolderCounts,
  workspaceTitle,
} from "./local-workspace-model";

const file = (relativePath: string): WorkspaceDirectoryEntry => ({
  id: relativePath,
  relativePath,
  name: relativePath.split("/").pop() ?? "",
  kind: "file",
  fileType: "markdown",
  size: 10,
  updatedAt: "2026-09-03T00:00:00.000Z",
});
const document: WorkspaceFileDocument = {
  desktopId: "research",
  relativePath: "Brief.md",
  name: "Brief.md",
  fileType: "markdown",
  content: "old",
  updatedAt: "2026-09-03T00:00:00.000Z",
};
describe("workspace view model", () => {
  it("sorts folder contents by useful fields while keeping folders first", () => {
    const entries = [
      { ...file("zeta.md"), updatedAt: "2026-09-01T00:00:00.000Z" },
      { ...file("Alpha.md"), updatedAt: "2026-09-03T00:00:00.000Z" },
      {
        ...file("Projects"),
        kind: "folder" as const,
        fileType: "other" as const,
        updatedAt: "2026-09-02T00:00:00.000Z",
      },
    ];
    expect(sortWorkspaceFolderEntries(entries, "name-asc").map((entry) => entry.name)).toEqual([
      "Projects",
      "Alpha.md",
      "zeta.md",
    ]);
    expect(sortWorkspaceFolderEntries(entries, "name-desc").map((entry) => entry.name)).toEqual([
      "Projects",
      "zeta.md",
      "Alpha.md",
    ]);
    expect(sortWorkspaceFolderEntries(entries, "modified-desc").map((entry) => entry.name)).toEqual(
      ["Projects", "Alpha.md", "zeta.md"],
    );
    expect(sortWorkspaceFolderEntries(entries, "modified-asc").map((entry) => entry.name)).toEqual([
      "Projects",
      "zeta.md",
      "Alpha.md",
    ]);
    expect(
      sortWorkspaceFolderEntries(entries, "manual", ["zeta.md", "Projects", "Alpha.md"]).map(
        (entry) => entry.name,
      ),
    ).toEqual(["zeta.md", "Projects", "Alpha.md"]);
  });

  it("moves a manually sorted folder row before or after its target", () => {
    expect(
      reorderWorkspaceFolderEntries(["a", "b", "c"], ["a", "b", "c"], "a", "c", "after"),
    ).toEqual(["b", "c", "a"]);
    expect(reorderWorkspaceFolderEntries([], ["a", "b", "c"], "c", "a", "before")).toEqual([
      "c",
      "a",
      "b",
    ]);
  });
  it("restores a bounded, valid set of open file tabs", () => {
    expect(
      parseWorkspaceOpenTabsState(
        JSON.stringify({
          paths: ["2026.md", "Notes/Plan.md", "2026.md"],
          activePath: "Notes/Plan.md",
        }),
      ),
    ).toEqual({ paths: ["2026.md", "Notes/Plan.md"], activePath: "Notes/Plan.md" });
    expect(parseWorkspaceOpenTabsState('{"paths":"invalid"}')).toEqual({
      paths: [],
      activePath: null,
    });
    expect(parseWorkspaceOpenTabsState("not-json")).toEqual({ paths: [], activePath: null });
  });
  it("defaults new files to View and scopes saved editor modes per file", () => {
    expect(parseWorkspaceEditorMode(null)).toBe("view");
    expect(parseWorkspaceEditorMode("invalid")).toBe("view");
    expect(parseWorkspaceEditorMode("view")).toBe("view");
    expect(parseWorkspaceEditorMode("code")).toBe("code");
    expect(workspaceEditorModeStorageKey("desktop-a", "Notes/Brief.md")).toBe(
      "coach.workspace.editor-mode.v1:desktop-a:Notes/Brief.md",
    );
  });
  it("extends a plain-text canvas only to the clicked line", () => {
    expect(extendTextToLine("This is good right?", 10)).toEqual({
      content: `This is good right?${"\n".repeat(10)}`,
      cursor: "This is good right?".length + 10,
    });
    expect(extendTextToLine("first\nsecond", 1)).toBeNull();
    expect(extendTextToLine("first\nsecond", 0)).toBeNull();
  });
  it("remaps renamed folders without touching drafts, history, or similarly prefixed siblings", () => {
    const tab = {
      document: { ...document, relativePath: "Notes/Project/Brief.md" },
      draft: "unsaved [[Notes/Project/Link]]",
      history: [{ content: "previous", savedAt: document.updatedAt }],
    };
    const next = renameWorkspaceTabs([tab], "Notes/Project", "Notes/Research")[0]!;
    expect(next.document.relativePath).toBe("Notes/Research/Brief.md");
    expect(next.draft).toBe(tab.draft);
    expect(next.history).toBe(tab.history);
    expect(next.document.updatedAt).toBe(tab.document.updatedAt);
    expect(renamedWorkspacePath("Notes/Projects/Other.md", "Notes/Project", "Notes/Research")).toBe(
      "Notes/Projects/Other.md",
    );
    expect(workspaceTitle("Brief.text")).toBe("Brief");
    expect(workspaceTitle("v1.2", "folder")).toBe("v1.2");
  });
  it("keeps private filesystem paths out of diagnostics while retaining known repair messages", () => {
    const fallback = "Could not save. Your draft is still open.";
    for (const message of [
      "EPERM: rename 'C:\\Private\\Vault\\note.md'",
      "ENOENT: open '/private/vault/note.md'",
      "Error invoking remote method 'workspace:save-file': Error: secret device information",
    ])
      expect(workspaceErrorMessage(new Error(message), fallback)).toBe(fallback);
    const known = "This file changed outside Coach. Reopen it before saving your edits.";
    expect(
      workspaceErrorMessage(
        new Error(`Error invoking remote method 'workspace:save-file': Error: ${known}`),
        fallback,
      ),
    ).toBe(known);
    expect(workspaceErrorMessage(null, fallback)).toBe(fallback);
  });
  it("keeps edits typed while a save was in flight", () => {
    const result = acceptSavedDocument(
      { document, draft: "newer draft", history: [] },
      { ...document, content: "submitted", updatedAt: "2026-09-03T01:00:00.000Z" },
      "submitted",
    );
    expect(result.draft).toBe("newer draft");
    expect(result.document.content).toBe("submitted");
    expect(result.history[0]?.content).toBe("old");
    expect(
      acceptSavedDocument(
        { document, draft: "submitted", history: [] },
        { ...document, content: "submitted" },
        "submitted",
      ).draft,
    ).toBe("submitted");
  });
  it("supports nested relative, root, extensionless and unambiguous note links", () => {
    const entries = [file("Notes/Brief.md"), file("Board.coach"), file("Other/Brief.md")];
    expect(resolveNoteReference("[[bad", "", entries).kind).toBe("missing");
    expect(resolveNoteReference("Brief", "Notes/Source.md", entries)).toEqual({
      kind: "file",
      entry: entries[0],
    });
    expect(resolveNoteReference("../Board.coach", "Notes/Source.md", entries)).toEqual({
      kind: "file",
      entry: entries[1],
    });
    expect(resolveNoteReference("Brief", "Source.md", entries).kind).toBe("ambiguous");
    expect(resolveNoteReference("Notes/Brief.md#Heading", "Source.md", entries).kind).toBe("file");
    expect(resolveNoteReference("https://example.com", "", entries).kind).toBe("url");
    expect(resolveNoteReference("#Heading", "Notes/Source.md", entries).kind).toBe("anchor");
  });
  it.each([
    "file:///C:/private/secret.md",
    "C:\\private\\secret.md",
    "javascript:alert(1)",
    "data:text/html,hello",
    "//server/private",
    "/private",
    "../../outside.md",
    "%2e%2e/%2e%2e/outside",
    ".coach/private",
    "https://user:secret@example.com",
  ])("blocks unsafe target %s", (target) => {
    expect(resolveNoteReference(target, "Notes/Source.md", []).kind).toBe("blocked");
  });
  it("ignores frontmatter and code references, preserves the rest, and inserts selected blocks", () => {
    expect(
      noteReferences(
        '---\nsecret: "[[ignore]]"\n---\n[[Brief|Alias]] [Source](https://example.com) `[[code]]`\n```\n[[code]]\n```',
      ),
    ).toEqual([
      { target: "Brief", label: "Alias" },
      { target: "https://example.com", label: "Source" },
    ]);
    expect(noteBody("---\nkind: note\n---\n# Hello")).toBe("# Hello");
    expect(insertMarkdown("Hello world", 6, 11, "**$selection**")).toEqual({
      content: "Hello **world**",
      cursor: 15,
    });
  });
  it("resolves a cursor row and the four contextual selection scopes", () => {
    const content = "first\r\nsecond\r\nthird";
    expect(textLineRange(content, 9)).toEqual({ line: 1, start: 7, end: 13, belowStart: 15 });
    expect(textLineSelection(content, 9, "row")).toEqual({ start: 7, end: 13 });
    expect(textLineSelection(content, 9, "all")).toEqual({ start: 0, end: 20 });
    expect(textLineSelection(content, 9, "above")).toEqual({ start: 0, end: 7 });
    expect(textLineSelection(content, 9, "below")).toEqual({ start: 15, end: 20 });
  });
  it("indexes nested files through the broker and marks skipped oversized documents", async () => {
    const rootFiles = [
      { ...file("Notes"), kind: "folder" as const },
      { ...file("Large.md"), size: 150000 },
    ];
    const listDirectory = vi.fn(async ({ relativePath }: { relativePath: string }) => ({
      desktopId: "research",
      desktopName: "Research",
      folderName: "Research",
      relativePath,
      breadcrumbs: [],
      entries: relativePath ? [file("Notes/Brief.md")] : rootFiles,
    }));
    const readFile = vi.fn(async () => ({ ...document, relativePath: "Notes/Brief.md" }));
    const api = { listDirectory, readFile } as unknown as LatticeApi["localWorkspace"];
    const index = await loadWorkspaceIndex(api, "research", new AbortController().signal);
    expect(listDirectory).toHaveBeenCalledTimes(2);
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(index.entries).toHaveLength(3);
    expect(index.partial).toBe(true);
    const controller = new AbortController();
    controller.abort();
    await expect(loadWorkspaceIndex(api, "other", controller.signal)).rejects.toThrow("cancelled");
  });
  it("reports direct and recursive file and folder counts independently", () => {
    const folder = (relativePath: string): WorkspaceDirectoryEntry => ({
      ...file(relativePath),
      kind: "folder",
      fileType: "other",
      size: 0,
    });
    const inbox = folder("Inbox");
    const project = folder("Inbox/Project");
    const archive = folder("Inbox/Project/Archive");
    const index = {
      directories: {
        "": {
          desktopId: "research",
          desktopName: "Research",
          folderName: "Research",
          relativePath: "",
          breadcrumbs: [],
          entries: [inbox],
        },
        Inbox: {
          desktopId: "research",
          desktopName: "Research",
          folderName: "Research",
          relativePath: "Inbox",
          breadcrumbs: [],
          entries: [file("Inbox/Direct.md"), file("Inbox/image.png"), project],
        },
        "Inbox/Project": {
          desktopId: "research",
          desktopName: "Research",
          folderName: "Research",
          relativePath: "Inbox/Project",
          breadcrumbs: [],
          entries: [file("Inbox/Project/Nested.text"), archive],
        },
        "Inbox/Project/Archive": {
          desktopId: "research",
          desktopName: "Research",
          folderName: "Research",
          relativePath: "Inbox/Project/Archive",
          breadcrumbs: [],
          entries: [file("Inbox/Project/Archive/Old.coach")],
        },
      },
      entries: [
        inbox,
        file("Inbox/Direct.md"),
        file("Inbox/image.png"),
        project,
        file("Inbox/Project/Nested.text"),
        archive,
        file("Inbox/Project/Archive/Old.coach"),
      ],
      documents: {},
      partial: false,
    };

    expect(workspaceFolderCounts(index, "Inbox")).toEqual({
      directFiles: 2,
      totalFiles: 4,
      directFolders: 1,
      totalFolders: 2,
      directComplete: true,
      totalComplete: true,
    });
    const { "Inbox/Project/Archive": _missing, ...incompleteDirectories } = index.directories;
    expect(
      workspaceFolderCounts({ ...index, directories: incompleteDirectories }, "Inbox")
        .totalComplete,
    ).toBe(false);
  });
});
