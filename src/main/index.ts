import { mkdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { app, BrowserWindow, dialog } from "electron";
import { IPC } from "../shared/contracts";
import { CloseGuard } from "./close-guard";
import { registerIpc } from "./ipc";
import {
  forwardedLaunchToday,
  forwardedLaunchUrl,
  LaunchUrlInbox,
  launchTodayFromArguments,
  launchUrlFromArguments,
} from "./launch-url";
import { MarkdownFiles } from "./markdown-files";
import {
  forwardedMarkdownLaunch,
  type MarkdownLaunch,
  MarkdownLaunchInbox,
  markdownLaunchFromArguments,
} from "./markdown-launch";
import { verifyLinuxMarkdownEditor } from "./markdown-linux-smoke";
import { isTrustedShellUrl } from "./policies/shell-origin";
import { conflictingCoachBuild } from "./profile-startup";
import { ProfileRuntime } from "./profiles/profile-runtime";
import { ProfileStore } from "./profiles/profile-store";
import { installLatticeProtocol, registerLatticeScheme } from "./protocol";
import { RootController, runQueuedExport } from "./roots/root-controller";
import { availableRoot, prepareRoot, RootStore } from "./roots/root-store";
import { migrateDevelopmentShell } from "./shell-storage-migration";
import { runNewTabReactivationSmoke, runPhaseNineSmoke } from "./smoke";
import { VaultService } from "./vault/vault-service";

registerLatticeScheme();
app.setName("Coach Browser");
app.enableSandbox();
app.commandLine.appendSwitch("autoplay-policy", "user-gesture-required");
if (process.platform === "linux") {
  app.setDesktopName("coach-markdown.desktop");
} else if (process.platform === "win32") {
  app.setAppUserModelId("app.lattice.browser");
}

interface CoachWindowContext {
  window: BrowserWindow;
  runtime: ProfileRuntime;
  unregisterIpc: () => void;
  launchUrls: LaunchUrlInbox;
  launchToday: { pending: boolean };
  markdownLaunches: MarkdownLaunchInbox;
}

const coachWindows = new Map<number, CoachWindowContext>();
let profileStore: ProfileStore | null = null;
let vaultService: VaultService | null = null;
let mostRecentWindowId: number | null = null;
let focusWhenReady = false;
let latticeProtocolInstalled = false;
let pendingLaunchUrl = launchUrlFromArguments(process.argv);
let pendingLaunchToday = launchTodayFromArguments(process.argv);
let quitRequested = false;
const pendingMarkdownLaunches = new MarkdownLaunchInbox();
const initialMarkdownLaunch = markdownLaunchFromArguments(process.argv, process.cwd());
if (process.env.APPIMAGE && !pendingLaunchUrl && !pendingLaunchToday)
  initialMarkdownLaunch.requested = true;
pendingMarkdownLaunches.enqueue(initialMarkdownLaunch);
// The legacy profile is still accessible for recovering drafts from older releases.
if (
  initialMarkdownLaunch.requested &&
  process.argv.includes("--legacy-markdown-profile") &&
  !app.commandLine.hasSwitch("user-data-dir")
) {
  const profile = path.join(app.getPath("appData"), "Coach Markdown");
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  app.setPath("userData", profile);
  app.setPath("sessionData", profile);
}
mkdirSync(app.getPath("userData"), { recursive: true, mode: 0o700 });
const installDirectory = realpathSync(app.getPath("userData"));
let storageDirectory = installDirectory;
let roots: RootStore | undefined;
let rootController: RootController | undefined;
let mountedRoot: string | undefined;
let rootStartupError: string | undefined;
let rootUnavailable: string | undefined;
let markdownFiles: MarkdownFiles;
let restartingForRoot = false;

function restartForRoot() {
  if (restartingForRoot) return;
  restartingForRoot = true;
  const args = app.isPackaged ? [] : [process.argv[1] ?? "."];
  const userDataSwitch = app.commandLine.getSwitchValue("user-data-dir");
  if (userDataSwitch) args.push(`--user-data-dir=${userDataSwitch}`);
  app.relaunch({ execPath: process.env.APPIMAGE || process.execPath, args });
  setImmediate(() => app.quit());
}

function focusMostRecentWindow(): boolean {
  const recent = mostRecentWindowId ? coachWindows.get(mostRecentWindowId)?.window : null;
  const target =
    recent && !recent.isDestroyed()
      ? recent
      : [...coachWindows.values()].find(({ window }) => !window.isDestroyed())?.window;
  if (!target) return false;
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  mostRecentWindowId = target.id;
  return true;
}

async function openProfileWindow(profileId: string): Promise<void> {
  const existing = [...coachWindows.values()].find(
    ({ window, runtime }) => !window.isDestroyed() && runtime.activeProfile() === profileId,
  );
  if (existing) {
    if (existing.window.isMinimized()) existing.window.restore();
    existing.window.show();
    existing.window.focus();
    mostRecentWindowId = existing.window.id;
    return;
  }
  await createMainWindow(profileId);
}

async function createMainWindow(initialProfileId?: string): Promise<void> {
  if (!profileStore || !vaultService || restartingForRoot) {
    throw new Error("Coach storage is not ready.");
  }
  if (initialProfileId) await profileStore.activate(initialProfileId);
  const rendererRoot = path.join(__dirname, "../renderer");
  const devServerUrl = app.isPackaged ? undefined : process.env.LATTICE_DEV_SERVER_URL;

  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    title: "Coach Browser",
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#e9e9e5",
      symbolColor: "#2b2d31",
      height: 43,
    },
    backgroundColor: "#f2f2ef",
    webPreferences: {
      partition: "persist:lattice-shell",
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      webviewTag: false,
    },
  });
  const windowId = mainWindow.id;
  const shellSession = mainWindow.webContents.session;
  mainWindow.setMenuBarVisibility(false);

  if (app.isPackaged && !latticeProtocolInstalled) {
    installLatticeProtocol(shellSession, rendererRoot);
    await migrateDevelopmentShell(shellSession, storageDirectory);
    latticeProtocolInstalled = true;
  }

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (details) => {
    if (!isTrustedShellUrl(details.url, app.isPackaged, devServerUrl)) {
      details.preventDefault();
    }
  });

  const browserRuntime = new ProfileRuntime(mainWindow, profileStore, {
    initialProfileId,
    openProfileWindow,
  });
  const launchUrls = new LaunchUrlInbox();
  const markdownLaunches = new MarkdownLaunchInbox();
  markdownLaunches.enqueue(pendingMarkdownLaunches.take());
  if (pendingLaunchUrl) {
    launchUrls.enqueue(pendingLaunchUrl);
    pendingLaunchUrl = null;
  }
  const launchToday = { pending: pendingLaunchToday };
  pendingLaunchToday = false;
  // Task edits are saved shortly after each change; a close waits for them (at most a few seconds).
  const closeGuard = new CloseGuard({
    requestFlush: () => {
      if (!mainWindow.isDestroyed())
        mainWindow.webContents.send(IPC.shellCommand, "flush-before-close");
    },
    close: () => {
      if (mainWindow.isDestroyed()) return;
      mainWindow.close();
      if (quitRequested) app.quit();
    },
  });
  const unregisterIpc = registerIpc(
    mainWindow,
    browserRuntime,
    vaultService,
    browserRuntime,
    undefined,
    () => launchUrls.take(),
    markdownFiles,
    () => markdownLaunches.take(),
    () => {
      const requested = launchToday.pending;
      launchToday.pending = false;
      return requested;
    },
    (pending) => closeGuard.setPending(pending),
    rootController,
  );
  coachWindows.set(windowId, {
    window: mainWindow,
    runtime: browserRuntime,
    unregisterIpc,
    launchUrls,
    launchToday,
    markdownLaunches,
  });
  mostRecentWindowId = windowId;

  const revealMainWindow = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!mainWindow.isVisible()) mainWindow.show();
  };
  mainWindow.once("ready-to-show", revealMainWindow);
  mainWindow.webContents.on("did-fail-load", (_event, code, description, url) =>
    console.error(`[startup] renderer load failed: ${code} ${description} ${url}`),
  );
  mainWindow.webContents.on("render-process-gone", (_event, details) =>
    console.error(`[startup] renderer process gone: ${details.reason}`),
  );
  mainWindow.on("close", (event) => {
    // Shell storage holds the restorable session. Chromium batches those writes, so force them
    // to disk before the window tears down instead of losing the last minutes of tab state.
    shellSession.flushStorageData();
    if (!mainWindow.webContents.isCrashed() && closeGuard.shouldPreventClose())
      event.preventDefault();
  });
  mainWindow.once("closed", () => {
    unregisterIpc();
    browserRuntime.close();
    coachWindows.delete(windowId);
    if (mostRecentWindowId === windowId) {
      mostRecentWindowId = [...coachWindows.keys()].at(-1) ?? null;
    }
  });
  mainWindow.on("focus", () => {
    mostRecentWindowId = windowId;
    void profileStore?.activate(browserRuntime.activeProfile()).catch((error) => {
      console.error("[profiles] could not remember the most recent profile", error);
    });
  });

  if (devServerUrl) {
    await mainWindow.loadURL(devServerUrl);
  } else {
    await mainWindow.loadURL("lattice://app/index.html");
  }
  revealMainWindow();
  if (focusWhenReady) {
    focusWhenReady = false;
    focusMostRecentWindow();
  }
}

const newTabSmoke = process.argv.includes("--new-tab-reactivation-smoke");
const phaseSmoke =
  process.argv.includes("--phase4-smoke") ||
  process.argv.includes("--phase5-smoke") ||
  process.argv.includes("--phase6-smoke") ||
  process.argv.includes("--phase7-smoke") ||
  process.argv.includes("--phase8-smoke") ||
  process.argv.includes("--phase9-smoke");
const smokeRun = newTabSmoke || phaseSmoke;
const otherBuild = !smokeRun && conflictingCoachBuild(installDirectory);
const ownsSingleInstance =
  !otherBuild &&
  (smokeRun ||
    app.requestSingleInstanceLock({
      launchUrl: pendingLaunchUrl,
      launchToday: pendingLaunchToday,
      markdown: initialMarkdownLaunch,
    }));

if (
  ownsSingleInstance &&
  !smokeRun &&
  !process.argv.includes("--legacy-markdown-profile") &&
  !process.env.COACH_MARKDOWN_VERIFY
) {
  try {
    roots = new RootStore(installDirectory);
    if (!roots.exportJob) {
      try {
        const legacy = roots.legacyRoot();
        if (legacy) roots.add(legacy, true);
        const root = roots.active;
        if (root) {
          if (!availableRoot(root.directory))
            throw new Error("The last root folder is unavailable.");
          storageDirectory = prepareRoot(root.directory);
          app.setPath("sessionData", path.join(storageDirectory, "chromium"));
          mountedRoot = root.directory;
        }
      } catch (error) {
        rootUnavailable = error instanceof Error ? error.message : "The last root is unavailable.";
      }
      if (rootUnavailable) {
        storageDirectory = path.join(installDirectory, "coach-no-root");
        mkdirSync(storageDirectory, { recursive: true, mode: 0o700 });
        app.setPath("sessionData", storageDirectory);
      }
      rootController = new RootController(
        roots,
        restartForRoot,
        mountedRoot ? roots.active?.id : undefined,
      );
    }
  } catch (error) {
    rootStartupError =
      error instanceof Error ? error.message : "The roots list could not be loaded.";
  }
}
const grantId = mountedRoot ? roots?.active?.id : undefined;
markdownFiles = new MarkdownFiles(
  grantId
    ? path.join(installDirectory, "root-file-grants", `${grantId}.json`)
    : path.join(storageDirectory, "markdown-files.json"),
);

function forwardMarkdownLaunch(launch: MarkdownLaunch, target: CoachWindowContext | undefined) {
  if (!launch.requested) return;
  if (target && !target.window.isDestroyed()) {
    target.markdownLaunches.enqueue(launch);
    target.window.webContents.send(IPC.shellCommand, "open-markdown-files");
  } else {
    pendingMarkdownLaunches.enqueue(launch);
  }
}

if (!ownsSingleInstance) {
  if (otherBuild) {
    void app.whenReady().then(() => {
      dialog.showErrorBox(
        "Coach is already open",
        "Close the other Coach build normally, then open Coach Notes again. Your saved setup is preserved.",
      );
      app.quit();
    });
  } else {
    app.quit();
  }
} else if (!smokeRun) {
  app.on("second-instance", (_event, argv, directory, additionalData: unknown) => {
    const url = forwardedLaunchUrl(additionalData) ?? launchUrlFromArguments(argv);
    const target = mostRecentWindowId ? coachWindows.get(mostRecentWindowId) : undefined;
    forwardMarkdownLaunch(
      forwardedMarkdownLaunch(additionalData) ?? markdownLaunchFromArguments(argv, directory),
      target,
    );
    if (process.env.COACH_LAUNCH_TRACE === "1")
      console.info("[launch] handoff", Boolean(url), Boolean(target));
    if (forwardedLaunchToday(additionalData) || launchTodayFromArguments(argv)) {
      if (target && !target.window.isDestroyed()) {
        target.launchToday.pending = true;
        target.window.webContents.send(IPC.shellCommand, "open-launch-url");
      } else {
        pendingLaunchToday = true;
      }
    }
    if (url) {
      if (target && !target.window.isDestroyed()) {
        target.launchUrls.enqueue(url);
        target.window.webContents.send(IPC.shellCommand, "open-launch-url");
      } else {
        pendingLaunchUrl = url;
      }
    }
    if (!focusMostRecentWindow()) focusWhenReady = true;
  });
}

app.whenReady().then(async () => {
  if (!ownsSingleInstance) return;
  if (rootStartupError) {
    dialog.showErrorBox("Coach could not open the root", rootStartupError);
    app.quit();
    return;
  }
  if (roots?.exportJob) {
    await runQueuedExport(roots);
    restartForRoot();
    return;
  }
  if (newTabSmoke) {
    try {
      const rendererRoot = path.join(__dirname, "../renderer");
      const evidence = await runNewTabReactivationSmoke(
        rendererRoot,
        path.join(__dirname, "preload.cjs"),
      );
      console.log(JSON.stringify(evidence));
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
    return;
  }

  if (phaseSmoke) {
    try {
      const rendererRoot = path.join(__dirname, "../renderer");
      const evidence = await runPhaseNineSmoke(rendererRoot, path.join(__dirname, "preload.cjs"));
      console.log(JSON.stringify(evidence));
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
    return;
  }

  try {
    profileStore = new ProfileStore(
      path.join(storageDirectory, "profiles.json"),
      path.join(storageDirectory, "profile-avatars"),
    );
    await profileStore.initialize();
    vaultService = new VaultService(
      roots ? undefined : path.join(storageDirectory, "vault.json"),
      mountedRoot,
    );
    await vaultService.current();
    await createMainWindow();
    if (rootUnavailable) {
      void dialog.showMessageBox({
        type: "warning",
        message: "Coach could not open the last root",
        detail: `${rootUnavailable} Open a root from Settings to continue.`,
      });
    }
    const smokePhase = process.env.COACH_MARKDOWN_VERIFY;
    if (smokePhase && app.commandLine.hasSwitch("user-data-dir")) {
      const window = coachWindows.values().next().value?.window;
      const filename = initialMarkdownLaunch.paths[0];
      try {
        if (!window || !filename)
          throw new Error("The verification window or fixture is unavailable.");
        const checks = await verifyLinuxMarkdownEditor(
          window,
          app.getPath("userData"),
          filename,
          smokePhase,
        );
        console.log(JSON.stringify({ markdownEditorVerification: checks }));
        // The edit phase leaves an unsaved draft for the recovery run.
        // The other phases exercise a real clean shutdown.
        if (smokePhase === "edit") window.destroy();
        else window.close();
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
      return;
    }
  } catch (error) {
    console.error("[startup] main window failed", error);
    dialog.showErrorBox(
      "Coach could not restore the saved setup",
      "Your saved data has been preserved. Close other Coach windows and try again before creating a new setup.",
    );
    app.quit();
  }
  app.on("activate", () => {
    if (!restartingForRoot && !focusMostRecentWindow()) {
      void createMainWindow();
    }
  });
});

app.on("before-quit", () => {
  quitRequested = true;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
