import { createHash, randomUUID } from "node:crypto";
import { constants as fsConstants, type Stats } from "node:fs";
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import { isCoachBoard, newCoachBoard, newCoachPlanner } from "../../shared/coach-board";
import {
  coachCanvasProblem,
  isImageName,
  isPdfName,
  newCoachCanvas,
  writeCoachCanvas,
} from "../../shared/coach-canvas";
import type {
  CaptureDesktopInboxInput,
  CreateWorkspaceEntryInput,
  CreateWorkspaceEntryResult,
  DesktopFileItem,
  DesktopFolderArea,
  DesktopFolderInput,
  DesktopFolderSummary,
  LocalWorkspaceSnapshot,
  PasteWorkspaceEntriesInput,
  PasteWorkspaceResult,
  PasteWorkspaceSource,
  ReadWorkspaceFileRevisionInput,
  RenameWorkspaceEntryInput,
  RenameWorkspaceEntryResult,
  SaveWorkspaceFileInput,
  SnapshotWorkspaceFileInput,
  WorkspaceDirectoryEntry,
  WorkspaceDirectoryListing,
  WorkspaceEditableFileType,
  WorkspaceFileDocument,
  WorkspaceFileRevision,
  WorkspaceFileRevisionDocument,
  WorkspaceFileType,
  WorkspacePathInput,
} from "../../shared/contracts";
import { firstLineTitle } from "../../shared/note-title";
import {
  assertPathWithinRoot,
  publishNewFileWithAvailableName,
  replaceFileAtomically,
  sanitizeFileComponent,
} from "./atomic-note";
import { applyWorkspacePaste, pasteSummary, planWorkspacePaste } from "./workspace-paste";

const COACH_DIRECTORY = ".coach";
const DESKTOPS_DIRECTORY = "Desktops";
const AREAS: DesktopFolderArea[] = ["Inbox", "Notes", "Files", "Planner"];
const MAX_DESKTOPS = 12;
const MAX_ITEMS_PER_DESKTOP = 200;
const MAX_DIRECTORY_ITEMS = 500;
const TITLE_PREVIEW_BYTES = 4_096;
const MAX_EDITABLE_BYTES = 2_000_000;
const MAX_RELATIVE_PATH_LENGTH = 500;
const MAX_PATH_SEGMENTS = 24;
const MAX_FILE_REVISIONS = 100;
const MAX_FILE_REVISION_BYTES = 50 * 1024 * 1024;
const MAX_PINNED_REVISIONS = 40;
const PINNED_REVISION_SUFFIX = ".pin.json.gz";
const REVISION_SUFFIX = ".json.gz";
const REVISION_DIRECTORY = "history";
export const UNSUPPORTED_FILE_MESSAGE =
  "Coach can edit .md, .text, .coach, .canvas, and .study files.";
const revisionIdPattern = /^\d{13}-[0-9a-f-]{36}$/;
const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
const EDITABLE_EXTENSIONS: Record<WorkspaceEditableFileType, string> = {
  markdown: ".md",
  text: ".text",
  coach: ".coach",
  canvas: ".canvas",
  study: ".study",
};
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

interface StoredWorkspaceRevision {
  version: 1;
  savedAt: string;
  content: string;
  label?: string;
}

function revisionFileId(name: string): { id: string; pinned: boolean } | null {
  const pinned = name.endsWith(PINNED_REVISION_SUFFIX);
  const id = name.slice(0, -(pinned ? PINNED_REVISION_SUFFIX : REVISION_SUFFIX).length);
  return name.endsWith(REVISION_SUFFIX) && revisionIdPattern.test(id) ? { id, pinned } : null;
}

function revisionDirectory(workspaceRoot: string, desktopId: string, relativePath: string): string {
  return path.join(workspaceRoot, COACH_DIRECTORY, REVISION_DIRECTORY, desktopId, relativePath);
}

function revisionTime(id: string): string {
  const date = new Date(Number(id.slice(0, 13)));
  return Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
}

// Named snapshots are never pruned; only automatic revisions count toward the caps.
async function pruneWorkspaceRevisions(directory: string): Promise<void> {
  const entries = (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && revisionFileId(entry.name)?.pinned === false)
    .sort((left, right) => right.name.localeCompare(left.name));
  const sizes = await Promise.all(
    entries.map(async (entry) => ({
      entry,
      size: (await stat(path.join(directory, entry.name))).size,
    })),
  );
  let retainedBytes = 0;
  await Promise.all(
    sizes.map(async ({ entry, size }, index) => {
      retainedBytes += size;
      if (index >= MAX_FILE_REVISIONS || retainedBytes > MAX_FILE_REVISION_BYTES)
        await rm(path.join(directory, entry.name), { force: true });
    }),
  );
}

async function saveWorkspaceRevision(
  directory: string,
  savedAt: string,
  content: string,
  label?: string,
): Promise<WorkspaceFileRevision> {
  await mkdir(directory, { recursive: true });
  const id = `${Date.parse(savedAt).toString().padStart(13, "0")}-${randomUUID()}`;
  const payload: StoredWorkspaceRevision = label
    ? { version: 1, savedAt, content, label }
    : { version: 1, savedAt, content };
  const target = path.join(directory, `${id}${label ? PINNED_REVISION_SUFFIX : REVISION_SUFFIX}`);
  const bytes = await gzipAsync(JSON.stringify(payload));
  await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
  if (!label) await pruneWorkspaceRevisions(directory);
  return label
    ? { id, savedAt, size: bytes.byteLength, label }
    : { id, savedAt, size: bytes.byteLength };
}

interface WorkspaceManifestDesktop {
  id: string;
  name: string;
  folderName: string;
  areaFolders?: Record<DesktopFolderArea, string>;
}

function areaFolders(desktop: WorkspaceManifestDesktop): Record<DesktopFolderArea, string> {
  return Object.fromEntries(
    AREAS.map((area) => {
      const candidate = desktop.areaFolders?.[area] ?? area;
      return [area, validateEntryName(candidate)];
    }),
  ) as Record<DesktopFolderArea, string>;
}

// Serialize writes in each connected workspace, including renames and capture/refresh metadata.
// Readers remain read-only and may ask the user to refresh during an external filesystem change.
const mutations = new Map<string, Promise<unknown>>();
export async function mutateWorkspace<T>(
  workspaceRoot: string,
  action: () => Promise<T>,
): Promise<T> {
  const canonical = await realpath(workspaceRoot);
  const key = process.platform === "win32" ? canonical.toLowerCase() : canonical;
  const previous = mutations.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(action);
  mutations.set(key, current);
  try {
    return await current;
  } finally {
    if (mutations.get(key) === current) mutations.delete(key);
  }
}

interface WorkspaceManifest {
  version: 1;
  desktops: WorkspaceManifestDesktop[];
}

function validDesktop(input: DesktopFolderInput): boolean {
  return /^[a-zA-Z0-9_-]{1,80}$/.test(input.id) && Boolean(input.name.trim());
}

function desktopFolderName(desktop: DesktopFolderInput): string {
  return `${sanitizeFileComponent(desktop.name)}-${desktop.id.slice(0, 8)}`;
}

function yamlString(input: string): string {
  return JSON.stringify(input.replace(/\r\n?/g, "\n"));
}

function itemId(desktopId: string, area: DesktopFolderArea, name: string): string {
  return createHash("sha256").update(`${desktopId}\0${area}\0${name}`).digest("hex").slice(0, 24);
}

function workspaceEntryId(desktopId: string, relativePath: string): string {
  return createHash("sha256").update(`${desktopId}\0${relativePath}`).digest("hex").slice(0, 24);
}

function hasReservedPathCharacter(value: string, includeSeparators = false): boolean {
  for (const character of value) {
    if (character.charCodeAt(0) <= 31 || '<>:"|?*'.includes(character)) return true;
    if (includeSeparators && (character === "/" || character === "\\")) return true;
  }
  return false;
}

export function normalizeWorkspacePath(input: string): string {
  const value = input.trim().replace(/\\/g, "/");
  if (!value) return "";
  if (value.length > MAX_RELATIVE_PATH_LENGTH || value.startsWith("/") || /^[a-z]:/i.test(value)) {
    throw new Error("Choose a location inside this desktop.");
  }
  const segments = value.split("/");
  if (
    segments.length > MAX_PATH_SEGMENTS ||
    segments.some(
      (segment) =>
        !segment ||
        segment === "." ||
        segment === ".." ||
        segment.startsWith(".") ||
        hasReservedPathCharacter(segment) ||
        segment.endsWith(" ") ||
        segment.endsWith("."),
    )
  ) {
    throw new Error("That workspace path is not allowed.");
  }
  return segments.join("/");
}

export function validateEntryName(input: string): string {
  const name = input.trim();
  if (
    !name ||
    name.length > 120 ||
    name === "." ||
    name === ".." ||
    name.startsWith(".") ||
    hasReservedPathCharacter(name, true) ||
    name.endsWith(".") ||
    WINDOWS_RESERVED_NAMES.test(name)
  ) {
    throw new Error("Use a simple file or folder name without reserved characters.");
  }
  return name;
}

// Read only the head of a listed text file, so a list can show each file's own first line.
async function readEntryTitle(target: string, fileType: WorkspaceFileType) {
  if (fileType !== "markdown" && fileType !== "text") return "";
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(target, fsConstants.O_RDONLY);
    const buffer = Buffer.alloc(TITLE_PREVIEW_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, TITLE_PREVIEW_BYTES, 0);
    return firstLineTitle(buffer.subarray(0, bytesRead).toString("utf8"));
  } catch {
    return "";
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export function workspaceFileType(name: string): WorkspaceFileType {
  const lower = name.toLowerCase();
  if (lower.endsWith(".md")) return "markdown";
  if (lower.endsWith(".text")) return "text";
  if (lower.endsWith(".coach")) return "coach";
  if (lower.endsWith(".study")) return "study";
  if (lower.endsWith(".canvas")) return "canvas";
  if (isImageName(lower)) return "image";
  if (isPdfName(lower)) return "pdf";
  return "other";
}

function ensureFileName(name: string, fileType: WorkspaceEditableFileType): string {
  const extension = EDITABLE_EXTENSIONS[fileType];
  const validated = validateEntryName(name);
  const existingExtension = path.extname(validated).toLowerCase();
  if (!existingExtension) return `${validated}${extension}`;
  if (existingExtension !== extension) {
    throw new Error(`Create ${extension} files with the matching extension.`);
  }
  return validated;
}

function validateCoachContent(content: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("A .coach file must contain valid JSON.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("A .coach file must contain a document object.");
  }
  const candidate = parsed as Record<string, unknown>;
  if (candidate.kind === "board" && !isCoachBoard(candidate)) {
    throw new Error(
      "This .coach board has invalid columns, cards, or dates. Review its JSON before saving.",
    );
  }
  if (
    candidate.version !== 1 ||
    typeof candidate.kind !== "string" ||
    !/^[a-z][a-z0-9-]{0,39}$/.test(candidate.kind)
  ) {
    throw new Error("This .coach object does not match the supported version 1 envelope.");
  }
  if (
    candidate.kind === "document" &&
    (typeof candidate.title !== "string" ||
      candidate.title.length > 200 ||
      typeof candidate.content !== "string")
  ) {
    throw new Error("This .coach document does not match the supported document format.");
  }
}

export async function desktopWorkspaceContext(workspaceRoot: string, desktopId: string) {
  const root = await realpath(workspaceRoot);
  const manifest = await readManifest(root);
  const desktop = manifest.desktops.find((candidate) => candidate.id === desktopId);
  if (!desktop) throw new Error("This desktop is not available in the local workspace.");
  const desktopRoot = path.join(root, DESKTOPS_DIRECTORY, desktop.folderName);
  assertPathWithinRoot(root, desktopRoot);
  const desktopRootStats = await lstat(desktopRoot);
  if (!desktopRootStats.isDirectory() || desktopRootStats.isSymbolicLink()) {
    throw new Error("This desktop folder is unavailable.");
  }
  const canonicalDesktopRoot = await realpath(desktopRoot);
  assertPathWithinRoot(root, canonicalDesktopRoot);
  return { root, desktop, desktopRoot: canonicalDesktopRoot };
}

export async function resolveExistingWorkspacePath(
  workspaceRoot: string,
  input: WorkspacePathInput,
  expected: "file" | "folder",
) {
  const context = await desktopWorkspaceContext(workspaceRoot, input.desktopId);
  const relativePath = normalizeWorkspacePath(input.relativePath);
  const target = relativePath
    ? path.join(context.desktopRoot, ...relativePath.split("/"))
    : context.desktopRoot;
  assertPathWithinRoot(context.desktopRoot, target);
  let inspectedPath = context.desktopRoot;
  let targetStats = await lstat(inspectedPath);
  for (const segment of relativePath ? relativePath.split("/") : []) {
    inspectedPath = path.join(inspectedPath, segment);
    targetStats = await lstat(inspectedPath);
    if (targetStats.isSymbolicLink()) {
      throw new Error("Linked workspace items are not supported.");
    }
  }
  if (expected === "file" ? !targetStats.isFile() : !targetStats.isDirectory()) {
    throw new Error(
      expected === "file" ? "That file is unavailable." : "That folder is unavailable.",
    );
  }
  const canonicalTarget = await realpath(target);
  assertPathWithinRoot(context.desktopRoot, canonicalTarget);
  return { ...context, relativePath, target: canonicalTarget, targetStats };
}

function breadcrumbs(desktopName: string, relativePath: string) {
  const result = [{ name: desktopName, relativePath: "" }];
  const segments = relativePath ? relativePath.split("/") : [];
  let current = "";
  for (const segment of segments) {
    current = current ? `${current}/${segment}` : segment;
    result.push({ name: segment, relativePath: current });
  }
  return result;
}

function initialFileContent(
  name: string,
  fileType: WorkspaceEditableFileType,
  coachKind?: "document" | "board" | "planner",
): string {
  const title = name.slice(0, -EDITABLE_EXTENSIONS[fileType].length);
  if (fileType === "markdown") return "";
  if (fileType === "text") return "";
  if (fileType === "canvas" || fileType === "study") return writeCoachCanvas(newCoachCanvas());
  if (coachKind === "board") return `${JSON.stringify(newCoachBoard(title), null, 2)}\n`;
  if (coachKind === "planner") return `${JSON.stringify(newCoachPlanner(title), null, 2)}\n`;
  return `${JSON.stringify(
    {
      version: 1,
      kind: "document",
      title,
      content: "",
      data: {},
    },
    null,
    2,
  )}\n`;
}

async function writeJsonAtomically(root: string, target: string, value: unknown): Promise<void> {
  assertPathWithinRoot(root, target);
  const temporary = `${target}.${randomUUID()}.tmp`;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(
      temporary,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
      0o600,
    );
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await replaceFileAtomically(temporary, target);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function readManifest(root: string): Promise<WorkspaceManifest> {
  const manifestPath = path.join(root, COACH_DIRECTORY, "workspace.json");
  try {
    const parsed = JSON.parse(await readFile(manifestPath, "utf8")) as Partial<WorkspaceManifest>;
    if (parsed.version !== 1 || !Array.isArray(parsed.desktops)) throw new Error("invalid");
    return {
      version: 1,
      desktops: parsed.desktops.filter((desktop): desktop is WorkspaceManifestDesktop =>
        Boolean(
          desktop &&
            typeof desktop.id === "string" &&
            typeof desktop.name === "string" &&
            typeof desktop.folderName === "string" &&
            /^[a-zA-Z0-9_-]{1,80}$/.test(desktop.id) &&
            desktop.folderName === path.basename(desktop.folderName),
        ),
      ),
    };
  } catch {
    return { version: 1, desktops: [] };
  }
}

async function collectAreaItems(
  root: string,
  desktopId: string,
  area: DesktopFolderArea,
  directory: string,
): Promise<DesktopFileItem[]> {
  const items: DesktopFileItem[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (items.length >= MAX_ITEMS_PER_DESKTOP || entry.name.startsWith(".")) continue;
    const absolutePath = path.join(directory, entry.name);
    assertPathWithinRoot(root, absolutePath);
    const entryStats = await lstat(absolutePath);
    if (entryStats.isSymbolicLink() || (!entryStats.isFile() && !entryStats.isDirectory()))
      continue;
    items.push({
      id: itemId(desktopId, area, entry.name),
      name: entry.name,
      kind: entryStats.isDirectory() ? "folder" : "file",
      area,
      size: entryStats.isFile() ? entryStats.size : 0,
      updatedAt: entryStats.mtime.toISOString(),
    });
  }
  return items;
}

async function desktopSummary(
  root: string,
  desktop: WorkspaceManifestDesktop,
): Promise<DesktopFolderSummary> {
  const desktopRoot = path.join(root, DESKTOPS_DIRECTORY, desktop.folderName);
  const items = (
    await Promise.all(
      AREAS.map((area) =>
        collectAreaItems(
          root,
          desktop.id,
          area,
          path.join(desktopRoot, areaFolders(desktop)[area]),
        ),
      ),
    )
  ).flat();
  items.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  return {
    desktopId: desktop.id,
    desktopName: desktop.name,
    folderName: desktop.folderName,
    inboxCount: items.filter((item) => item.area === "Inbox").length,
    fileCount: items.length,
    items,
  };
}

export async function syncLocalWorkspace(
  workspaceRoot: string,
  rawDesktops: DesktopFolderInput[],
): Promise<LocalWorkspaceSnapshot> {
  return mutateWorkspace(workspaceRoot, () =>
    syncLocalWorkspaceUnlocked(workspaceRoot, rawDesktops),
  );
}

async function syncLocalWorkspaceUnlocked(
  workspaceRoot: string,
  rawDesktops: DesktopFolderInput[],
): Promise<LocalWorkspaceSnapshot> {
  const root = await realpath(workspaceRoot);
  if (!(await stat(root)).isDirectory())
    throw new Error("The selected local folder is unavailable.");
  const desktops = rawDesktops.filter(validDesktop).slice(0, MAX_DESKTOPS);
  const coachRoot = path.join(root, COACH_DIRECTORY);
  const desktopsRoot = path.join(root, DESKTOPS_DIRECTORY);
  assertPathWithinRoot(root, coachRoot);
  assertPathWithinRoot(root, desktopsRoot);
  await Promise.all([
    mkdir(coachRoot, { recursive: true }),
    mkdir(desktopsRoot, { recursive: true }),
  ]);
  const existing = await readManifest(root);
  const existingById = new Map(existing.desktops.map((desktop) => [desktop.id, desktop]));
  const manifest: WorkspaceManifest = {
    version: 1,
    desktops: desktops.map((desktop) => ({
      id: desktop.id,
      name: desktop.name.trim().slice(0, 40),
      folderName: existingById.get(desktop.id)?.folderName ?? desktopFolderName(desktop),
      ...(existingById.get(desktop.id)?.areaFolders
        ? { areaFolders: areaFolders(existingById.get(desktop.id)!) }
        : {}),
    })),
  };
  for (const desktop of manifest.desktops) {
    const desktopRoot = path.join(desktopsRoot, desktop.folderName);
    assertPathWithinRoot(root, desktopRoot);
    await Promise.all(
      AREAS.map((area) =>
        mkdir(path.join(desktopRoot, areaFolders(desktop)[area]), { recursive: true }),
      ),
    );
  }
  await writeJsonAtomically(root, path.join(coachRoot, "workspace.json"), manifest);
  return {
    connected: true,
    rootName: path.basename(root),
    desktops: await Promise.all(manifest.desktops.map((desktop) => desktopSummary(root, desktop))),
  };
}

export async function captureLocalInboxNote(
  workspaceRoot: string,
  input: CaptureDesktopInboxInput,
): Promise<void> {
  return mutateWorkspace(workspaceRoot, () => captureLocalInboxNoteUnlocked(workspaceRoot, input));
}

async function captureLocalInboxNoteUnlocked(
  workspaceRoot: string,
  input: CaptureDesktopInboxInput,
): Promise<void> {
  const root = await realpath(workspaceRoot);
  const manifest = await readManifest(root);
  const desktop = manifest.desktops.find((candidate) => candidate.id === input.desktopId);
  if (!desktop) throw new Error("The desktop folder has not been initialized.");
  const inboxContext = await resolveExistingWorkspacePath(
    root,
    {
      desktopId: input.desktopId,
      relativePath: areaFolders(desktop).Inbox,
    },
    "folder",
  );
  const inbox = inboxContext.target;
  assertPathWithinRoot(root, inbox);
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const baseName = sanitizeFileComponent(input.title);
  const temporary = path.join(inbox, `.${baseName}.${randomUUID()}.tmp`);
  const markdown = [
    "---",
    'coach_type: "inbox-item"',
    `coach_id: ${yamlString(id)}`,
    `desktop_id: ${yamlString(input.desktopId)}`,
    `kind: ${yamlString(input.kind)}`,
    `created_at: ${yamlString(createdAt)}`,
    "---",
    "",
    `# ${input.title.replace(/[\r\n]+/g, " ")}`,
    "",
    input.content.trim(),
    "",
  ].join("\n");
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(
      temporary,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
      0o600,
    );
    await handle.writeFile(markdown, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await publishNewFileWithAvailableName(temporary, inbox, baseName, ".md");
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function resolveWorkspaceSourcePath(
  workspaceRoot: string,
  desktopId: string,
  relativePath: string,
): Promise<string> {
  const context = await desktopWorkspaceContext(workspaceRoot, desktopId);
  const normalized = normalizeWorkspacePath(relativePath);
  if (!normalized) throw new Error("Choose a file or folder to copy.");
  const target = path.join(context.desktopRoot, ...normalized.split("/"));
  assertPathWithinRoot(context.desktopRoot, target);
  const canonical = await realpath(target);
  assertPathWithinRoot(context.desktopRoot, canonical);
  return canonical;
}

export async function pasteWorkspaceEntries(
  workspaceRoot: string,
  input: PasteWorkspaceEntriesInput,
): Promise<PasteWorkspaceResult> {
  return mutateWorkspace(workspaceRoot, () => pasteWorkspaceEntriesUnlocked(workspaceRoot, input));
}

async function pasteWorkspaceEntriesUnlocked(
  workspaceRoot: string,
  input: PasteWorkspaceEntriesInput,
): Promise<PasteWorkspaceResult> {
  const destination = await resolveExistingWorkspacePath(
    workspaceRoot,
    { desktopId: input.desktopId, relativePath: input.relativePath },
    "folder",
  );
  const sources: PasteWorkspaceSource[] = [];
  for (const source of input.sources) {
    sources.push({
      origin: source.origin,
      path:
        source.origin === "workspace"
          ? await resolveWorkspaceSourcePath(workspaceRoot, input.desktopId, source.path)
          : path.resolve(source.path),
    });
  }
  const context = {
    destination: destination.target,
    desktopRoot: destination.desktopRoot,
    taken: new Set((await readdir(destination.target)).map((name) => name.toLocaleLowerCase())),
  };
  const operation = input.operation ?? "copy";
  const planned = await planWorkspacePaste(context, sources, operation);
  const plan = input.filesOnly
    ? planned.map((item) => item.kind === "folder" && !item.blocked
        ? { ...item, blocked: "Attach files individually." }
        : item)
    : planned;
  const conflicts = plan.filter((item) => item.conflict && !item.blocked).length;
  if (input.mode === "scan") {
    return {
      mode: "scan",
      operation,
      plan,
      conflicts,
      pasted: 0,
      blocked: plan.filter((item) => item.blocked).length,
      listing: null,
    };
  }
  const results = await applyWorkspacePaste(context, plan, operation);
  return {
    mode: "apply",
    operation,
    plan: results,
    conflicts,
    ...pasteSummary(results),
    listing: await listWorkspaceDirectory(workspaceRoot, {
      desktopId: input.desktopId,
      relativePath: destination.relativePath,
    }),
  };
}

async function describeWorkspaceEntry(
  desktopId: string,
  relativePath: string,
  target: string,
  stats: Stats,
): Promise<WorkspaceDirectoryEntry> {
  const name = path.basename(target);
  const fileType = stats.isFile() ? workspaceFileType(name) : "other";
  return {
    id: workspaceEntryId(desktopId, relativePath),
    name,
    relativePath,
    kind: stats.isDirectory() ? "folder" : "file",
    fileType,
    size: stats.isFile() ? stats.size : 0,
    updatedAt: stats.mtime.toISOString(),
    title: stats.isFile() ? await readEntryTitle(target, fileType) : "",
  };
}

export async function listWorkspaceDirectory(
  workspaceRoot: string,
  input: WorkspacePathInput,
): Promise<WorkspaceDirectoryListing> {
  try {
    const context = await resolveExistingWorkspacePath(workspaceRoot, input, "folder");
    const entries: WorkspaceDirectoryEntry[] = [];
    for (const entry of await readdir(context.target, { withFileTypes: true })) {
      if (entries.length >= MAX_DIRECTORY_ITEMS || entry.name.startsWith(".")) continue;
      const entryPath = path.join(context.target, entry.name);
      assertPathWithinRoot(context.desktopRoot, entryPath);
      const entryStats = await lstat(entryPath);
      if (entryStats.isSymbolicLink() || (!entryStats.isFile() && !entryStats.isDirectory())) {
        continue;
      }
      const relativePath = context.relativePath
        ? `${context.relativePath}/${entry.name}`
        : entry.name;
      entries.push(
        await describeWorkspaceEntry(input.desktopId, relativePath, entryPath, entryStats),
      );
    }
    entries.sort(
      (left, right) =>
        Number(right.kind === "folder") - Number(left.kind === "folder") ||
        left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: "base" }),
    );
    return {
      desktopId: input.desktopId,
      desktopName: context.desktop.name,
      folderName: context.desktop.folderName,
      relativePath: context.relativePath,
      breadcrumbs: breadcrumbs(context.desktop.name, context.relativePath),
      entries,
      areaFolders: areaFolders(context.desktop),
    };
  } catch (error) {
    if (error instanceof Error && !error.message.includes(workspaceRoot)) throw error;
    throw new Error("Coach could not read that local folder.");
  }
}

export async function readWorkspaceFile(
  workspaceRoot: string,
  input: WorkspacePathInput,
): Promise<WorkspaceFileDocument> {
  try {
    const context = await resolveExistingWorkspacePath(workspaceRoot, input, "file");
    const fileType = workspaceFileType(path.basename(context.target));
    if (fileType === "other") {
      throw new Error(UNSUPPORTED_FILE_MESSAGE);
    }
    if (fileType === "image" || fileType === "pdf") {
      // Viewable files travel as bytes through readAsset; the document only carries identity.
      return {
        desktopId: input.desktopId,
        name: path.basename(context.target),
        relativePath: context.relativePath,
        fileType,
        content: "",
        updatedAt: context.targetStats.mtime.toISOString(),
        size: context.targetStats.size,
      };
    }
    if (context.targetStats.size > MAX_EDITABLE_BYTES) {
      throw new Error("This file is too large for the Coach editor.");
    }
    const content = await readFile(context.target, "utf8");
    return {
      desktopId: input.desktopId,
      name: path.basename(context.target),
      relativePath: context.relativePath,
      fileType,
      content,
      updatedAt: context.targetStats.mtime.toISOString(),
    };
  } catch (error) {
    if (error instanceof Error && !error.message.includes(workspaceRoot)) throw error;
    throw new Error("Coach could not open that local file.");
  }
}

export async function listWorkspaceFileRevisions(
  workspaceRoot: string,
  input: WorkspacePathInput,
): Promise<WorkspaceFileRevision[]> {
  const context = await resolveExistingWorkspacePath(workspaceRoot, input, "file");
  const directory = revisionDirectory(context.root, input.desktopId, context.relativePath);
  assertPathWithinRoot(context.root, directory);
  try {
    const files = (await readdir(directory, { withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => ({ name: entry.name, parsed: revisionFileId(entry.name) }))
      .filter((entry): entry is { name: string; parsed: { id: string; pinned: boolean } } =>
        Boolean(entry.parsed),
      )
      .sort((left, right) => right.parsed.id.localeCompare(left.parsed.id));
    const automatic = files.filter((entry) => !entry.parsed.pinned).slice(0, MAX_FILE_REVISIONS);
    const pinned = files.filter((entry) => entry.parsed.pinned).slice(0, MAX_PINNED_REVISIONS);
    const revisions = await Promise.all(
      [...pinned, ...automatic].map(async ({ name, parsed }): Promise<WorkspaceFileRevision> => {
        const target = path.join(directory, name);
        const size = (await stat(target)).size;
        if (!parsed.pinned) return { id: parsed.id, savedAt: revisionTime(parsed.id), size };
        let label = "Snapshot";
        try {
          const stored = JSON.parse(
            (await gunzipAsync(await readFile(target))).toString("utf8"),
          ) as Partial<StoredWorkspaceRevision>;
          if (typeof stored.label === "string" && stored.label.trim()) label = stored.label;
        } catch {
          // An unreadable label still lists the snapshot; restoring it reports its own error.
        }
        return { id: parsed.id, savedAt: revisionTime(parsed.id), size, label };
      }),
    );
    return revisions.sort((left, right) => right.id.localeCompare(left.id));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error("Coach could not read this file's version history.");
  }
}

export async function readWorkspaceFileRevision(
  workspaceRoot: string,
  input: ReadWorkspaceFileRevisionInput,
): Promise<WorkspaceFileRevisionDocument> {
  if (!revisionIdPattern.test(input.revisionId)) throw new Error("That file version is invalid.");
  const context = await resolveExistingWorkspacePath(workspaceRoot, input, "file");
  const directory = revisionDirectory(context.root, input.desktopId, context.relativePath);
  assertPathWithinRoot(context.root, directory);
  const candidates = [PINNED_REVISION_SUFFIX, REVISION_SUFFIX].map((suffix) =>
    path.join(directory, `${input.revisionId}${suffix}`),
  );
  try {
    let target = candidates[1] as string;
    for (const candidate of candidates) {
      try {
        await stat(candidate);
        target = candidate;
        break;
      } catch {
        // Try the other suffix.
      }
    }
    const stored = JSON.parse(
      (await gunzipAsync(await readFile(target))).toString("utf8"),
    ) as Partial<StoredWorkspaceRevision>;
    if (
      stored.version !== 1 ||
      typeof stored.savedAt !== "string" ||
      typeof stored.content !== "string"
    )
      throw new Error("invalid revision");
    return {
      id: input.revisionId,
      savedAt: stored.savedAt,
      size: (await stat(target)).size,
      content: stored.content,
      ...(typeof stored.label === "string" ? { label: stored.label } : {}),
    };
  } catch {
    throw new Error("Coach could not open that saved version.");
  }
}

/**
 * Keeps the file exactly as it is saved right now under a name the user chose. Snapshots sit in
 * the same history folder as automatic versions but are never pruned; the cap is a hard stop
 * rather than a silent deletion of something someone deliberately named.
 */
export async function snapshotWorkspaceFile(
  workspaceRoot: string,
  input: SnapshotWorkspaceFileInput,
): Promise<WorkspaceFileRevision> {
  const label = input.label.trim().slice(0, 80);
  if (!label) throw new Error("Name the snapshot before saving it.");
  return mutateWorkspace(workspaceRoot, async () => {
    const context = await resolveExistingWorkspacePath(workspaceRoot, input, "file");
    if (workspaceFileType(path.basename(context.target)) === "other")
      throw new Error(UNSUPPORTED_FILE_MESSAGE);
    if (context.targetStats.size > MAX_EDITABLE_BYTES)
      throw new Error("This file is too large for the Coach editor.");
    const directory = revisionDirectory(context.root, input.desktopId, context.relativePath);
    assertPathWithinRoot(context.root, directory);
    let pinnedCount = 0;
    try {
      pinnedCount = (await readdir(directory)).filter(
        (name) => revisionFileId(name)?.pinned,
      ).length;
    } catch {
      // No history yet.
    }
    if (pinnedCount >= MAX_PINNED_REVISIONS)
      throw new Error("This file already has 40 named snapshots. Tidy its history first.");
    const content = await readFile(context.target, "utf8");
    return saveWorkspaceRevision(directory, new Date().toISOString(), content, label);
  });
}

export async function createWorkspaceEntry(
  workspaceRoot: string,
  input: CreateWorkspaceEntryInput,
): Promise<CreateWorkspaceEntryResult> {
  return mutateWorkspace(workspaceRoot, () => createWorkspaceEntryUnlocked(workspaceRoot, input));
}

async function createWorkspaceEntryUnlocked(
  workspaceRoot: string,
  input: CreateWorkspaceEntryInput,
): Promise<CreateWorkspaceEntryResult> {
  const parent = await resolveExistingWorkspacePath(
    workspaceRoot,
    { desktopId: input.desktopId, relativePath: input.parentPath },
    "folder",
  );
  if (input.kind === "file" && !input.fileType) throw new Error("Choose a Coach file type.");
  const requestedName =
    input.kind === "folder"
      ? validateEntryName(input.name)
      : ensureFileName(input.name, input.fileType as WorkspaceEditableFileType);
  let createdName = requestedName;
  try {
    if (input.kind === "folder") {
      const target = path.join(parent.target, requestedName);
      assertPathWithinRoot(parent.desktopRoot, target);
      await mkdir(target);
    } else {
      const fileType = input.fileType;
      if (!fileType) throw new Error("Choose a Coach file type.");
      const extension = EDITABLE_EXTENSIONS[fileType];
      const stem = requestedName.slice(0, -extension.length);
      const attempts = input.allocateAvailableName ? 200 : 1;
      let created = false;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const name = `${stem}${attempt === 0 ? "" : ` ${attempt}`}${extension}`;
        const target = path.join(parent.target, name);
        assertPathWithinRoot(parent.desktopRoot, target);
        let handle: Awaited<ReturnType<typeof open>> | undefined;
        try {
          handle = await open(
            target,
            fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
            0o600,
          );
          await handle.writeFile(initialFileContent(name, fileType, input.coachKind), "utf8");
          await handle.sync();
          createdName = name;
          created = true;
          break;
        } catch (error) {
          if (!input.allocateAvailableName || (error as NodeJS.ErrnoException).code !== "EEXIST") {
            throw error;
          }
        } finally {
          await handle?.close().catch(() => undefined);
        }
      }
      if (!created) throw new Error("Too many files already use that title.");
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error("A file or folder with that name already exists here.");
    }
    if (error instanceof Error && !error.message.includes(workspaceRoot)) throw error;
    throw new Error("Coach could not create that workspace item.");
  }
  const listing = await listWorkspaceDirectory(workspaceRoot, {
    desktopId: input.desktopId,
    relativePath: parent.relativePath,
  });
  const relativePath = parent.relativePath ? `${parent.relativePath}/${createdName}` : createdName;
  const target = path.join(parent.target, createdName);
  const created =
    listing.entries.find((entry) => entry.relativePath === relativePath) ??
    (await describeWorkspaceEntry(input.desktopId, relativePath, target, await lstat(target)));
  return { ...listing, created };
}

export async function saveWorkspaceFile(
  workspaceRoot: string,
  input: SaveWorkspaceFileInput,
): Promise<WorkspaceFileDocument> {
  return mutateWorkspace(workspaceRoot, () => saveWorkspaceFileUnlocked(workspaceRoot, input));
}

async function saveWorkspaceFileUnlocked(
  workspaceRoot: string,
  input: SaveWorkspaceFileInput,
): Promise<WorkspaceFileDocument> {
  const bytes = Buffer.byteLength(input.content, "utf8");
  if (bytes > MAX_EDITABLE_BYTES) throw new Error("This file is too large for the Coach editor.");
  const context = await resolveExistingWorkspacePath(workspaceRoot, input, "file");
  const fileType = workspaceFileType(path.basename(context.target));
  if (fileType === "other" || fileType === "image" || fileType === "pdf")
    throw new Error(UNSUPPORTED_FILE_MESSAGE);
  if (context.targetStats.mtime.toISOString() !== input.expectedUpdatedAt) {
    throw new Error("This file changed outside Coach. Reopen it before saving your edits.");
  }
  if (fileType === "coach") validateCoachContent(input.content);
  if (fileType === "canvas" || fileType === "study") {
    const problem = coachCanvasProblem(input.content);
    if (problem) throw new Error(problem);
  }
  const previousContent = await readFile(context.target, "utf8");
  if (previousContent === input.content) return readWorkspaceFile(workspaceRoot, input);
  const temporary = path.join(
    path.dirname(context.target),
    `.${path.basename(context.target)}.${randomUUID()}.tmp`,
  );
  assertPathWithinRoot(context.desktopRoot, temporary);
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    const historyDirectory = revisionDirectory(context.root, input.desktopId, context.relativePath);
    assertPathWithinRoot(context.root, historyDirectory);
    await saveWorkspaceRevision(
      historyDirectory,
      context.targetStats.mtime.toISOString(),
      previousContent,
    );
    handle = await open(
      temporary,
      fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY,
      0o600,
    );
    await handle.writeFile(input.content, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await replaceFileAtomically(temporary, context.target);
  } catch (error) {
    await handle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
    if (error instanceof Error && !error.message.includes(workspaceRoot)) throw error;
    throw new Error("Coach could not save that local file.");
  }
  return readWorkspaceFile(workspaceRoot, input);
}

export async function resolveDesktopFolder(
  workspaceRoot: string,
  desktopId: string,
): Promise<string> {
  const root = await realpath(workspaceRoot);
  const manifest = await readManifest(root);
  const desktop = manifest.desktops.find((candidate) => candidate.id === desktopId);
  if (!desktop) throw new Error("The desktop folder could not be found.");
  const target = await realpath(path.join(root, DESKTOPS_DIRECTORY, desktop.folderName));
  assertPathWithinRoot(root, target);
  if (!(await lstat(target)).isDirectory()) throw new Error("The desktop folder is unavailable.");
  return target;
}

async function removeRenameLink(target: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await unlink(target);
      return;
    } catch (error) {
      if (
        attempt >= 40 ||
        !["EPERM", "EBUSY", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")
      )
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

export async function renameWorkspaceEntry(
  workspaceRoot: string,
  input: RenameWorkspaceEntryInput,
): Promise<RenameWorkspaceEntryResult> {
  try {
    return await mutateWorkspace(workspaceRoot, async () => {
      if (!normalizeWorkspacePath(input.relativePath))
        throw new Error("Rename the desktop from the sidebar.");
      const context = await resolveExistingWorkspacePath(workspaceRoot, input, input.kind);
      const name = validateEntryName(input.newName);
      const oldName = path.basename(context.target);
      if (
        input.kind === "file" &&
        path.extname(name).toLowerCase() !== path.extname(oldName).toLowerCase()
      )
        throw new Error("Keep the existing file extension when renaming.");
      if (context.targetStats.mtime.toISOString() !== input.expectedUpdatedAt)
        throw new Error("This item changed outside Coach. Refresh before renaming it.");
      const parentPath = context.relativePath.split("/").slice(0, -1).join("/");
      const destinationPath =
        input.parentPath === undefined ? parentPath : normalizeWorkspacePath(input.parentPath);
      if (
        input.kind === "folder" &&
        (destinationPath === context.relativePath ||
          destinationPath.startsWith(`${context.relativePath}/`))
      ) {
        throw new Error("A folder cannot be moved inside itself.");
      }
      const destination = await resolveExistingWorkspacePath(
        workspaceRoot,
        { desktopId: input.desktopId, relativePath: destinationPath },
        "folder",
      );
      const toPath = normalizeWorkspacePath(destinationPath ? `${destinationPath}/${name}` : name);
      const result = { fromPath: context.relativePath, toPath, name, kind: input.kind };
      if (toPath === context.relativePath) return result;
      const parent = destination.target;
      const target = path.join(parent, name);
      assertPathWithinRoot(context.desktopRoot, target);
      // Case-insensitive collision rules match the Windows application, even on other hosts.
      if (
        (await readdir(parent)).some(
          (sibling) =>
            !(destinationPath === parentPath && sibling === oldName) &&
            sibling.toLowerCase() === name.toLowerCase(),
        )
      )
        throw new Error("A file or folder with that name already exists here.");
      // Validate and prepare role metadata before changing anything on disk.
      const mapping = areaFolders(context.desktop);
      const role =
        input.kind === "folder" && !parentPath
          ? AREAS.find((area) => mapping[area].toLowerCase() === oldName.toLowerCase())
          : undefined;
      if (role && destinationPath !== parentPath)
        throw new Error("Built-in workspace folders cannot be moved into another folder.");
      const manifest = role ? await readManifest(context.root) : undefined;
      if (manifest && !manifest.desktops.some((desktop) => desktop.id === input.desktopId))
        throw new Error("Workspace metadata changed during rename.");
      const updated =
        manifest && role
          ? {
              ...manifest,
              desktops: manifest.desktops.map((desktop) =>
                desktop.id === input.desktopId
                  ? { ...desktop, areaFolders: { ...mapping, [role]: name } }
                  : desktop,
              ),
            }
          : undefined;
      const sameCaseInsensitiveName =
        destinationPath === parentPath && oldName.toLowerCase() === name.toLowerCase();
      if (input.kind === "file" && !sameCaseInsensitiveName) {
        // A hard-link destination is exclusive: unlike fs.rename, it cannot overwrite a racing file.
        await link(context.target, target);
        try {
          await removeRenameLink(context.target);
        } catch {
          const targetStats = await lstat(target);
          if (
            targetStats.ino === context.targetStats.ino &&
            targetStats.dev === context.targetStats.dev
          )
            await removeRenameLink(target);
          throw new Error(
            "Rename did not finish. Refresh to inspect the current names before retrying.",
          );
        }
      } else {
        // Windows refuses to replace an existing directory. Case-only changes retain the same item.
        if (input.kind === "folder" && process.platform !== "win32")
          throw new Error("Folder renaming is currently supported in the Windows app.");
        await rename(context.target, target);
      }
      const oldHistory = revisionDirectory(context.root, input.desktopId, context.relativePath);
      const newHistory = revisionDirectory(context.root, input.desktopId, toPath);
      // Version history follows file and folder renames. A history-only failure must not undo a
      // successful user-file rename; the old internal copies remain recoverable on disk.
      await mkdir(path.dirname(newHistory), { recursive: true });
      await rename(oldHistory, newHistory).catch(() => undefined);
      if (updated) {
        try {
          await writeJsonAtomically(
            context.root,
            path.join(context.root, COACH_DIRECTORY, "workspace.json"),
            updated,
          );
        } catch {
          // Restore the folder name if metadata cannot be committed; never replace a new occupant.
          if (!(await readdir(parent)).includes(oldName)) {
            const targetStats = await lstat(target);
            if (
              targetStats.ino === context.targetStats.ino &&
              targetStats.dev === context.targetStats.dev
            ) {
              await rename(target, context.target);
              throw new Error("Could not save the folder role. Its original name was restored.");
            }
          }
          throw new Error(
            "Folder role could not be saved. Check the folder names in Explorer before continuing.",
          );
        }
      }
      return result;
    });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST" || code === "ENOTEMPTY")
      throw new Error("A file or folder with that name already exists here.");
    // Never return filesystem error details or absolute device paths over IPC.
    if (error instanceof Error && !code && !error.message.includes(workspaceRoot)) throw error;
    throw new Error(
      "Could not move or rename this item. Check the folder connection and permissions, then refresh.",
    );
  }
}
