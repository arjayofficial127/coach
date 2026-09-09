import { describe, expect, it } from "vitest";
import {
  parentFolderOf,
  pasteDestination,
  planClipboardPaste,
  type WorkspaceClipboard,
} from "./workspace-clipboard-model";

const file = { relativePath: "2026/September 2026/Tuesday.md", kind: "file" as const };
const folder = { relativePath: "2026/September 2026", kind: "folder" as const };

describe("pasteDestination", () => {
  it("pastes inside a selected folder", () => {
    expect(pasteDestination(folder, "Inbox")).toBe("2026/September 2026");
  });

  it("pastes beside a selected file", () => {
    expect(pasteDestination(file, "Inbox")).toBe("2026/September 2026");
  });

  it("pastes beside a file at the desktop root", () => {
    expect(pasteDestination({ relativePath: "Notes.md", kind: "file" }, "Inbox")).toBe("");
  });

  it("falls back to the folder in view when nothing is selected", () => {
    expect(pasteDestination(null, "Inbox")).toBe("Inbox");
    expect(parentFolderOf("Notes.md")).toBe("");
  });
});

describe("planClipboardPaste", () => {
  const cut = (items: WorkspaceClipboard["items"]): WorkspaceClipboard => ({
    mode: "cut",
    desktopId: "desk",
    items,
  });

  it("copies without restriction, even beside the original", () => {
    const clipboard: WorkspaceClipboard = {
      mode: "copy",
      desktopId: "desk",
      items: [{ relativePath: "Notes/a.md", name: "a.md", kind: "file" }],
    };
    expect(planClipboardPaste(clipboard, "Notes")).toMatchObject({
      operation: "copy",
      moving: clipboard.items,
      rejected: [],
    });
  });

  it("refuses to move an item into the folder it already sits in", () => {
    const plan = planClipboardPaste(
      cut([{ relativePath: "Notes/a.md", name: "a.md", kind: "file" }]),
      "Notes",
    );
    expect(plan.moving).toEqual([]);
    expect(plan.rejected[0]?.reason).toBe("Already in this folder.");
  });

  it("refuses to move a folder into itself or its own subtree", () => {
    const item = { relativePath: "Notes", name: "Notes", kind: "folder" as const };
    expect(planClipboardPaste(cut([item]), "Notes").rejected[0]?.reason).toMatch(/inside itself/);
    expect(planClipboardPaste(cut([item]), "Notes/Deep").rejected[0]?.reason).toMatch(
      /inside itself/,
    );
  });

  it("moves the items it can and explains the rest", () => {
    const plan = planClipboardPaste(
      cut([
        { relativePath: "Notes/a.md", name: "a.md", kind: "file" },
        { relativePath: "Inbox/b.md", name: "b.md", kind: "file" },
      ]),
      "Notes",
    );
    expect(plan.moving.map((item) => item.name)).toEqual(["b.md"]);
    expect(plan.rejected.map((entry) => entry.item.name)).toEqual(["a.md"]);
  });
});
