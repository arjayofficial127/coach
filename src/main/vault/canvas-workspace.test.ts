import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newCoachCanvas, parseCoachCanvas, writeCoachCanvas } from "../../shared/coach-canvas";
import {
  createWorkspaceEntry,
  listWorkspaceDirectory,
  listWorkspaceFileRevisions,
  readWorkspaceFile,
  readWorkspaceFileRevision,
  saveWorkspaceFile,
  snapshotWorkspaceFile,
  syncLocalWorkspace,
} from "./local-workspace";

const roots: string[] = [];
afterEach(async () =>
  Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))),
);

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

async function workspace() {
  const root = await mkdtemp(path.join(os.tmpdir(), "coach-canvas-workspace-"));
  roots.push(root);
  await syncLocalWorkspace(root, [{ id: "research", name: "Research" }]);
  return { root, desktopRoot: path.join(root, "Desktops", "Research-research") };
}

describe("canvas boards in the local workspace", () => {
  it("creates and reopens a versioned Study Board", async () => {
    const { root } = await workspace();
    const created = await createWorkspaceEntry(root, {
      desktopId: "research",
      parentPath: "Files",
      name: "Reading",
      kind: "file",
      fileType: "study",
    });
    const input = { desktopId: "research", relativePath: "Files/Reading.study" };
    expect(created.created).toMatchObject({ fileType: "study", relativePath: input.relativePath });
    const document = await readWorkspaceFile(root, input);
    const board = parseCoachCanvas(document.content);
    expect(board?.coach.version).toBe(1);
    if (!board) throw new Error("Missing study board");
    const study = {
      mode: "list",
      active: "review",
      views: [{ id: "review", name: "Review", order: [] }],
    };
    await saveWorkspaceFile(root, {
      ...input,
      expectedUpdatedAt: document.updatedAt,
      content: writeCoachCanvas({ ...board, coach: { ...board.coach, study } }),
    });
    expect(parseCoachCanvas((await readWorkspaceFile(root, input)).content)?.coach.study).toEqual(
      study,
    );
  });

  it("creates an empty JSON Canvas board and validates every save", async () => {
    const { root } = await workspace();
    const listing = await createWorkspaceEntry(root, {
      desktopId: "research",
      parentPath: "Files",
      name: "Moodboard",
      kind: "file",
      fileType: "canvas",
    });
    const entry = listing.entries.find((item) => item.name === "Moodboard.canvas");
    expect(entry).toMatchObject({ fileType: "canvas", kind: "file" });
    const document = await readWorkspaceFile(root, {
      desktopId: "research",
      relativePath: "Files/Moodboard.canvas",
    });
    expect(document.fileType).toBe("canvas");
    const parsed = parseCoachCanvas(document.content);
    expect(parsed?.nodes).toEqual([]);
    expect(parsed?.coach.layers).toHaveLength(1);

    await expect(
      saveWorkspaceFile(root, {
        desktopId: "research",
        relativePath: "Files/Moodboard.canvas",
        content: JSON.stringify({ nodes: [{ id: "broken" }] }),
        expectedUpdatedAt: document.updatedAt,
      }),
    ).rejects.toThrow(/JSON Canvas/);

    const board = writeCoachCanvas({
      ...newCoachCanvas(),
      nodes: [{ id: "a", type: "text", text: "Hello", x: 0, y: 0, width: 200, height: 100 }],
    });
    const saved = await saveWorkspaceFile(root, {
      desktopId: "research",
      relativePath: "Files/Moodboard.canvas",
      content: board,
      expectedUpdatedAt: document.updatedAt,
    });
    expect(parseCoachCanvas(saved.content)?.nodes).toHaveLength(1);
  });

  it("lists images and PDFs as viewable files that open without content and refuse saves", async () => {
    const { root, desktopRoot } = await workspace();
    await writeFile(path.join(desktopRoot, "Files", "photo.PNG"), PNG);
    await writeFile(path.join(desktopRoot, "Files", "paper.pdf"), "%PDF-1.4");
    await writeFile(path.join(desktopRoot, "Files", "data.bin"), "x");
    const listing = await listWorkspaceDirectory(root, {
      desktopId: "research",
      relativePath: "Files",
    });
    expect(listing.entries.map((entry) => [entry.name, entry.fileType])).toEqual([
      ["data.bin", "other"],
      ["paper.pdf", "pdf"],
      ["photo.PNG", "image"],
    ]);
    const image = await readWorkspaceFile(root, {
      desktopId: "research",
      relativePath: "Files/photo.PNG",
    });
    expect(image).toMatchObject({ fileType: "image", content: "", size: PNG.byteLength });
    await expect(
      saveWorkspaceFile(root, {
        desktopId: "research",
        relativePath: "Files/photo.PNG",
        content: "nope",
        expectedUpdatedAt: image.updatedAt,
      }),
    ).rejects.toThrow(/\.study files/);
    await expect(
      readWorkspaceFile(root, { desktopId: "research", relativePath: "Files/data.bin" }),
    ).rejects.toThrow(/\.study files/);
  });

  it("keeps named snapshots beside automatic versions and never prunes them", async () => {
    const { root } = await workspace();
    await createWorkspaceEntry(root, {
      desktopId: "research",
      parentPath: "",
      name: "Plan",
      kind: "file",
      fileType: "markdown",
    });
    const target = { desktopId: "research", relativePath: "Plan.md" };
    let document = await readWorkspaceFile(root, target);
    document = await saveWorkspaceFile(root, {
      ...target,
      content: "# Plan v1",
      expectedUpdatedAt: document.updatedAt,
    });
    const pinned = await snapshotWorkspaceFile(root, { ...target, label: "  Before review " });
    expect(pinned.label).toBe("Before review");
    await expect(snapshotWorkspaceFile(root, { ...target, label: "   " })).rejects.toThrow(
      /Name the snapshot/,
    );
    for (const version of [2, 3, 4]) {
      document = await saveWorkspaceFile(root, {
        ...target,
        content: `# Plan v${version}`,
        expectedUpdatedAt: document.updatedAt,
      });
    }
    const revisions = await listWorkspaceFileRevisions(root, target);
    expect(revisions.filter((revision) => revision.label)).toHaveLength(1);
    expect(revisions.find((revision) => revision.label)?.id).toBe(pinned.id);
    expect(revisions.length).toBe(5);
    const restored = await readWorkspaceFileRevision(root, { ...target, revisionId: pinned.id });
    expect(restored.content).toBe("# Plan v1");
    expect(restored.label).toBe("Before review");
    const historyDirectory = path.join(root, ".coach", "history", "research", "Plan.md");
    expect(
      (await readdir(historyDirectory)).filter((name) => name.endsWith(".pin.json.gz")),
    ).toHaveLength(1);
  });
});
