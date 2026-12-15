import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MarkdownFiles } from "./markdown-files";
import {
  forwardedMarkdownLaunch,
  MarkdownLaunchInbox,
  markdownLaunchFromArguments,
} from "./markdown-launch";

describe("native Markdown files", () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "coach-markdown-"));
  });

  afterEach(async () => rm(directory, { recursive: true, force: true }));

  it("authorizes originals and preserves exact bytes and mode through read and save", async () => {
    const filename = path.join(directory, "Existing.md");
    const registry = path.join(directory, "profile", "markdown-files.json");
    const original = "\ufeff# Existing\r\n\r\nPrior line with trailing spaces  \n";
    await writeFile(filename, original);
    if (process.platform !== "win32") await chmod(filename, 0o640);
    const before = await stat(filename);
    const service = new MarkdownFiles(registry);
    const result = await service.openGranted([filename, filename], true);
    const doc = result.documents[0];
    if (!doc) throw new Error("Expected the selected Markdown file to open.");
    expect(result.errors).toEqual([]);
    expect(result.documents).toHaveLength(1);
    expect(doc.content).toBe(original);
    await expect(service.save(doc)).resolves.toEqual({ status: "saved", document: doc });
    expect((await stat(filename)).ino).toBe(before.ino);
    await expect(new MarkdownFiles(registry).read(doc.id)).resolves.toEqual(doc);
    const edited = `${original}A new line\r\n`;
    await expect(service.save({ ...doc, content: edited })).resolves.toMatchObject({
      status: "saved",
    });
    expect(await readFile(filename)).toEqual(Buffer.from(edited));
    if (process.platform !== "win32") expect((await stat(filename)).mode & 0o777).toBe(0o640);
  });

  it("refuses to overwrite external edits and can save the draft as a separate file", async () => {
    const filename = path.join(directory, "Original.md");
    await writeFile(filename, "Version A\n");
    const service = new MarkdownFiles();
    const doc = (await service.openGranted([filename], true)).documents[0];
    if (!doc) throw new Error("Expected the selected Markdown file to open.");
    await writeFile(filename, "Version B\n");
    await expect(service.save({ ...doc, content: "My draft" })).resolves.toEqual({
      status: "conflict",
    });
    await expect(service.saveAsGranted(filename, "My draft", doc.id)).rejects.toThrow(
      "different filename",
    );
    const copy = await service.saveAsGranted(path.join(directory, "Copy"), "My draft", doc.id);
    expect(copy.path).toBe(path.join(directory, "Copy.md"));
    expect(await readFile(copy.path, "utf8")).toBe("My draft");
    expect(await readFile(filename, "utf8")).toBe("Version B\n");
    await expect(service.saveAsGranted(path.join(directory, "Copy"), "overwrite")).rejects.toThrow(
      "already exists",
    );
  });

  it("accepts only authorized Markdown and images inside the document folder", async () => {
    const project = path.join(directory, "project");
    await mkdir(project);
    const filename = path.join(project, "Notes.md");
    await writeFile(filename, "# Notes");
    const invalid = path.join(project, "Invalid.md");
    await writeFile(invalid, Buffer.from([0xff, 0xfe, 0x00]));
    const outside = path.join(directory, "outside.png");
    await writeFile(outside, Buffer.from([137, 80, 78, 71]));
    if (process.platform !== "win32") await symlink(outside, path.join(project, "Outside.png"));
    const local = path.join(project, "Local image.png");
    await writeFile(local, Buffer.from([137, 80, 78, 71]));
    const service = new MarkdownFiles();
    const result = await service.openGranted([filename, invalid], true);
    expect(result.errors).toEqual(["Invalid.md: This file is not valid UTF-8 Markdown."]);
    const doc = result.documents[0];
    if (!doc) throw new Error("Expected the selected Markdown file to open.");
    await expect(service.read("unknown")).rejects.toThrow("Open this Markdown file");
    await expect(service.readImage(doc.id, "Local%20image.png")).resolves.toMatchObject({
      mime: "image/png",
    });
    await expect(service.readImage(doc.id, "Outside.png")).resolves.toBeNull();
    await expect(service.readImage(doc.id, "../outside.png")).resolves.toBeNull();
  });

  it("opens originals in a selected folder and resolves relative Markdown links", async () => {
    const nested = path.join(directory, "nested");
    await mkdir(nested);
    await writeFile(path.join(directory, "A.md"), "# A");
    await writeFile(path.join(nested, "Second File.markdown"), "# B");
    await writeFile(path.join(nested, "Ignore.txt"), "Skip this");
    const service = new MarkdownFiles();
    const result = await service.openFolderGranted(directory);
    expect(result.errors).toEqual([]);
    expect(result.documents.map((doc) => doc.name)).toEqual(["A.md", "Second File.markdown"]);
    const first = result.documents[0];
    if (!first) throw new Error("Expected the selected Markdown folder to open.");
    await expect(
      service.openRelative(first.id, "nested/Second%20File.markdown#b"),
    ).resolves.toMatchObject({
      documents: [{ name: "Second File.markdown", content: "# B" }],
      errors: [],
    });
  });
});

describe("native Markdown launch", () => {
  it("handles blank requests, command-line files, desktop file URLs and second instances", () => {
    const directory = path.resolve("documents");
    expect(markdownLaunchFromArguments(["Coach", "--markdown-editor"], directory)).toEqual({
      requested: true,
      paths: [],
    });
    const first = markdownLaunchFromArguments(
      ["Coach", "--open-url", "https://example.com/site.md", "A.md", "--", "-B.markdown"],
      directory,
    );
    expect(first.paths).toEqual([
      path.join(directory, "A.md"),
      path.join(directory, "-B.markdown"),
    ]);
    const second = forwardedMarkdownLaunch({
      markdown: { requested: true, paths: ["relative.md", path.join(directory, "C.md")] },
    });
    const inbox = new MarkdownLaunchInbox();
    inbox.enqueue(first);
    if (!second) throw new Error("Expected a second-instance Markdown request.");
    inbox.enqueue(second);
    expect(inbox.take()).toEqual({
      requested: true,
      paths: [...first.paths, path.join(directory, "C.md")],
    });
    expect(inbox.take()).toEqual({ requested: false, paths: [] });
  });
});
