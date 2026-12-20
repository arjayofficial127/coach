/** Real Chromium smoke coverage. Run with Node 24+: node scripts/verify-markdown-commands.mjs */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const script = fileURLToPath(import.meta.url);

if (process.versions.electron) {
  void runElectronSmoke();
} else {
  await runNodeSmoke();
}

async function runElectronSmoke() {
  const { app, BrowserWindow } = require("electron");
  const fixtureDirectory = process.argv[process.argv.indexOf("--fixture") + 1];
  app.setPath("userData", path.join(fixtureDirectory, "profile"));
  app.disableHardwareAcceleration();
  await app.whenReady();
  const window = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      offscreen: true,
    },
  });
  const timeout = setTimeout(() => {
    console.error("Markdown command smoke timed out");
    app.exit(1);
  }, 30000);
  try {
    await window.loadFile(path.join(fixtureDirectory, "index.html"));
    // Offscreen Chromium sets activeElement without matching :focus until focus is emulated.
    window.webContents.debugger.attach();
    await window.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", {
      enabled: true,
    });
    const result = await window.webContents.executeJavaScript(
      "window.runMarkdownCommandSmoke()",
      true,
    );
    const artifacts = path.resolve(path.dirname(script), "../artifacts/markdown-commands");
    await mkdir(artifacts, { recursive: true });
    const screenshots = [];
    const layouts = [];
    for (const [width, height] of [
      [1100, 800],
      [480, 700],
    ]) {
      window.setContentSize(width, height);
      const layout = await window.webContents.executeJavaScript(
        "window.prepareMarkdownCommandScreenshot()",
        true,
      );
      if (
        !layout.visible ||
        layout.bounds.right > width + 1 ||
        layout.bounds.bottom > height + 1 ||
        layout.bounds.left < 0 ||
        layout.bounds.top < 0
      )
        throw new Error(`Command palette exceeds ${width}x${height} viewport`);
      layouts.push({ width, height, ...layout });
      const screenshot = path.join(artifacts, `command-bar-${width}x${height}.png`);
      await writeFile(
        screenshot,
        (
          await window.webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
        ).toPNG(),
      );
      screenshots.push(screenshot);
    }
    result.screenshots = screenshots;
    result.layouts = layouts;
    console.log(JSON.stringify({ suite: "Markdown command Chromium smoke", ...result }, null, 2));
    window.webContents.debugger.detach();
    clearTimeout(timeout);
    app.exit(result.failures.length ? 1 : 0);
  } catch (error) {
    clearTimeout(timeout);
    console.error(error);
    app.exit(1);
  }
}

async function runNodeSmoke() {
  const { build } = await import("esbuild");
  const fixtureDirectory = await mkdtemp(path.join(os.tmpdir(), "coach-command-smoke-"));
  if (
    path.dirname(fixtureDirectory) !== os.tmpdir() ||
    !path.basename(fixtureDirectory).startsWith("coach-command-smoke-")
  )
    throw new Error("Unexpected smoke temporary directory");
  try {
    await build({
      entryPoints: [path.join(path.dirname(script), "fixtures/markdown-command-smoke.tsx")],
      outfile: path.join(fixtureDirectory, "fixture.js"),
      bundle: true,
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      loader: { ".jpg": "file" },
      define: { "process.env.NODE_ENV": '"development"' },
    });
    await writeFile(
      path.join(fixtureDirectory, "index.html"),
      '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="fixture.css"></head><body><div id="root"></div><script src="fixture.js"></script></body></html>',
    );
    const environment = { ...process.env };
    delete environment.ELECTRON_RUN_AS_NODE;
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(require("electron"), [script, "--fixture", fixtureDirectory], {
        env: environment,
        windowsHide: true,
        stdio: "inherit",
      });
      child.on("error", reject);
      child.on("exit", (code) => resolve(code ?? 1));
    });
    process.exitCode = exitCode;
  } finally {
    // This exact directory was allocated by mkdtemp for this run only.
    await rm(fixtureDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
