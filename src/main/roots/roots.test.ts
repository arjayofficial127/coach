import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { exportRoot, importRoot } from "./root-archive";
import { RootStore, runtimePath } from "./root-store";

let fixture: string;
let install: string;
let first: string;
let second: string;

beforeEach(async () => {
  fixture = await mkdtemp(path.join(os.tmpdir(), "coach-root-test-"));
  install = path.join(fixture, "install");
  first = path.join(fixture, "Root A");
  second = path.join(fixture, "Root B");
  await Promise.all([install, first, second].map((folder) => mkdir(folder)));
});

afterEach(async () => {
  await rm(fixture, { recursive: true, force: true });
});

async function write(directory: string, filename: string, content: string) {
  const target = path.join(directory, filename);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

describe("portable Coach roots", () => {
  it("adopts the original folder and keeps its profile separate from other roots", async () => {
    await write(install, "vault.json", JSON.stringify({ version: 1, directory: first }));
    await write(install, "profiles.json", "legacy profiles");
    await write(install, "Partitions/lattice-shell/Local Storage/settings", "dark layout");
    await write(first, "Desktops/J/Notes/Plan.md", "original note");
    const store = new RootStore(install);
    expect(store.legacyRoot()).toBe(first);
    const original = store.add(first, true);
    const other = store.add(second, true);
    expect(new RootStore(install).active?.id).toBe(other.id);
    await expect(readFile(path.join(runtimePath(second), "profiles.json"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(
      readFile(
        path.join(runtimePath(first), "chromium/Partitions/lattice-shell/Local Storage/settings"),
        "utf8",
      ),
    ).resolves.toBe("dark layout");
    await expect(readFile(path.join(install, "profiles.json"), "utf8")).resolves.toBe(
      "legacy profiles",
    );
    store.activate(original.id);
    expect(new RootStore(install).active?.id).toBe(original.id);
    await expect(readFile(path.join(first, "Desktops/J/Notes/Plan.md"), "utf8")).resolves.toBe(
      "original note",
    );
  });

  it("exports and restores workspace files, browser state and empty folders to a fresh root", async () => {
    const store = new RootStore(install);
    store.add(first);
    await write(first, "Desktops/J/Planner/Tasks.md", "portable task");
    await write(
      runtimePath(first),
      "chromium/Partitions/lattice-shell/Local Storage/settings",
      "portable layout",
    );
    await write(
      runtimePath(first),
      "chromium/Partitions/lattice-shell/Cache/stale",
      "can regenerate",
    );
    await mkdir(path.join(first, "Desktops/J/Empty"));
    const archive = path.join(fixture, "Coach.zip");
    await exportRoot(first, archive);
    await expect(exportRoot(first, archive)).rejects.toThrow("already exists");
    const { root: restored } = await importRoot(archive, fixture);
    store.add(restored);
    expect(restored).not.toBe(first);
    await expect(
      readFile(path.join(restored, "Desktops/J/Planner/Tasks.md"), "utf8"),
    ).resolves.toBe("portable task");
    await expect(
      readFile(
        path.join(
          runtimePath(restored),
          "chromium/Partitions/lattice-shell/Local Storage/settings",
        ),
        "utf8",
      ),
    ).resolves.toBe("portable layout");
    await expect(readdir(path.join(restored, "Desktops/J/Empty"))).resolves.toEqual([]);
    await expect(
      readdir(path.join(runtimePath(restored), "chromium/Partitions/lattice-shell/Cache")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("opens a manually zipped root folder at its portable storage", async () => {
    const wrapper = path.join(fixture, "Wrapper");
    const original = path.join(wrapper, "Portable");
    await mkdir(original, { recursive: true });
    new RootStore(install).add(original);
    await write(original, "Plan.md", "wrapped root note");
    const archive = path.join(fixture, "Portable.zip");
    await exportRoot(wrapper, archive);
    const { root, directory } = await importRoot(archive, fixture);
    expect(root).toBe(path.join(directory, "Portable"));
    await expect(readFile(path.join(root, "Plan.md"), "utf8")).resolves.toBe("wrapped root note");
    await expect(readdir(path.join(runtimePath(root), "chromium"))).resolves.toEqual([]);
  });

  it("rejects nested roots and removes failed extractions", async () => {
    const store = new RootStore(install);
    store.add(first);
    const child = path.join(first, "nested");
    await mkdir(child);
    expect(() => store.add(child)).toThrow("standalone folder");
    const archive = path.join(fixture, "Broken.zip");
    await writeFile(archive, "invalid ZIP");
    await expect(importRoot(archive, fixture)).rejects.toThrow();
    expect((await readdir(fixture)).sort()).toEqual(["Broken.zip", "Root A", "Root B", "install"]);
  });
});
