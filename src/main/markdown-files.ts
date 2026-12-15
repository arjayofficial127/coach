import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { link, mkdir, open, readdir, readFile, realpath, rename, rm } from "node:fs/promises";
import path from "node:path";
import type {
  NativeMarkdownDocument,
  NativeMarkdownOpenResult,
  NativeMarkdownSaveInput,
  NativeMarkdownSaveResult,
  WorkspaceAsset,
} from "../shared/contracts";

export const MAX_MARKDOWN_BYTES = 2_000_000;
export const MARKDOWN_EXTENSIONS = ["md", "markdown", "mdown", "mkd"];
const maxImageBytes = 16_000_000;
const maxFolderDocuments = 40;
const maxFolderEntries = 4000;
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
const markdownEncoding = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const imageMimes: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

export function isMarkdownPath(filename: string): boolean {
  return MARKDOWN_EXTENSIONS.includes(path.extname(filename).slice(1).toLowerCase());
}

function revisionOf(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function readLocalFile(filename: string, limit: number) {
  // Both checks avoid following a newly substituted symlink outside the granted location.
  if ((await realpath(filename)) !== filename) throw new Error("The file path changed on disk.");
  const handle = await open(filename, readFlags);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw new Error("The file is not a supported size.");
    const buffer = Buffer.alloc(info.size + 1);
    let bytesRead = 0;
    while (bytesRead < buffer.length) {
      const read = await handle.read(buffer, bytesRead, buffer.length - bytesRead, bytesRead);
      if (read.bytesRead === 0) break;
      bytesRead += read.bytesRead;
    }
    if (bytesRead !== info.size) throw new Error("The file changed while it was being read.");
    return { bytes: buffer.subarray(0, bytesRead), info };
  } finally {
    await handle.close();
  }
}

function isMissing(error: unknown): boolean {
  return !!error && typeof error === "object" && "code" in error && error.code === "ENOENT";
}

async function readMarkdown(filename: string) {
  const { bytes, info } = await readLocalFile(filename, MAX_MARKDOWN_BYTES);
  let content: string;
  try {
    content = markdownEncoding.decode(bytes);
  } catch {
    throw new Error("This file is not valid UTF-8 Markdown.");
  }
  return { content, revision: revisionOf(bytes), mode: info.mode & 0o777 };
}

function markdownBytes(content: string): Buffer {
  const bytes = Buffer.from(content, "utf8");
  if (bytes.length > MAX_MARKDOWN_BYTES) throw new Error("Markdown files must be under 2 MB.");
  return bytes;
}

function insideDirectory(directory: string, filename: string): boolean {
  const relativePath = path.relative(directory, filename);
  return (
    relativePath !== ".." &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  );
}

async function writeAtomically(
  filename: string,
  data: Buffer | string,
  mode: number,
  publish: (temporary: string) => Promise<void>,
): Promise<void> {
  const directory = path.dirname(filename);
  const temporary = path.join(directory, `.coach-${randomUUID()}.tmp`);
  try {
    const handle = await open(temporary, "wx", mode);
    try {
      await handle.chmod(mode);
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if ((await realpath(directory)) !== directory)
      throw new Error("The destination folder changed.");
    await publish(temporary);
  } finally {
    await rm(temporary, { force: true });
  }
}

interface AccessGrant {
  id: string;
  path: string;
  directory: string;
}

function isAccessGrant(value: unknown): value is AccessGrant {
  return (
    !!value &&
    typeof value === "object" &&
    "id" in value &&
    typeof value.id === "string" &&
    /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value.id) &&
    "path" in value &&
    typeof value.path === "string" &&
    path.isAbsolute(value.path) &&
    isMarkdownPath(value.path) &&
    "directory" in value &&
    typeof value.directory === "string" &&
    path.isAbsolute(value.directory) &&
    insideDirectory(value.directory, value.path)
  );
}

export class MarkdownFiles {
  private readonly grants = new Map<string, AccessGrant>();
  private accessReady: Promise<void> | null = null;
  private grantWrites = Promise.resolve();
  private readonly activeWrites = new Set<string>();

  constructor(private readonly accessFile?: string) {}

  private async loadAccess(): Promise<void> {
    if (!this.accessFile) return;
    try {
      const stored: unknown = JSON.parse(await readFile(this.accessFile, "utf8"));
      if (Array.isArray(stored)) {
        for (const entry of stored) if (isAccessGrant(entry)) this.grants.set(entry.id, entry);
      }
    } catch (error) {
      if (!isMissing(error) && !(error instanceof SyntaxError)) throw error;
    }
  }

  private async grant(filename: string, directory = path.dirname(filename)): Promise<string> {
    this.accessReady ??= this.loadAccess();
    await this.accessReady;
    const existing = [...this.grants.values()].find((grant) => grant.path === filename);
    if (
      existing &&
      (existing.directory === directory || !insideDirectory(directory, existing.directory))
    ) {
      return existing.id;
    }
    const id = existing?.id ?? randomUUID();
    this.grants.set(id, { id, path: filename, directory });
    if (this.accessFile) {
      const accessFile = this.accessFile;
      const write = this.grantWrites.then(async () => {
        await mkdir(path.dirname(accessFile), { recursive: true, mode: 0o700 });
        const data = JSON.stringify([...this.grants.values()]);
        await writeAtomically(accessFile, data, 0o600, (temporary) =>
          rename(temporary, accessFile),
        );
      });
      this.grantWrites = write.catch(() => undefined);
      // An open file is still useful when its restore information could not be persisted.
      await write.catch((error: unknown) =>
        console.error("Could not store Markdown file access", error),
      );
    }
    return id;
  }

  private async authorizedGrant(id: string): Promise<AccessGrant> {
    this.accessReady ??= this.loadAccess();
    await this.accessReady;
    const grant = this.grants.get(id);
    if (!grant) throw new Error("Open this Markdown file before editing it.");
    return grant;
  }

  async authorizedPath(id: string): Promise<string> {
    return (await this.authorizedGrant(id)).path;
  }

  private document(id: string, filename: string, content: string, revision: string) {
    return { id, name: path.basename(filename), path: filename, content, revision };
  }

  async openGranted(
    paths: readonly string[],
    requested: boolean,
    directory?: string,
  ): Promise<NativeMarkdownOpenResult> {
    const result: NativeMarkdownOpenResult = { requested, documents: [], errors: [] };
    for (const selected of new Set(paths)) {
      try {
        const filename = await realpath(selected);
        if (!isMarkdownPath(filename)) throw new Error("Choose a Markdown file.");
        if (directory && !insideDirectory(directory, filename))
          throw new Error("The Markdown file is outside the selected folder.");
        const { content, revision } = await readMarkdown(filename);
        const id = await this.grant(filename, directory);
        if (!result.documents.some((document) => document.id === id)) {
          result.documents.push(this.document(id, filename, content, revision));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unable to open the file.";
        result.errors.push(`${path.basename(selected)}: ${message}`);
      }
    }
    return result;
  }

  async read(id: string): Promise<NativeMarkdownDocument> {
    const filename = await this.authorizedPath(id);
    const { content, revision } = await readMarkdown(filename);
    return this.document(id, filename, content, revision);
  }

  async save({
    id,
    revision,
    content,
  }: NativeMarkdownSaveInput): Promise<NativeMarkdownSaveResult> {
    const filename = await this.authorizedPath(id);
    if (this.activeWrites.has(filename)) return { status: "conflict" };
    this.activeWrites.add(filename);
    try {
      const current = await readMarkdown(filename).catch((error: unknown) => {
        if (isMissing(error)) return null;
        throw error;
      });
      if (!current || current.revision !== revision) return { status: "conflict" };
      if (content === current.content) {
        return { status: "saved", document: this.document(id, filename, content, revision) };
      }
      const bytes = markdownBytes(content);
      let changed = false;
      await writeAtomically(filename, bytes, current.mode, async (temporary) => {
        const latest = await readMarkdown(filename).catch((error: unknown) => {
          if (isMissing(error)) return null;
          throw error;
        });
        if (!latest || latest.revision !== revision) changed = true;
        else await rename(temporary, filename);
      });
      return changed
        ? { status: "conflict" }
        : { status: "saved", document: this.document(id, filename, content, revisionOf(bytes)) };
    } finally {
      this.activeWrites.delete(filename);
    }
  }

  async saveAsGranted(
    selected: string,
    content: string,
    sourceId?: string,
  ): Promise<NativeMarkdownDocument> {
    const withExtension = path.extname(selected) ? selected : `${selected}.md`;
    if (!isMarkdownPath(withExtension))
      throw new Error("Choose a Markdown filename ending in .md.");
    const directory = await realpath(path.dirname(withExtension));
    const filename = path.join(directory, path.basename(withExtension));
    if (sourceId && (await this.authorizedPath(sourceId)) === filename) {
      throw new Error("Choose a different filename for the copy.");
    }
    if (this.activeWrites.has(filename)) throw new Error("Another save is already in progress.");
    this.activeWrites.add(filename);
    try {
      const bytes = markdownBytes(content);
      const existing = await readMarkdown(filename).catch((error: unknown) => {
        if (isMissing(error)) return null;
        throw error;
      });
      if (existing && filename !== path.resolve(selected) && !path.extname(selected)) {
        throw new Error("That Markdown file already exists. Choose it explicitly to replace it.");
      }
      await writeAtomically(filename, bytes, existing?.mode ?? 0o600, async (temporary) => {
        if (!existing) {
          await link(temporary, filename);
          return;
        }
        if ((await readMarkdown(filename)).revision !== existing.revision) {
          throw new Error("The destination changed while the copy was being saved.");
        }
        await rename(temporary, filename);
      });
      return this.document(await this.grant(filename), filename, content, revisionOf(bytes));
    } finally {
      this.activeWrites.delete(filename);
    }
  }

  async openFolderGranted(selected: string): Promise<NativeMarkdownOpenResult> {
    const root = await realpath(selected);
    const directories = [root];
    const paths: string[] = [];
    const errors: string[] = [];
    let visited = 0;
    while (directories.length && paths.length < maxFolderDocuments && visited < maxFolderEntries) {
      const directory = directories.shift();
      if (!directory || (await realpath(directory).catch(() => null)) !== directory) continue;
      const entries = await readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
        errors.push(`Could not read ${path.basename(directory)}: ${String(error)}`);
        return [];
      });
      entries.sort((left, right) => left.name.localeCompare(right.name));
      for (const entry of entries) {
        if (++visited > maxFolderEntries || paths.length >= maxFolderDocuments) break;
        if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
        const filename = path.join(directory, entry.name);
        if (entry.isDirectory()) directories.push(filename);
        else if (entry.isFile() && isMarkdownPath(entry.name)) paths.push(filename);
      }
    }
    const result = await this.openGranted(paths, true, root);
    result.errors.push(...errors);
    if (paths.length >= maxFolderDocuments || visited >= maxFolderEntries) {
      result.errors.push(
        "Folder opening is limited to the first 40 Markdown files and 4,000 entries.",
      );
    } else if (!paths.length) {
      result.errors.push("No Markdown files were found in this folder.");
    }
    return result;
  }

  private async relativeFile(
    id: string,
    reference: string,
  ): Promise<{ filename: string; directory: string } | null> {
    const grant = await this.authorizedGrant(id);
    try {
      const relative = decodeURIComponent(reference.split(/[?#]/, 1)[0] ?? "");
      if (/[:\\\0]/.test(relative) || path.isAbsolute(relative)) return null;
      const filename = await realpath(path.resolve(path.dirname(grant.path), relative));
      return insideDirectory(grant.directory, filename)
        ? { filename, directory: grant.directory }
        : null;
    } catch {
      return null;
    }
  }

  async openRelative(id: string, reference: string): Promise<NativeMarkdownOpenResult> {
    const file = await this.relativeFile(id, reference);
    return file && isMarkdownPath(file.filename)
      ? this.openGranted([file.filename], true, file.directory)
      : {
          requested: true,
          documents: [],
          errors: ["The linked Markdown file could not be opened."],
        };
  }

  async readImage(id: string, reference: string): Promise<WorkspaceAsset | null> {
    const file = await this.relativeFile(id, reference);
    if (!file) return null;
    const { filename } = file;
    try {
      const mime = imageMimes[path.extname(filename).toLowerCase()];
      if (!mime) return null;
      const { bytes, info } = await readLocalFile(filename, maxImageBytes);
      return {
        name: path.basename(filename),
        vaultPath: reference,
        mime,
        size: bytes.length,
        updatedAt: info.mtime.toISOString(),
        dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
      };
    } catch {
      return null;
    }
  }
}
