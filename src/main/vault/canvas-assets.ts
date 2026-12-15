import { constants as fsConstants } from "node:fs";
import { copyFile, lstat, mkdir, open, readdir, readFile, realpath, rm } from "node:fs/promises";
import path from "node:path";
import {
  canvasAssetsFolder,
  extensionOf,
  isImageName,
  isPdfName,
  vaultPathForDesktopEntry,
} from "../../shared/coach-canvas";
import type {
  CanvasAssetImportItem,
  CanvasAssetImportResult,
  ImportCanvasAssetsInput,
  ImportCanvasAssetsResult,
  ReadWorkspaceAssetInput,
  WorkspaceAsset,
} from "../../shared/contracts";
import { nextAvailableName } from "../../shared/entry-names";
import { assertPathWithinRoot, sanitizeFileComponent } from "./atomic-note";
import {
  desktopWorkspaceContext,
  mutateWorkspace,
  normalizeWorkspacePath,
  resolveExistingWorkspacePath,
  validateEntryName,
} from "./local-workspace";

/** Largest file handed to the renderer as a data URL. */
export const MAX_ASSET_BYTES = 32 * 1024 * 1024;
/** Largest file copied from disk beside a board. */
export const MAX_IMPORT_FILE_BYTES = 256 * 1024 * 1024;
export const MAX_IMPORT_ITEMS = 50;
export const UNSUPPORTED_ASSET_MESSAGE = "Coach can show images and PDFs here.";
export const ASSET_TOO_LARGE_MESSAGE = "This file is too large to show inside Coach.";

const MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
};

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/avif": ".avif",
  "image/bmp": ".bmp",
  "image/svg+xml": ".svg",
  "image/x-icon": ".ico",
  "image/vnd.microsoft.icon": ".ico",
  "application/pdf": ".pdf",
};

export interface RemoteAsset {
  bytes: Uint8Array;
  mime: string;
  finalUrl: string;
}

/** Supplied by the main process; tests inject their own so nothing touches the network. */
export type RemoteAssetFetcher = (url: string, maxBytes: number) => Promise<RemoteAsset>;

export function assetMime(name: string): string | null {
  return MIME_BY_EXTENSION[extensionOf(name)] ?? null;
}

function isViewableName(name: string): boolean {
  return isImageName(name) || isPdfName(name);
}

function assetName(rawName: string, fallbackExtension: string): string {
  const extension = extensionOf(rawName) || fallbackExtension;
  const stem = extension ? rawName.slice(0, rawName.length - extension.length) : rawName;
  const cleaned = sanitizeFileComponent(stem);
  const base = cleaned === "saved-page" && !stem.trim() ? "Pasted" : cleaned;
  return validateEntryName(`${base}${extension}`);
}

function timestampName(prefix: string, extension: string): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${prefix} ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}.${pad(now.getMinutes())}${extension}`;
}

async function resolveVaultFile(root: string, vaultPath: string) {
  const normalized = normalizeWorkspacePath(vaultPath);
  if (!normalized) throw new Error("That workspace path is not allowed.");
  const target = path.join(root, ...normalized.split("/"));
  assertPathWithinRoot(root, target);
  let cursor = root;
  let stats = await lstat(cursor);
  for (const segment of normalized.split("/")) {
    cursor = path.join(cursor, segment);
    stats = await lstat(cursor);
    if (stats.isSymbolicLink()) throw new Error("Linked workspace items are not supported.");
  }
  if (!stats.isFile()) throw new Error("That file is unavailable.");
  const canonical = await realpath(target);
  assertPathWithinRoot(root, canonical);
  return { target: canonical, stats, vaultPath: normalized };
}

/**
 * Serves an image or PDF to the trusted renderer as a data URL. The shell's CSP allows only
 * `'self'` and `data:` images, so bytes travel through IPC rather than through any file URL.
 */
export async function readWorkspaceAsset(
  workspaceRoot: string,
  input: ReadWorkspaceAssetInput,
): Promise<WorkspaceAsset> {
  try {
    const root = await realpath(workspaceRoot);
    const resolved =
      input.scope === "desktop"
        ? await (async () => {
            const context = await resolveExistingWorkspacePath(
              workspaceRoot,
              { desktopId: input.desktopId, relativePath: input.path },
              "file",
            );
            return {
              target: context.target,
              stats: context.targetStats,
              vaultPath: vaultPathForDesktopEntry(context.desktop.folderName, context.relativePath),
            };
          })()
        : await resolveVaultFile(root, input.path);
    const name = path.basename(resolved.target);
    const mime = assetMime(name);
    if (!mime) throw new Error(UNSUPPORTED_ASSET_MESSAGE);
    if (resolved.stats.size > MAX_ASSET_BYTES) throw new Error(ASSET_TOO_LARGE_MESSAGE);
    const bytes = await readFile(resolved.target);
    return {
      name,
      vaultPath: resolved.vaultPath,
      mime,
      size: bytes.byteLength,
      updatedAt: resolved.stats.mtime.toISOString(),
      dataUrl: `data:${mime};base64,${bytes.toString("base64")}`,
    };
  } catch (error) {
    if (error instanceof Error && !error.message.includes(workspaceRoot)) throw error;
    throw new Error("Coach could not open that local file.");
  }
}

async function ensureAssetsFolder(desktopRoot: string, assetsRelative: string): Promise<string> {
  const target = path.join(desktopRoot, ...assetsRelative.split("/"));
  assertPathWithinRoot(desktopRoot, target);
  try {
    const stats = await lstat(target);
    if (stats.isSymbolicLink() || !stats.isDirectory())
      throw new Error("The board's assets folder is not a folder. Rename that item first.");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await mkdir(target, { recursive: false });
  }
  const canonical = await realpath(target);
  assertPathWithinRoot(desktopRoot, canonical);
  return canonical;
}

async function writeExclusive(target: string, bytes: Uint8Array): Promise<void> {
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(
      target,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
      0o600,
    );
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (error) {
    await handle?.close().catch(() => undefined);
    handle = undefined;
    await rm(target, { force: true }).catch(() => undefined);
    throw error;
  }
  await handle.close();
}

interface ImportContext {
  desktopRoot: string;
  folderName: string;
  assetsDirectory: string;
  assetsRelative: string;
  taken: Set<string>;
  fetcher?: RemoteAssetFetcher;
}

function success(
  context: ImportContext,
  finalName: string,
  size: number,
  extra: { origin?: string; url?: string } = {},
): CanvasAssetImportResult {
  const relativePath = `${context.assetsRelative}/${finalName}`;
  return {
    ok: true,
    name: finalName,
    relativePath,
    vaultPath: vaultPathForDesktopEntry(context.folderName, relativePath),
    size,
    mime: assetMime(finalName) ?? "application/octet-stream",
    ...extra,
  };
}

async function importPath(context: ImportContext, sourcePath: string) {
  const name = path.basename(sourcePath);
  const stats = await lstat(sourcePath);
  if (stats.isSymbolicLink()) throw new Error("Linked items are not supported.");
  if (stats.isDirectory())
    throw new Error("Folders cannot sit on a board. Add the files inside it instead.");
  if (!stats.isFile()) throw new Error("Only files can be added to a board.");
  if (stats.size > MAX_IMPORT_FILE_BYTES) throw new Error("That file is too large for a board.");
  const canonical = await realpath(sourcePath);
  // A file already beside the board is referenced as is rather than copied a second time.
  if (path.dirname(canonical) === context.assetsDirectory) {
    return success(context, path.basename(canonical), stats.size);
  }
  const desired = assetName(name, "");
  const finalName = nextAvailableName(desired, context.taken);
  const target = path.join(context.assetsDirectory, finalName);
  assertPathWithinRoot(context.desktopRoot, target);
  await copyFile(canonical, target, fsConstants.COPYFILE_EXCL);
  context.taken.add(finalName.toLocaleLowerCase());
  return success(context, finalName, stats.size, { origin: canonical });
}

async function importBytes(context: ImportContext, rawName: string, mime: string, base64: string) {
  const extension = EXTENSION_BY_MIME[mime.toLowerCase()] ?? extensionOf(rawName);
  if (!extension || !isViewableName(`asset${extension}`))
    throw new Error("Only images and PDFs can be added from the clipboard.");
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.byteLength) throw new Error("The clipboard image was empty.");
  if (bytes.byteLength > MAX_ASSET_BYTES) throw new Error("That image is too large for a board.");
  const desired = assetName(rawName.trim() || timestampName("Pasted image", extension), extension);
  const finalName = nextAvailableName(desired, context.taken);
  const target = path.join(context.assetsDirectory, finalName);
  assertPathWithinRoot(context.desktopRoot, target);
  await writeExclusive(target, bytes);
  context.taken.add(finalName.toLocaleLowerCase());
  return success(context, finalName, bytes.byteLength);
}

async function importUrl(context: ImportContext, url: string) {
  if (!context.fetcher) throw new Error("Saving from the web is not available here.");
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password)
    throw new Error("Only HTTPS images can be saved to a board.");
  const remote = await context.fetcher(parsed.href, MAX_ASSET_BYTES);
  const mime = remote.mime.split(";")[0]?.trim().toLowerCase() ?? "";
  const extension = EXTENSION_BY_MIME[mime] ?? extensionOf(parsed.pathname);
  if (!extension || !isViewableName(`asset${extension}`))
    throw new Error("That address is not an image or PDF.");
  if (!remote.bytes.byteLength || remote.bytes.byteLength > MAX_ASSET_BYTES)
    throw new Error("That image is too large for a board.");
  const pathName = decodeURIComponent(parsed.pathname.split("/").pop() ?? "");
  const desired = assetName(
    pathName && extensionOf(pathName) ? pathName : timestampName(parsed.hostname, extension),
    extension,
  );
  const finalName = nextAvailableName(desired, context.taken);
  const target = path.join(context.assetsDirectory, finalName);
  assertPathWithinRoot(context.desktopRoot, target);
  await writeExclusive(target, remote.bytes);
  context.taken.add(finalName.toLocaleLowerCase());
  return success(context, finalName, remote.bytes.byteLength, { url: remote.finalUrl });
}

function itemName(item: CanvasAssetImportItem): string {
  if (item.kind === "path") return path.basename(item.path);
  if (item.kind === "bytes") return item.name;
  try {
    return new URL(item.url).hostname;
  } catch {
    return item.url;
  }
}

/**
 * Copies files beside a board into `<board>.assets/`. Nothing is ever replaced: names are
 * numbered around what is already there and every write is exclusive. One failing item reports
 * its reason and the rest still land.
 */
export async function importCanvasAssets(
  workspaceRoot: string,
  input: ImportCanvasAssetsInput,
  fetcher?: RemoteAssetFetcher,
): Promise<ImportCanvasAssetsResult> {
  if (input.items.length > MAX_IMPORT_ITEMS)
    throw new Error(`Add up to ${MAX_IMPORT_ITEMS} files to a board at a time.`);
  return mutateWorkspace(workspaceRoot, async () => {
    const canvas = await resolveExistingWorkspacePath(
      workspaceRoot,
      { desktopId: input.desktopId, relativePath: input.canvasPath },
      "file",
    );
    if (!/\.(canvas|study)$/i.test(canvas.relativePath))
      throw new Error("Choose a Canvas or Study Board to add files to.");
    const assetsRelative = canvasAssetsFolder(canvas.relativePath);
    const assetsDirectory = await ensureAssetsFolder(canvas.desktopRoot, assetsRelative);
    const context: ImportContext = {
      desktopRoot: canvas.desktopRoot,
      folderName: canvas.desktop.folderName,
      assetsDirectory,
      assetsRelative,
      taken: new Set((await readdir(assetsDirectory)).map((name) => name.toLocaleLowerCase())),
      fetcher,
    };
    const items: CanvasAssetImportResult[] = [];
    for (const item of input.items) {
      try {
        if (item.kind === "path") items.push(await importPath(context, path.resolve(item.path)));
        else if (item.kind === "bytes")
          items.push(await importBytes(context, item.name, item.mime, item.base64));
        else items.push(await importUrl(context, item.url));
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        items.push({
          ok: false,
          name: itemName(item),
          reason:
            code === "EEXIST"
              ? "Something else claimed that name during the copy."
              : code === "ENOENT"
                ? "That file is no longer at its original location."
                : error instanceof Error && !error.message.includes(workspaceRoot)
                  ? error.message
                  : "That item could not be added.",
        });
      }
    }
    return { assetsFolder: assetsRelative, items };
  });
}

/** Where a board keeps its own copies, resolved for callers that only know the desktop. */
export async function canvasAssetsLocation(
  workspaceRoot: string,
  desktopId: string,
  canvasPath: string,
): Promise<{ folderName: string; assetsFolder: string }> {
  const context = await desktopWorkspaceContext(workspaceRoot, desktopId);
  return {
    folderName: context.desktop.folderName,
    assetsFolder: canvasAssetsFolder(normalizeWorkspacePath(canvasPath)),
  };
}
