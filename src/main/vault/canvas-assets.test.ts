import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importCanvasAssets, MAX_ASSET_BYTES, readWorkspaceAsset } from "./canvas-assets";
import { createWorkspaceEntry, syncLocalWorkspace } from "./local-workspace";

const roots: string[] = [];
afterEach(async () =>
  Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))),
);

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

async function board() {
  const root = await mkdtemp(path.join(os.tmpdir(), "coach-canvas-assets-"));
  roots.push(root);
  await syncLocalWorkspace(root, [{ id: "research", name: "Research" }]);
  await createWorkspaceEntry(root, {
    desktopId: "research",
    parentPath: "Files",
    name: "Moodboard",
    kind: "file",
    fileType: "canvas",
  });
  const desktopRoot = path.join(root, "Desktops", "Research-research");
  return { root, desktopRoot };
}

describe("canvas assets", () => {
  it("copies dropped files beside the board with numbered names and never replaces", async () => {
    const { root, desktopRoot } = await board();
    const outside = await mkdtemp(path.join(os.tmpdir(), "coach-canvas-source-"));
    roots.push(outside);
    const source = path.join(outside, "photo.png");
    await writeFile(source, PNG);
    await mkdir(path.join(desktopRoot, "Files", "Moodboard.assets"));
    await writeFile(path.join(desktopRoot, "Files", "Moodboard.assets", "photo.png"), "taken");

    const result = await importCanvasAssets(root, {
      desktopId: "research",
      canvasPath: "Files/Moodboard.canvas",
      items: [
        { kind: "path", path: source },
        { kind: "path", path: source },
        { kind: "path", path: outside },
      ],
    });
    expect(result.assetsFolder).toBe("Files/Moodboard.assets");
    expect(result.items[0]).toMatchObject({
      ok: true,
      name: "photo 1.png",
      relativePath: "Files/Moodboard.assets/photo 1.png",
      vaultPath: "Desktops/Research-research/Files/Moodboard.assets/photo 1.png",
      mime: "image/png",
      origin: source,
    });
    expect(result.items[1]).toMatchObject({ ok: true, name: "photo 2.png" });
    expect(result.items[2]).toMatchObject({ ok: false });
    expect(
      await readFile(path.join(desktopRoot, "Files", "Moodboard.assets", "photo.png"), "utf8"),
    ).toBe("taken");
    expect((await readdir(path.join(desktopRoot, "Files", "Moodboard.assets"))).sort()).toEqual([
      "photo 1.png",
      "photo 2.png",
      "photo.png",
    ]);
  });

  it("writes clipboard bytes and fetched images, refusing anything that is not an image or PDF", async () => {
    const { root } = await board();
    const fetcher = async (url: string) => ({
      bytes: new Uint8Array(PNG),
      mime: "image/png",
      finalUrl: url,
    });
    const result = await importCanvasAssets(
      root,
      {
        desktopId: "research",
        canvasPath: "Files/Moodboard.canvas",
        items: [
          { kind: "bytes", name: "", mime: "image/png", base64: PNG.toString("base64") },
          { kind: "bytes", name: "notes.txt", mime: "text/plain", base64: PNG.toString("base64") },
          { kind: "url", url: "https://example.com/pictures/hero.png?x=1" },
          { kind: "url", url: "http://example.com/hero.png" },
        ],
      },
      fetcher,
    );
    expect(result.items[0]).toMatchObject({ ok: true, mime: "image/png" });
    expect((result.items[0] as { name: string }).name).toMatch(/^Pasted image .*\.png$/);
    expect(result.items[1]).toMatchObject({ ok: false });
    expect(result.items[2]).toMatchObject({
      ok: true,
      name: "hero.png",
      url: "https://example.com/pictures/hero.png?x=1",
    });
    expect(result.items[3]).toMatchObject({ ok: false });
    const asset = await readWorkspaceAsset(root, {
      desktopId: "research",
      path: "Desktops/Research-research/Files/Moodboard.assets/hero.png",
      scope: "vault",
    });
    expect(asset.mime).toBe("image/png");
    expect(asset.size).toBe(PNG.byteLength);
    expect(asset.dataUrl).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
    const byDesktop = await readWorkspaceAsset(root, {
      desktopId: "research",
      path: "Files/Moodboard.assets/hero.png",
      scope: "desktop",
    });
    expect(byDesktop.vaultPath).toBe("Desktops/Research-research/Files/Moodboard.assets/hero.png");
  });

  it("only serves images and PDFs inside the connected folder", async () => {
    const { root, desktopRoot } = await board();
    await writeFile(path.join(desktopRoot, "Files", "notes.md"), "# hi");
    await expect(
      readWorkspaceAsset(root, { desktopId: "research", path: "Files/notes.md", scope: "desktop" }),
    ).rejects.toThrow(/images and PDFs/);
    await expect(
      readWorkspaceAsset(root, { desktopId: "research", path: "../outside.png", scope: "vault" }),
    ).rejects.toThrow();
    await expect(
      readWorkspaceAsset(root, {
        desktopId: "research",
        path: ".coach/workspace.json",
        scope: "vault",
      }),
    ).rejects.toThrow();
    await expect(
      readWorkspaceAsset(root, {
        desktopId: "research",
        path: "Files/missing.png",
        scope: "desktop",
      }),
    ).rejects.toThrow();
    expect(MAX_ASSET_BYTES).toBeGreaterThan(1024 * 1024);
  });

  it("refuses to add files to documents other than boards", async () => {
    const { root, desktopRoot } = await board();
    await writeFile(path.join(desktopRoot, "Files", "notes.md"), "# hi");
    await expect(
      importCanvasAssets(root, {
        desktopId: "research",
        canvasPath: "Files/notes.md",
        items: [
          { kind: "bytes", name: "a.png", mime: "image/png", base64: PNG.toString("base64") },
        ],
      }),
    ).rejects.toThrow(/Canvas or Study Board/);
  });
});
