import { realpath, rm } from "node:fs/promises";
import path from "node:path";
import { type BrowserWindow, dialog, shell } from "electron";
import type { CoachRootAction } from "../../shared/contracts";
import { exportRoot, importRoot } from "./root-archive";
import { availableRoot, inside, type RootStore } from "./root-store";

const zipFilters = [{ name: "Coach root ZIP", extensions: ["zip"] }];

export class RootController {
  private busy = false;

  constructor(
    private readonly store: RootStore,
    private readonly restart: () => void,
    private readonly mountedId?: string,
  ) {}

  list() {
    return { ...this.store.list(), activeId: this.mountedId ?? null };
  }

  async perform(window: BrowserWindow, action: CoachRootAction, id?: string): Promise<boolean> {
    if (this.busy) throw new Error("Another root operation is in progress.");
    this.busy = true;
    let restarting = false;
    try {
      if (action === "reveal") {
        const root = id && this.store.find(id);
        if (!root || !availableRoot(root.directory))
          throw new Error("The root folder is unavailable.");
        if (await shell.openPath(root.directory))
          throw new Error("The root folder could not be opened.");
        return true;
      }
      if (action === "open") {
        if (!id || id === this.mountedId) return false;
        if (!(await this.confirmRestart(window))) return false;
        this.store.activate(id);
      } else if (action === "choose") {
        const directory = await this.pickFolder(window, "Open or create a Coach root folder");
        if (!directory || directory === this.store.find(this.mountedId ?? "")?.directory)
          return false;
        if (!(await this.confirmRestart(window))) return false;
        this.store.add(directory, true);
      } else if (action === "import") {
        const selection = await dialog.showOpenDialog(window, {
          title: "Choose a Coach root ZIP",
          properties: ["openFile"],
          filters: zipFilters,
        });
        const archive = selection.filePaths[0];
        if (selection.canceled || !archive) return false;
        const directory = await this.pickFolder(window, "Choose where to put the imported root");
        if (!directory || !(await this.confirmRestart(window))) return false;
        // Check before extraction so the app never writes a new root inside another root.
        this.store.checkLocation(path.join(directory, ".coach-import-location"));
        const imported = await importRoot(archive, directory);
        try {
          this.store.add(imported.root);
        } catch (error) {
          await rm(imported.directory, { recursive: true, force: true });
          throw error;
        }
      } else {
        const root = this.mountedId && this.store.find(this.mountedId);
        if (!root || !availableRoot(root.directory))
          throw new Error("Open a root before exporting it.");
        const selection = await dialog.showSaveDialog(window, {
          title: "Export Coach root",
          defaultPath: `${path.basename(root.directory)}.zip`,
          filters: zipFilters,
        });
        if (selection.canceled || !selection.filePath) return false;
        const destination =
          path.extname(selection.filePath) === ".zip"
            ? selection.filePath
            : `${selection.filePath}.zip`;
        if (inside(root.directory, await realpath(path.dirname(destination)))) {
          throw new Error("Save the ZIP outside the root being exported.");
        }
        if (!(await this.confirmRestart(window, true))) return false;
        this.store.queueExport(root.id, destination);
      }
      this.restart();
      restarting = true;
      return true;
    } finally {
      if (!restarting) this.busy = false;
    }
  }

  private async pickFolder(window: BrowserWindow, title: string): Promise<string | undefined> {
    const selection = await dialog.showOpenDialog(window, {
      title,
      properties: ["openDirectory", "createDirectory"],
    });
    const folder = selection.filePaths[0];
    if (!selection.canceled && folder) return realpath(folder);
  }

  private async confirmRestart(window: BrowserWindow, exporting = false): Promise<boolean> {
    const { response } = await dialog.showMessageBox(window, {
      type: "question",
      message: exporting ? "Export this root and reopen Coach?" : "Reopen Coach with this root?",
      detail: exporting
        ? "The ZIP includes private files, browsing data and saved sessions. Store it somewhere private. Website sign-ins may need to be renewed on another device."
        : "Coach will close its windows, save pending changes, and reopen with this root's files and settings.",
      buttons: ["Cancel", exporting ? "Export root" : "Open root"],
      defaultId: 1,
      cancelId: 0,
    });
    return response === 1;
  }
}

export async function runQueuedExport(store: RootStore): Promise<void> {
  const job = store.exportJob;
  if (!job) return;
  try {
    const root = store.find(job.rootId);
    if (!root) throw new Error("The root is no longer registered.");
    await exportRoot(root.directory, job.destination);
    await dialog.showMessageBox({
      type: "info",
      message: "Root exported",
      detail: job.destination,
    });
  } catch (error) {
    await dialog.showMessageBox({
      type: "error",
      message: "Coach could not export the root",
      detail: error instanceof Error ? error.message : "Choose another ZIP destination.",
    });
  } finally {
    store.clearExport();
  }
}
