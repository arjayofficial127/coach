import { constants as fsConstants } from "node:fs";
import {
  copyFile,
  link,
  lstat,
  mkdir,
  readdir,
  realpath,
  rename,
  rm,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import type { PasteWorkspacePlanItem, PasteWorkspaceSource } from "../../shared/contracts";
import { nextAvailableName } from "../../shared/entry-names";
import { assertPathWithinRoot } from "./atomic-note";

export const MAX_PASTE_SOURCES = 200;
export const MAX_PASTE_FILES = 2_000;
export const MAX_PASTE_BYTES = 512 * 1024 * 1024;

export type PasteOperation = "copy" | "move";

export interface PasteContext {
  /** Canonical destination folder. */
  destination: string;
  /** Root the destination must stay inside. */
  desktopRoot: string;
  /** Names already used in the destination, including ones this paste has claimed. */
  taken: Set<string>;
}

async function describeSource(source: PasteWorkspaceSource) {
  const stats = await lstat(source.path);
  if (stats.isSymbolicLink()) throw new Error("Linked items are not supported.");
  if (!stats.isFile() && !stats.isDirectory()) throw new Error("Only files and folders can paste.");
  return { kind: stats.isDirectory() ? ("folder" as const) : ("file" as const), size: stats.size };
}

/**
 * Works out what each source would be called in the destination without writing anything, so the
 * user can be asked before a paste that renames. Claimed names accumulate, so pasting two files
 * called "note.md" in one go produces "note 1.md" and "note 2.md" rather than one silent loss.
 */
export async function planWorkspacePaste(
  context: PasteContext,
  sources: readonly PasteWorkspaceSource[],
  operation: PasteOperation = "copy",
): Promise<PasteWorkspacePlanItem[]> {
  if (sources.length > MAX_PASTE_SOURCES) {
    throw new Error(`Paste up to ${MAX_PASTE_SOURCES} items at a time.`);
  }
  const plan: PasteWorkspacePlanItem[] = [];
  const claimed = new Set(context.taken);

  for (const source of sources) {
    const name = path.basename(source.path);
    try {
      const described = await describeSource(source);
      const canonical = await realpath(source.path);
      if (
        canonical === context.destination ||
        context.destination.startsWith(`${canonical}${path.sep}`)
      ) {
        plan.push({
          name,
          finalName: name,
          kind: described.kind,
          sourcePath: source.path,
          conflict: false,
          blocked: "A folder cannot be pasted inside itself.",
        });
        continue;
      }
      if (operation === "move" && path.dirname(canonical) === context.destination) {
        plan.push({
          name,
          finalName: name,
          kind: described.kind,
          sourcePath: source.path,
          conflict: false,
          blocked: "Already in this folder.",
        });
        continue;
      }
      const conflict = claimed.has(name.toLocaleLowerCase());
      const finalName = nextAvailableName(name, claimed, described.kind);
      claimed.add(finalName.toLocaleLowerCase());
      plan.push({
        name,
        finalName,
        kind: described.kind,
        sourcePath: source.path,
        origin: source.origin,
        conflict,
      });
    } catch (error) {
      plan.push({
        name,
        finalName: name,
        kind: "file",
        sourcePath: source.path,
        conflict: false,
        blocked: error instanceof Error ? error.message : "That item could not be read.",
      });
    }
  }
  return plan;
}

interface CopyBudget {
  files: number;
  bytes: number;
}

async function copyTree(source: string, destination: string, budget: CopyBudget): Promise<void> {
  const stats = await lstat(source);
  if (stats.isSymbolicLink()) throw new Error("Linked items are not supported.");
  if (stats.isDirectory()) {
    await mkdir(destination, { recursive: false });
    for (const entry of await readdir(source, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      await copyTree(path.join(source, entry.name), path.join(destination, entry.name), budget);
    }
    return;
  }
  if (!stats.isFile()) return;
  budget.files -= 1;
  budget.bytes -= stats.size;
  if (budget.files < 0) throw new Error(`Paste up to ${MAX_PASTE_FILES} files at a time.`);
  if (budget.bytes < 0) throw new Error("That paste is too large for a workspace folder.");
  // COPYFILE_EXCL: a name the plan believed was free must still be free at write time.
  await copyFile(source, destination, fsConstants.COPYFILE_EXCL);
}

const CROSS_VOLUME_CODES = new Set(["EXDEV", "EPERM", "ENOSYS", "EMLINK", "EACCES"]);

async function exists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch {
    return false;
  }
}

async function moveTree(source: string, destination: string, budget: CopyBudget): Promise<void> {
  const stats = await lstat(source);
  if (stats.isFile()) {
    try {
      // link() fails rather than replacing, so a move can never clobber a file. rename() would
      // silently overwrite the destination on Windows.
      await link(source, destination);
      await unlink(source);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") throw error;
      if (!CROSS_VOLUME_CODES.has(code ?? "")) throw error;
    }
  } else {
    if (await exists(destination)) {
      throw Object.assign(new Error("That name is already taken."), { code: "EEXIST" });
    }
    try {
      await rename(source, destination);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!CROSS_VOLUME_CODES.has(code ?? "")) throw error;
    }
  }
  // Different volume, or a filesystem without hard links: copy first, and only then let go.
  await copyTree(source, destination, budget);
  await rm(source, { recursive: true, force: true });
}

/**
 * Writes each planned item under its planned name. A move relocates through rename() where the
 * filesystem allows it and otherwise copies then removes the original, so a failed copy never
 * destroys the source. Existing files are never replaced either way.
 */
export async function applyWorkspacePaste(
  context: PasteContext,
  plan: readonly PasteWorkspacePlanItem[],
  operation: PasteOperation = "copy",
): Promise<PasteWorkspacePlanItem[]> {
  const budget: CopyBudget = { files: MAX_PASTE_FILES, bytes: MAX_PASTE_BYTES };
  const results: PasteWorkspacePlanItem[] = [];

  for (const item of plan) {
    if (item.blocked) {
      results.push(item);
      continue;
    }
    const target = path.join(context.destination, item.finalName);
    assertPathWithinRoot(context.desktopRoot, target);
    try {
      if (operation === "move" && item.origin === "workspace") {
        await moveTree(item.sourcePath, target, budget);
        results.push({ ...item, pasted: true, moved: true });
        continue;
      }
      await copyTree(item.sourcePath, target, budget);
      results.push({ ...item, pasted: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      results.push({
        ...item,
        pasted: false,
        blocked:
          code === "EEXIST"
            ? "Something else claimed that name during the paste."
            : error instanceof Error
              ? error.message
              : "That item could not be pasted.",
      });
    }
  }
  return results;
}

export function pasteSummary(results: readonly PasteWorkspacePlanItem[]) {
  return {
    pasted: results.filter((item) => item.pasted).length,
    blocked: results.filter((item) => item.blocked).length,
  };
}
