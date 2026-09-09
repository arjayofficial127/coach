import type { WorkspaceDirectoryEntry } from "../shared/contracts";

export type ClipboardMode = "copy" | "cut";

export interface WorkspaceClipboardItem {
  relativePath: string;
  name: string;
  kind: "file" | "folder";
}

export interface WorkspaceClipboard {
  mode: ClipboardMode;
  desktopId: string;
  items: WorkspaceClipboardItem[];
}

export function parentFolderOf(relativePath: string): string {
  return relativePath.split("/").slice(0, -1).join("/");
}

/**
 * Paste follows the selection: onto a folder it goes inside, onto a file it lands beside that file.
 * With nothing selected it uses the folder already being viewed.
 */
export function pasteDestination(
  selected: Pick<WorkspaceDirectoryEntry, "relativePath" | "kind"> | null,
  currentFolder: string,
): string {
  if (!selected) return currentFolder;
  return selected.kind === "folder" ? selected.relativePath : parentFolderOf(selected.relativePath);
}

function isInside(destination: string, folder: string): boolean {
  return destination === folder || destination.startsWith(`${folder}/`);
}

/** Why this item cannot move to this destination, or null when it can. */
export function moveRejection(item: WorkspaceClipboardItem, destination: string): string | null {
  if (item.kind === "folder" && isInside(destination, item.relativePath)) {
    return "A folder cannot move inside itself.";
  }
  if (parentFolderOf(item.relativePath) === destination) return "Already in this folder.";
  return null;
}

export interface PasteIntent {
  destination: string;
  operation: ClipboardMode;
  moving: WorkspaceClipboardItem[];
  rejected: { item: WorkspaceClipboardItem; reason: string }[];
}

/**
 * Splits a cut into the items that can actually move and the ones to explain instead. A copy is
 * always allowed: repeating a file beside itself just takes the next free number.
 */
export function planClipboardPaste(
  clipboard: WorkspaceClipboard,
  destination: string,
): PasteIntent {
  if (clipboard.mode === "copy") {
    return { destination, operation: "copy", moving: clipboard.items, rejected: [] };
  }
  const moving: WorkspaceClipboardItem[] = [];
  const rejected: PasteIntent["rejected"] = [];
  for (const item of clipboard.items) {
    const reason = moveRejection(item, destination);
    if (reason) rejected.push({ item, reason });
    else moving.push(item);
  }
  return { destination, operation: "cut", moving, rejected };
}
