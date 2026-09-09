import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyWorkspacePaste, type PasteContext, planWorkspacePaste } from "./workspace-paste";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function workspace() {
  const root = await mkdtemp(path.join(os.tmpdir(), "lattice-paste-"));
  roots.push(root);
  const destination = path.join(root, "Notes");
  const source = path.join(root, "Source");
  await mkdir(destination);
  await mkdir(source);
  const context = (): PasteContext => ({ destination, desktopRoot: root, taken: new Set() });
  return { root, destination, source, context };
}

async function contextWith(destination: string, desktopRoot: string): Promise<PasteContext> {
  return {
    destination,
    desktopRoot,
    taken: new Set((await readdir(destination)).map((name) => name.toLocaleLowerCase())),
  };
}

describe("workspace paste", () => {
  it("scans without writing anything", async () => {
    const { destination, source } = await workspace();
    await writeFile(path.join(destination, "note.md"), "existing", "utf8");
    await writeFile(path.join(source, "note.md"), "incoming", "utf8");

    const context = await contextWith(destination, path.dirname(destination));
    const plan = await planWorkspacePaste(context, [
      { origin: "workspace", path: path.join(source, "note.md") },
    ]);

    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ name: "note.md", finalName: "note 1.md", conflict: true });
    expect(await readdir(destination)).toEqual(["note.md"]);
    expect(await readFile(path.join(destination, "note.md"), "utf8")).toBe("existing");
  });

  it("never replaces an existing file and fills the lowest free number", async () => {
    const { destination, source } = await workspace();
    for (const name of ["note.md", "note 1.md", "note 2.md", "note 4.md"]) {
      await writeFile(path.join(destination, name), name, "utf8");
    }
    await writeFile(path.join(source, "note.md"), "incoming", "utf8");

    const context = await contextWith(destination, path.dirname(destination));
    const plan = await planWorkspacePaste(context, [
      { origin: "workspace", path: path.join(source, "note.md") },
    ]);
    const results = await applyWorkspacePaste(context, plan);

    expect(results[0]).toMatchObject({ finalName: "note 3.md", pasted: true });
    expect(await readFile(path.join(destination, "note 3.md"), "utf8")).toBe("incoming");
    expect(await readFile(path.join(destination, "note.md"), "utf8")).toBe("note.md");
  });

  it("numbers two identically named sources pasted together", async () => {
    const { destination, source, root } = await workspace();
    const second = path.join(root, "Other");
    await mkdir(second);
    await writeFile(path.join(source, "note.md"), "first", "utf8");
    await writeFile(path.join(second, "note.md"), "second", "utf8");

    const context = await contextWith(destination, root);
    const plan = await planWorkspacePaste(context, [
      { origin: "workspace", path: path.join(source, "note.md") },
      { origin: "workspace", path: path.join(second, "note.md") },
    ]);
    const results = await applyWorkspacePaste(context, plan);

    expect(results.map((item) => item.finalName)).toEqual(["note.md", "note 1.md"]);
    expect(await readFile(path.join(destination, "note.md"), "utf8")).toBe("first");
    expect(await readFile(path.join(destination, "note 1.md"), "utf8")).toBe("second");
  });

  it("copies a folder tree and reports what it pasted", async () => {
    const { destination, source, root } = await workspace();
    await mkdir(path.join(source, "Trip", "Day 1"), { recursive: true });
    await writeFile(path.join(source, "Trip", "plan.md"), "plan", "utf8");
    await writeFile(path.join(source, "Trip", "Day 1", "log.md"), "log", "utf8");

    const context = await contextWith(destination, root);
    const plan = await planWorkspacePaste(context, [
      { origin: "workspace", path: path.join(source, "Trip") },
    ]);
    const results = await applyWorkspacePaste(context, plan);

    expect(results[0]).toMatchObject({ kind: "folder", finalName: "Trip", pasted: true });
    expect(await readFile(path.join(destination, "Trip", "Day 1", "log.md"), "utf8")).toBe("log");
  });

  it("blocks a folder pasted into itself and still pastes the rest", async () => {
    const { destination, source, root } = await workspace();
    await writeFile(path.join(source, "keep.md"), "keep", "utf8");

    const context = await contextWith(destination, root);
    const plan = await planWorkspacePaste(context, [
      { origin: "workspace", path: destination },
      { origin: "workspace", path: path.join(source, "keep.md") },
    ]);
    const results = await applyWorkspacePaste(context, plan);

    expect(results[0]?.blocked).toMatch(/inside itself/);
    expect(results[1]).toMatchObject({ finalName: "keep.md", pasted: true });
  });

  it("reports an unreadable source instead of failing the whole paste", async () => {
    const { destination, source, root } = await workspace();
    await writeFile(path.join(source, "keep.md"), "keep", "utf8");

    const context = await contextWith(destination, root);
    const plan = await planWorkspacePaste(context, [
      { origin: "external", path: path.join(source, "missing.md") },
      { origin: "workspace", path: path.join(source, "keep.md") },
    ]);
    const results = await applyWorkspacePaste(context, plan);

    expect(results[0]?.blocked).toBeTruthy();
    expect(results[0]?.pasted).toBeUndefined();
    expect(results[1]?.pasted).toBe(true);
  });
});

describe("workspace move", () => {
  it("relocates a file and leaves nothing behind", async () => {
    const { destination, source, root } = await workspace();
    await writeFile(path.join(source, "note.md"), "moving", "utf8");

    const context = await contextWith(destination, root);
    const sources = [{ origin: "workspace" as const, path: path.join(source, "note.md") }];
    const plan = await planWorkspacePaste(context, sources, "move");
    const results = await applyWorkspacePaste(context, plan, "move");

    expect(results[0]).toMatchObject({ finalName: "note.md", pasted: true, moved: true });
    expect(await readFile(path.join(destination, "note.md"), "utf8")).toBe("moving");
    expect(await readdir(source)).toEqual([]);
  });

  it("moves a folder tree", async () => {
    const { destination, source, root } = await workspace();
    await mkdir(path.join(source, "Trip"));
    await writeFile(path.join(source, "Trip", "plan.md"), "plan", "utf8");

    const context = await contextWith(destination, root);
    const plan = await planWorkspacePaste(
      context,
      [{ origin: "workspace", path: path.join(source, "Trip") }],
      "move",
    );
    const results = await applyWorkspacePaste(context, plan, "move");

    expect(results[0]).toMatchObject({ moved: true });
    expect(await readFile(path.join(destination, "Trip", "plan.md"), "utf8")).toBe("plan");
    expect(await readdir(source)).toEqual([]);
  });

  it("numbers a moved file instead of replacing the one already there", async () => {
    const { destination, source, root } = await workspace();
    await writeFile(path.join(destination, "note.md"), "existing", "utf8");
    await writeFile(path.join(source, "note.md"), "moving", "utf8");

    const context = await contextWith(destination, root);
    const sources = [{ origin: "workspace" as const, path: path.join(source, "note.md") }];
    const plan = await planWorkspacePaste(context, sources, "move");
    const results = await applyWorkspacePaste(context, plan, "move");

    expect(results[0]).toMatchObject({ finalName: "note 1.md", moved: true });
    expect(await readFile(path.join(destination, "note.md"), "utf8")).toBe("existing");
    expect(await readFile(path.join(destination, "note 1.md"), "utf8")).toBe("moving");
    expect(await readdir(source)).toEqual([]);
  });

  it("reports a move into the folder the item already sits in, and writes nothing", async () => {
    const { destination, root } = await workspace();
    await writeFile(path.join(destination, "note.md"), "settled", "utf8");

    const context = await contextWith(destination, root);
    const plan = await planWorkspacePaste(
      context,
      [{ origin: "workspace", path: path.join(destination, "note.md") }],
      "move",
    );

    expect(plan[0]?.blocked).toBe("Already in this folder.");
    expect(await readdir(destination)).toEqual(["note.md"]);
  });

  it("copies rather than moves a file from outside the workspace", async () => {
    const { destination, source, root } = await workspace();
    await writeFile(path.join(source, "outside.md"), "external", "utf8");

    const context = await contextWith(destination, root);
    const plan = await planWorkspacePaste(
      context,
      [{ origin: "external", path: path.join(source, "outside.md") }],
      "move",
    );
    const results = await applyWorkspacePaste(context, plan, "move");

    expect(results[0]).toMatchObject({ pasted: true });
    expect(results[0]?.moved).toBeUndefined();
    expect(await readFile(path.join(source, "outside.md"), "utf8")).toBe("external");
  });
});
