// Runs only as a separate test entry point in a disposable XDG_CONFIG_HOME.
import assert from "node:assert/strict";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { app, BrowserWindow, session } from "electron";
import { installLatticeProtocol, registerLatticeScheme } from "./protocol";
import { emptyMigrationPage, migrateDevelopmentShell } from "./shell-storage-migration";
import { SHELL_MIGRATION_PAGE } from "./shell-storage-model";

const fixture = process.env.COACH_RECOVERY_FIXTURE;
if (!fixture || !path.basename(fixture).startsWith("coach-recovery-check-")) {
  throw new Error("This check requires its own disposable fixture.");
}
app.setName("Coach Browser");
app.enableSandbox();
registerLatticeScheme();
const phase = process.argv.at(-1);
const workspaceKey = "lattice.workspace.v1";
const workspace = JSON.stringify({ version: 3, desktops: [{ id: "research", name: "J" }] });
const sessionKey = "lattice.session.v1";
const tabSession = JSON.stringify({ version: 1, tabs: [{ url: "https://example.test/notes" }] });
const target = `lattice://app${SHELL_MIGRATION_PAGE}`;

app.whenReady().then(async () => {
  try {
    const shell = session.fromPartition("persist:lattice-shell");
    const website = session.fromPartition("persist:lattice-remote");
    installLatticeProtocol(shell, path.join(fixture, "empty-assets"));
    shell.protocol.handle("http", () => emptyMigrationPage());
    website.protocol.handle("https", () => emptyMigrationPage());
    const window = new BrowserWindow({
      show: false,
      webPreferences: { session: shell, sandbox: true },
    });
    const remote = new BrowserWindow({
      show: false,
      webPreferences: { session: website, sandbox: true },
    });
    if (phase === "seed") {
      await window.loadURL(`http://127.0.0.1:5173${SHELL_MIGRATION_PAGE}`);
      await window.webContents.executeJavaScript(`localStorage.setItem(${JSON.stringify(workspaceKey)}, ${JSON.stringify(workspace)});
        localStorage.setItem(${JSON.stringify(sessionKey)}, ${JSON.stringify(tabSession)});
        localStorage.setItem("unrelated-secret", "do not migrate");`);
      await remote.loadURL("https://example.test/");
      await remote.webContents.executeJavaScript(
        'localStorage.setItem("fixture-session", "preserve")',
      );
      await website.cookies.set({
        url: "https://example.test",
        name: "fixture-cookie",
        value: "preserve",
        expirationDate: Date.now() / 1000 + 3600,
      });
    } else {
      shell.protocol.unhandle("http");
      await migrateDevelopmentShell(shell, app.getPath("userData"));
      await window.loadURL(target);
      assert.equal(
        await window.webContents.executeJavaScript(
          `localStorage.getItem(${JSON.stringify(workspaceKey)})`,
        ),
        workspace,
      );
      assert.equal(
        await window.webContents.executeJavaScript(
          `localStorage.getItem(${JSON.stringify(sessionKey)})`,
        ),
        tabSession,
      );
      assert.equal(
        await window.webContents.executeJavaScript('localStorage.getItem("unrelated-secret")'),
        null,
      );
      await remote.loadURL("https://example.test/");
      assert.equal(
        await remote.webContents.executeJavaScript('localStorage.getItem("fixture-session")'),
        "preserve",
      );
      assert.equal((await website.cookies.get({ name: "fixture-cookie" }))[0]?.value, "preserve");
      const backups = await readdir(path.join(app.getPath("userData"), "settings-recovery"));
      assert.equal(backups.length, 1);
      const backup = JSON.parse(
        await readFile(
          path.join(app.getPath("userData"), "settings-recovery", backups[0] ?? ""),
          "utf8",
        ),
      );
      assert.equal(backup.recovered[workspaceKey], workspace);
      // A later change at the old address must not overwrite the installed workspace.
      shell.protocol.handle("http", () => emptyMigrationPage());
      await window.loadURL(`http://127.0.0.1:5173${SHELL_MIGRATION_PAGE}`);
      assert.equal(
        await window.webContents.executeJavaScript('localStorage.getItem("unrelated-secret")'),
        "do not migrate",
      );
      if (phase === "migrate") {
        await window.webContents.executeJavaScript(
          `localStorage.setItem(${JSON.stringify(workspaceKey)}, "different old setup")`,
        );
      }
    }
    shell.flushStorageData();
    website.flushStorageData();
    await website.cookies.flushStore();
    await writeFile(path.join(fixture, `${phase}.json`), JSON.stringify({ passed: true, phase }));
    app.quit();
  } catch (error) {
    console.error(error);
    app.exit(1);
  }
});
