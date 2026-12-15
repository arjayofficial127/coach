import { describe, expect, it } from "vitest";
import type { WorkspaceFileDocument } from "../shared/contracts";
import { restoreWorkspaceTab } from "./workspace-drafts";

const original: WorkspaceFileDocument = {
  desktopId: "desk",
  fileType: "markdown",
  relativePath: "Notes/Launch.md",
  name: "Launch.md",
  content: "# Launch\r\n\r\nThursday.\r\n",
  updatedAt: "2026-11-30T00:00:00.000Z",
};
const content = original.content.replace("Thursday", "Friday");
const draft = { document: original, content };

describe("workspace draft recovery", () => {
  it("recovers an unsaved edit without changing the saved file", () => {
    expect(restoreWorkspaceTab(original, draft)).toMatchObject({
      document: original,
      draft: content,
      draftState: "recovered",
    });
  });

  it("retains the original save revision when the disk file changes or disappears", () => {
    for (const latest of [{ ...original, content: "Other edit\r\n" }, null]) {
      expect(restoreWorkspaceTab(latest, draft)).toMatchObject({
        document: original,
        draft: content,
        draftState: "conflict",
      });
    }
  });

  it("opens the saved contents when the recovered draft already reached disk", () => {
    const saved = { ...original, content };
    expect(restoreWorkspaceTab(saved, draft)).toEqual({
      document: saved,
      draft: content,
      history: [],
    });
  });
});
