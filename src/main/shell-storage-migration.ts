import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { BrowserWindow, type Session } from "electron";
import {
  hasShellWorkspace,
  LEGACY_SHELL_ORIGINS,
  planShellMigration,
  SHELL_MIGRATION_MARKER,
  SHELL_MIGRATION_PAGE,
  shellStorageSnapshot,
} from "./shell-storage-model";

export function emptyMigrationPage(): Response {
  return new Response("<!doctype html><title>Coach settings recovery</title>", {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    },
  });
}

/** Read only Coach shell preferences. Website cookies/storage stay in their original partition. */
export async function migrateDevelopmentShell(
  shellSession: Session,
  userData: string,
): Promise<void> {
  const bridge = new BrowserWindow({
    show: false,
    webPreferences: {
      session: shellSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  bridge.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  let handlesHttp = false;
  try {
    const destination = `lattice://app${SHELL_MIGRATION_PAGE}`;
    await bridge.loadURL(destination);
    const complete: unknown = await bridge.webContents.executeJavaScript(
      `localStorage.getItem(${JSON.stringify(SHELL_MIGRATION_MARKER)})`,
    );
    if (complete) return;
    const current = shellStorageSnapshot(
      await bridge.webContents.executeJavaScript(
        "Object.fromEntries(Object.entries(localStorage))",
      ),
    );
    let recovered: Record<string, string> = {};
    if (!hasShellWorkspace(current)) {
      // Serve an inert local document ourselves. Never contact or execute a development server.
      shellSession.protocol.handle("http", (request) => {
        const url = new URL(request.url);
        return LEGACY_SHELL_ORIGINS.includes(url.origin) && url.pathname === SHELL_MIGRATION_PAGE
          ? emptyMigrationPage()
          : new Response("Not found", { status: 404 });
      });
      handlesHttp = true;
      for (const origin of LEGACY_SHELL_ORIGINS) {
        await bridge.loadURL(`${origin}${SHELL_MIGRATION_PAGE}`);
        const previous: unknown = await bridge.webContents.executeJavaScript(
          "Object.fromEntries(Object.entries(localStorage))",
        );
        recovered = planShellMigration(previous, current);
        if (hasShellWorkspace(recovered)) break;
      }
    }
    if (Object.keys(recovered).length > 0) {
      const backupDirectory = path.join(userData, "settings-recovery");
      await mkdir(backupDirectory, { recursive: true, mode: 0o700 });
      await writeFile(
        path.join(backupDirectory, `shell-before-migration-${Date.now()}.json`),
        JSON.stringify({ version: 1, current, recovered }),
        { mode: 0o600, flag: "wx" },
      );
    }
    await bridge.loadURL(destination);
    await bridge.webContents.executeJavaScript(`(() => {
      const entries = ${JSON.stringify(recovered)};
      const added = [];
      try {
        for (const [key, value] of Object.entries(entries)) {
          if (localStorage.getItem(key) === null) {
            localStorage.setItem(key, value);
            added.push(key);
          }
        }
        localStorage.setItem(${JSON.stringify(SHELL_MIGRATION_MARKER)}, "complete");
      } catch (error) {
        for (const key of added) localStorage.removeItem(key);
        throw error;
      }
    })()`);
    shellSession.flushStorageData();
  } finally {
    if (handlesHttp) shellSession.protocol.unhandle("http");
    bridge.destroy();
  }
}
