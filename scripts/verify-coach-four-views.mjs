/**
 * Focused regression for Coach's four views and the Today position control, driven through the
 * Chrome DevTools Protocol against the built app (or a packaged executable) on Xvfb.
 *
 *   node scripts/verify-coach-four-views.mjs [path/to/Lattice]
 *
 * This historical fixture targets Coach 0.23.1 and requires HTTPS access to example.com.
 *
 * Everything runs in a throwaway HOME, profile and vault. Every CDP request has a timeout, every
 * phase has a deadline, and the whole run is killed after a hard limit, so it cannot hang.
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packaged = process.argv[2] ? path.resolve(process.argv[2]) : null;
const electronPath = packaged ?? (await import("electron")).default;
const fixture = await mkdtemp(path.join(os.tmpdir(), "coach-four-views-"));
const artifacts = path.join(root, "artifacts/coach-four-views");
await mkdir(artifacts, { recursive: true });
const home = path.join(fixture, "home");
const userData = path.join(fixture, "profile");
const vault = path.join(fixture, "vault");
await Promise.all([home, userData, vault].map((dir) => mkdir(dir, { recursive: true })));
await writeFile(
  path.join(userData, "vault.json"),
  `${JSON.stringify({ version: 1, directory: vault })}\n`,
);

const HARD_LIMIT_MS = 6 * 60_000;
const display = `:${90 + Math.floor(Math.random() * 9)}`;
const children = new Set();
const results = [];
let failed = false;

function check(name, ok, detail = undefined) {
  results.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });
  if (!ok) failed = true;
  console.log(
    `${ok ? "PASS" : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`,
  );
}

function killAll() {
  for (const child of children) {
    try {
      child.kill("SIGKILL");
    } catch {}
  }
}

const hardTimer = setTimeout(() => {
  console.error("Hard time limit reached; killing everything.");
  killAll();
  process.exit(3);
}, HARD_LIMIT_MS);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchJson(url, timeout = 3000) {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  return response.json();
}

class Cdp {
  static connect(url, timeout = 5000) {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error(`CDP connect timed out: ${url}`));
      }, timeout);
      socket.onopen = () => {
        clearTimeout(timer);
        resolve(new Cdp(socket));
      };
      socket.onerror = () => {
        clearTimeout(timer);
        reject(new Error(`CDP connect failed: ${url}`));
      };
    });
  }
  constructor(socket) {
    this.socket = socket;
    this.id = 0;
    this.pending = new Map();
    socket.onmessage = (message) => {
      const data = JSON.parse(String(message.data));
      const waiter = data.id ? this.pending.get(data.id) : undefined;
      if (!waiter) return;
      this.pending.delete(data.id);
      clearTimeout(waiter.timer);
      if (data.error) waiter.reject(new Error(`${data.error.message}`));
      else waiter.resolve(data.result);
    };
    socket.onclose = () => {
      for (const waiter of this.pending.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error("CDP socket closed"));
      }
      this.pending.clear();
    };
  }
  send(method, params = {}, timeout = 8000) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression, timeout = 8000) {
    const result = await this.send(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      timeout,
    );
    if (result.exceptionDetails)
      throw new Error(
        `Evaluate failed: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`,
      );
    return result.result.value;
  }
  close() {
    try {
      this.socket.close();
    } catch {}
  }
}

async function waitFor(cdp, expression, label, timeout = 15000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await cdp.evaluate(expression, 4000);
      if (last) return last;
    } catch (error) {
      last = String(error);
    }
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(last)}`);
}

function startXvfb() {
  const child = spawn("Xvfb", [display, "-screen", "0", "1600x1000x24", "-nolisten", "tcp"], {
    stdio: "ignore",
  });
  children.add(child);
  return child;
}

let previewUrl = null;

/** The built renderer, served the way `pnpm start` serves it, for the unpackaged run. */
async function startPreview() {
  const port = 5600 + Math.floor(Math.random() * 300);
  const child = spawn(
    path.join(root, "node_modules/.bin/vite"),
    [
      "preview",
      "--config",
      "vite.renderer.config.ts",
      "--outDir",
      "dist/renderer",
      "--port",
      String(port),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
    { cwd: root, stdio: "ignore" },
  );
  children.add(child);
  const url = `http://127.0.0.1:${port}`;
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return url;
    } catch {}
    await sleep(300);
  }
  throw new Error("vite preview did not start");
}

async function launch(label) {
  const port = 9300 + Math.floor(Math.random() * 400);
  const inspectPort = port + 500;
  const args = [
    ...(packaged
      ? []
      : [`--inspect=127.0.0.1:${inspectPort}`, path.join(root, "dist/main/index.cjs")]),
    `--user-data-dir=${userData}`,
    `--remote-debugging-port=${port}`,
    "--no-sandbox",
    "--ozone-platform=x11",
  ];
  const environment = {
    ...process.env,
    DISPLAY: display,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_DATA_HOME: path.join(home, ".local/share"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
  };
  delete environment.LATTICE_DEV_SERVER_URL;
  if (!packaged) environment.LATTICE_DEV_SERVER_URL = previewUrl;
  delete environment.APPIMAGE;
  delete environment.WAYLAND_DISPLAY;
  environment.XDG_SESSION_TYPE = "x11";
  const child = spawn(electronPath, args, { env: environment, stdio: ["ignore", "pipe", "pipe"] });
  children.add(child);
  let log = "";
  child.stdout.on("data", (chunk) => {
    log += chunk;
  });
  child.stderr.on("data", (chunk) => {
    log += chunk;
  });
  const end = Date.now() + 30000;
  let shell;
  let main;
  while (Date.now() < end && (!shell || (!main && !packaged))) {
    await sleep(300);
    try {
      if (!shell) {
        const list = await fetchJson(`http://127.0.0.1:${port}/json/list`);
        // The shell page itself, not the one-off storage migration page that runs before it.
        const target = list.find(
          (item) =>
            item.type === "page" &&
            /^(lattice:\/\/app|http:\/\/127)/.test(item.url) &&
            !item.url.includes("__coach-storage-migration__"),
        );
        if (target) {
          const candidate = await Cdp.connect(target.webSocketDebuggerUrl);
          const ready = await candidate
            .evaluate(`!!document.querySelector(".lattice-shell")`, 2000)
            .catch(() => false);
          if (ready) {
            shell = candidate;
            shell.targetId = target.id;
          } else candidate.close();
        }
      }
      if (!main && !packaged) {
        const list = await fetchJson(`http://127.0.0.1:${inspectPort}/json/list`);
        if (list[0]) main = await Cdp.connect(list[0].webSocketDebuggerUrl);
      }
    } catch {}
  }
  if (!shell || (!main && !packaged)) {
    child.kill("SIGKILL");
    throw new Error(`${label}: could not attach. ${log.slice(-2000)}`);
  }
  await main?.send("Runtime.enable");
  return { child, shell, main, port, log: () => log };
}

async function mainEval(app, body) {
  return app.main.evaluate(
    `(() => { const electron = process.mainModule.require("electron"); ${body} })()`,
  );
}

const zoomNarrowing = process.env.COACH_VERIFY_NARROW === "zoom";

async function resize(app, width, height) {
  if (app.main && !zoomNarrowing) {
    // The window keeps a 900 px minimum; a window manager or tiling can still make it narrower,
    // which is what this reproduces.
    await mainEval(
      app,
      `const w = electron.BrowserWindow.getAllWindows()[0]; w.setMinimumSize(320, 400); w.setContentSize(${width}, ${height}); return true;`,
    );
    await waitFor(app.shell, `window.innerWidth === ${width}`, `inner width ${width}`, 8000);
  } else {
    // Packaged builds have no main-process inspector and keep their 1280 x 800 window with a
    // 900 px minimum: reach narrow viewports with the shell zoom (Ctrl+= in Coach) instead, as
    // a zoomed-in owner would.
    const outer = await app.shell.evaluate(
      "Math.round(window.innerWidth * window.devicePixelRatio)",
    );
    const zoom = width >= outer ? 100 : Math.round((outer / width) * 100);
    await app.shell.evaluate(`window.lattice.shell.setZoom(${zoom})`);
    await waitFor(
      app.shell,
      `Math.abs(window.innerWidth - ${Math.min(width, outer)}) <= 6`,
      `inner width ~${width}`,
      8000,
    ).catch(async (error) => {
      const sizes = await app.shell.evaluate(
        "({ inner: innerWidth, outer: outerWidth, dpr: devicePixelRatio })",
      );
      throw new Error(`${error.message} ${JSON.stringify({ zoom, sizes })}`);
    });
  }
  await sleep(700);
}

async function nativeViews(app) {
  if (!app.main) {
    // Without the main inspector, read each web view's own size (position is not observable).
    const list = await fetchJson(`http://127.0.0.1:${app.port}/json/list`);
    const views = [];
    for (const target of list.filter(
      (item) => item.type === "page" && item.url.startsWith("https://"),
    )) {
      const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
      try {
        const size = await cdp.evaluate(
          // Window pixels: the page's CSS size times its own device pixel ratio.
          `({ width: Math.round(innerWidth * devicePixelRatio), height: Math.round(innerHeight * devicePixelRatio), hidden: document.visibilityState })`,
        );
        views.push({
          url: target.url,
          bounds: { x: null, y: null, width: size.width, height: size.height },
          visible: size.hidden,
        });
      } finally {
        cdp.close();
      }
    }
    return views;
  }
  return mainEval(
    app,
    `const w = electron.BrowserWindow.getAllWindows()[0];
     return w.contentView.children.map((view) => ({
       bounds: view.getBounds(),
       visible: typeof view.getVisible === "function" ? view.getVisible() : null,
       url: view.webContents ? view.webContents.getURL() : "",
     }));`,
  );
}

async function screenshot(app, name) {
  try {
    const result = await app.shell.send("Page.captureScreenshot", { format: "png" }, 10000);
    await writeFile(path.join(artifacts, `${name}.png`), Buffer.from(result.data, "base64"));
  } catch (error) {
    console.log(`screenshot ${name} skipped: ${error.message}`);
  }
}

async function quit(app) {
  try {
    if (app.main) await mainEval(app, "setTimeout(() => electron.app.quit(), 50); return true;");
    else app.child.kill("SIGTERM");
  } catch {}
  const exited = await Promise.race([
    new Promise((resolve) => app.child.once("exit", () => resolve(true))),
    sleep(15000).then(() => false),
  ]);
  if (!exited) app.child.kill("SIGKILL");
  app.shell.close();
  app.main?.close();
  children.delete(app.child);
}

const q = (selector) => JSON.stringify(selector);
const near = (a, b) => a === null || a === undefined || Math.abs(a - b) <= 1;

/** Does the native view cover the website slot? Compared in window pixels, so shell zoom counts. */
async function nativeMatchesSlot(app, native, slot) {
  if (!native || !slot) return false;
  const shell = await app.shell.evaluate(
    "({ z: devicePixelRatio, w: Math.round(innerWidth * devicePixelRatio), h: Math.round(innerHeight * devicePixelRatio) })",
  );
  const close = (a, b) => a === null || a === undefined || Math.abs(a - b) <= 3;
  const top = slot.top * shell.z;
  return (
    close(native.bounds.x, slot.left * shell.z) &&
    close(native.bounds.y, top) &&
    close(native.bounds.width, slot.width * shell.z) &&
    close(native.bounds.height, Math.min(slot.height * shell.z, shell.h - top)) &&
    (native.bounds.x ?? 0) + native.bounds.width <= shell.w + 1
  );
}
const click = (app, selector) =>
  app.shell.evaluate(
    `(() => { const e = document.querySelector(${q(selector)}); if (!e) return false; e.click(); return true; })()`,
  );
const clickText = (app, selector, text) =>
  app.shell.evaluate(`(() => {
    const e = [...document.querySelectorAll(${q(selector)})].find((n) => n.textContent.trim() === ${q(text)});
    if (!e) return false; e.click(); return true; })()`);
async function type(app, selector, text) {
  await app.shell.evaluate(`document.querySelector(${q(selector)}).focus()`);
  await app.shell.send("Input.insertText", { text });
}
const rect = (app, selector) =>
  app.shell.evaluate(`(() => { const e = document.querySelector(${q(selector)}); if (!e) return null;
    const r = e.getBoundingClientRect(); const s = getComputedStyle(e);
    return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), width: Math.round(r.width), height: Math.round(r.height), visible: s.visibility !== "hidden" && s.display !== "none" && r.width > 0 }; })()`);
const triggerLabel = (app) =>
  app.shell.evaluate(
    `document.querySelector(".today-position-trigger")?.getAttribute("aria-label") ?? null`,
  );

async function choosePosition(app, label) {
  await click(app, ".today-position-trigger");
  await waitFor(
    app.shell,
    `!!document.querySelector(".today-position-menu")`,
    "position menu",
    4000,
  );
  const ok = await clickText(app, ".today-position-menu [role=menuitemradio]", label);
  await sleep(500);
  return ok;
}

async function overflow(app) {
  return app.shell.evaluate(`(() => {
    const shell = document.querySelector(".lattice-shell");
    const offenders = [...document.querySelectorAll("button, input, .coach-today-strip, .browser-toolbar, .tab-strip")]
      .map((e) => ({ e, r: e.getBoundingClientRect() }))
      .filter(({ e, r }) => r.width > 0 && r.right > window.innerWidth + 1 && getComputedStyle(e).visibility !== "hidden")
      .slice(0, 6)
      .map(({ e, r }) => (e.className || e.tagName) + "@" + Math.round(r.right));
    return { innerWidth: window.innerWidth, shellScroll: shell.scrollWidth, docScroll: document.documentElement.scrollWidth, offenders };
  })()`);
}

function localDay(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function findTracker() {
  const desktops = await readdir(path.join(vault, "Desktops"));
  for (const name of desktops) {
    const file = path.join(vault, "Desktops", name, "Planner/Coach/tracker.coach");
    try {
      await readFile(file);
      return { file, desktop: path.join(vault, "Desktops", name) };
    } catch {}
  }
  throw new Error(`No tracker in ${desktops.join(", ")}`);
}

/** Earlier days of use: a daily routine, tasks across days, a saved report and a plan. */
async function seedFixture() {
  const { file, desktop } = await findTracker();
  const tracker = JSON.parse(await readFile(file, "utf8"));
  const created = "2026-11-30T00:00:00.000Z";
  const yesterday = localDay(-1);
  tracker.routines.push({
    id: "routine-calendar-check",
    title: "Check the calendar",
    kind: "todo",
    repeat: "daily",
    time: "08:05",
    tags: ["routine"],
    steps: [],
    active: true,
    createdAt: created,
  });
  const reportPath = `Planner/Days/${yesterday}/Report - Reply to Sam.md`;
  tracker.tasks.push(
    {
      id: "task-reply-sam",
      title: "Reply to Sam",
      kind: "todo",
      date: yesterday,
      time: "16:45",
      project: "Studio",
      tags: ["follow-up"],
      steps: [],
      notes: "Confirm the scope and the time for the check-in.",
      createdAt: created,
      doneAt: `${yesterday}T09:00:00.000Z`,
      outcome: "Sent the reply",
      reportPath,
    },
    {
      id: "task-launch",
      title: "Review launch checklist",
      kind: "todo",
      date: localDay(2),
      project: "BaseOfUI",
      tags: ["planning"],
      steps: [],
      notes: "",
      createdAt: created,
    },
    {
      id: `routine-calendar-check-${localDay(-2)}`,
      title: "Check the calendar",
      kind: "todo",
      date: localDay(-2),
      tags: ["routine"],
      steps: [],
      notes: "",
      routineId: "routine-calendar-check",
      occurrence: localDay(-2),
      createdAt: created,
      doneAt: `${localDay(-2)}T01:00:00.000Z`,
    },
  );
  await writeFile(file, `${JSON.stringify(tracker, null, 2)}\n`);
  const day = path.join(desktop, "Planner/Days", yesterday);
  await mkdir(day, { recursive: true });
  await writeFile(
    path.join(day, "Report - Reply to Sam.md"),
    `# Reply to Sam\n\n- Day: ${yesterday} 16:45\n- Project: Studio\n\n## Outcome\n\nSent the reply with three follow-ups.\n`,
  );
}

startXvfb();
await sleep(800);
if (!packaged) previewUrl = await startPreview();
let app;
try {
  /* ------------- First run creates the workspace; then seed realistic earlier data ------------- */
  app = await launch("first-run");
  await waitFor(
    app.shell,
    `!!document.querySelector(".coach-today-rail .coach-rail-label")`,
    "first-run Today rail",
    40000,
  );
  check(
    "first run: Today ready without a workspace error",
    !(await app.shell.evaluate(`document.body.textContent.includes("not available")`)),
  );
  await sleep(1500);
  await quit(app);
  app = null;
  await seedFixture();

  /* ------------------------------ Second launch: drive the views ------------------------------ */
  app = await launch("seed");
  await resize(app, 1280, 820);
  await waitFor(app.shell, `!!document.querySelector(".coach-titlebar")`, "Coach title bar", 30000);
  await waitFor(
    app.shell,
    `!!document.querySelector(".coach-today-rail .coach-rail-now, .coach-today-rail .coach-rail-label")`,
    "Today rail ready",
    30000,
  );
  // The user's existing preference: expanded workspace navigation.
  await app.shell.evaluate(`localStorage.setItem("lattice.navigation-mode.v1", "expanded")`);

  const modes = await app.shell.evaluate(
    `[...document.querySelectorAll(".coach-titlebar .coach-modes button, .coach-titlebar .coach-browser-button")].map((b) => b.textContent.trim())`,
  );
  check(
    "header order Focus/Inbox/Routines/Journal/Spread/Browser",
    modes.join() === "Focus,Inbox,Routines,Journal,Spread,Browser",
    modes,
  );
  check("Today trigger defaults to Left", (await triggerLabel(app)) === "Today position, Left");

  // Inbox: type a thought and paste a link.
  await clickText(app, ".coach-modes button", "Inbox");
  await waitFor(app.shell, `!!document.querySelector("#coach-thought-box")`, "Thought box");
  await type(app, "#coach-thought-box", "Ask Sam if Monday can move to the afternoon");
  await clickText(app, ".coach-thought button[type=submit]", "Save thought");
  await waitFor(
    app.shell,
    `document.querySelector(".coach-inbox .coach-feed")?.textContent.includes("Ask Sam if Monday")`,
    "thought in stream",
  );
  await type(app, "#coach-thought-box", "https://example.com/brief");
  await click(app, ".coach-thought button[type=submit]");
  await waitFor(
    app.shell,
    `document.querySelectorAll(".coach-inbox-item").length >= 2`,
    "second item",
  );
  const inboxOrder = await app.shell.evaluate(
    `[...document.querySelectorAll(".coach-inbox-item p")].map((p) => p.textContent.trim())`,
  );
  check(
    "Inbox is one newest-first stream",
    inboxOrder[0] === "https://example.com/brief" && inboxOrder[1]?.startsWith("Ask Sam"),
    inboxOrder,
  );
  check(
    "pasted link offers Open link",
    await app.shell.evaluate(
      `[...document.querySelectorAll(".coach-inbox-item button")].some((b) => b.textContent.includes("Open link"))`,
    ),
  );
  await screenshot(app, "inbox-1280");

  // Draft survives a placement change.
  await type(app, "#coach-thought-box", "draft kept");
  await choosePosition(app, "Right");
  const railRight = await rect(app, ".coach-today-rail");
  const stageRight = await rect(app, ".web-stage");
  check(
    "Right puts Today on the right edge",
    railRight && stageRight && railRight.left >= stageRight.right - 1,
    { railRight, stageRight },
  );
  check(
    "Thought box draft survives placement change",
    (await app.shell.evaluate(`document.querySelector("#coach-thought-box").value`)) ===
      "draft kept",
  );
  await choosePosition(app, "Hidden");
  check("Hidden removes the rail", !(await rect(app, ".coach-today-rail")));
  check(
    "trigger stays visible when hidden",
    (await rect(app, ".today-position-trigger"))?.visible &&
      (await triggerLabel(app)) === "Today position, Hidden",
  );
  check(
    "Hidden trigger draws a dashed square",
    await app.shell.evaluate(
      `!!document.querySelector(".today-position-trigger svg[data-icon='square-dashed']")`,
    ),
  );
  const stageHidden = await rect(app, ".web-stage");
  check(
    "Hidden reclaims the width",
    stageHidden.left <= 1 && stageHidden.width >= (await app.shell.evaluate("innerWidth")) - 2,
    stageHidden,
  );
  await screenshot(app, "inbox-1280-hidden");

  // Keyboard: ArrowDown opens and focuses, arrows move, Escape closes and returns focus.
  await app.shell.evaluate(`document.querySelector(".today-position-trigger").focus()`);
  await app.shell.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "ArrowDown",
    code: "ArrowDown",
    windowsVirtualKeyCode: 40,
  });
  await sleep(200);
  const focused1 = await app.shell.evaluate(`document.activeElement?.textContent.trim()`);
  await app.shell.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "ArrowDown",
    code: "ArrowDown",
    windowsVirtualKeyCode: 40,
  });
  await sleep(150);
  const focused2 = await app.shell.evaluate(`document.activeElement?.textContent.trim()`);
  await app.shell.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await sleep(200);
  const afterEscape = await app.shell.evaluate(
    `({ menu: !!document.querySelector(".today-position-menu"), focus: document.activeElement?.className })`,
  );
  check("arrow keys move through the menu", focused1 === "Hidden" && focused2 === "Left", {
    focused1,
    focused2,
  });
  check(
    "Escape closes and refocuses the trigger",
    !afterEscape.menu && String(afterEscape.focus).includes("today-position-trigger"),
    afterEscape,
  );
  await click(app, ".today-position-trigger");
  await sleep(150);
  await screenshot(app, "position-menu-1280");
  const checked = await app.shell.evaluate(
    `[...document.querySelectorAll(".today-position-menu [aria-checked=true]")].map((b) => b.textContent.trim())`,
  );
  check("menu checks the active item", checked.join() === "Hidden", checked);
  await app.shell.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: 640,
    y: 500,
    button: "left",
    clickCount: 1,
  });
  await app.shell.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: 640,
    y: 500,
    button: "left",
    clickCount: 1,
  });
  await sleep(200);
  check(
    "outside click dismisses the menu",
    !(await app.shell.evaluate(`!!document.querySelector(".today-position-menu")`)),
  );
  await choosePosition(app, "Left");
  check("Left restores the rail", (await rect(app, ".coach-today-rail"))?.left === 0);

  // Routines: mark today's occurrence done, then see it in the habit tracker.
  await clickText(app, ".coach-modes button", "Routines");
  await waitFor(app.shell, `!!document.querySelector(".coach-routines-view")`, "Routines");
  const routineCount = await app.shell.evaluate(
    `document.querySelectorAll(".coach-routines-view .coach-done-toggle").length`,
  );
  const todayIsWeekend = [0, 6].includes(new Date().getDay());
  check(
    "Routines Today lists today's occurrences",
    todayIsWeekend ? routineCount === 1 : routineCount === 4,
    { routineCount, todayIsWeekend },
  );
  if (todayIsWeekend)
    check(
      "weekday routines say when they run next",
      await app.shell.evaluate(
        `document.querySelector(".coach-routines-view").textContent.includes("repeats weekdays. Next up")`,
      ),
    );
  let doneTitle = null;
  if (routineCount > 0) {
    doneTitle = await app.shell.evaluate(
      `document.querySelector(".coach-routines-view .coach-entry strong").textContent`,
    );
    await click(app, ".coach-routines-view .coach-done-toggle");
    await waitFor(
      app.shell,
      `document.querySelector(".coach-routines-view .coach-done-toggle")?.getAttribute("aria-pressed") === "true"`,
      "marked done",
    );
  }
  await screenshot(app, "routines-today-1280");
  await clickText(app, ".coach-view-tabs button", "Habit tracker");
  await waitFor(app.shell, `!!document.querySelector(".coach-habit-table")`, "habit table");
  const habit = await app.shell.evaluate(`({
    current: document.querySelectorAll("th.coach-habit-current").length,
    labels: [...document.querySelectorAll(".coach-habit-table td.coach-habit-current .coach-habit-mark")].map((e) => e.getAttribute("aria-label")),
    rows: document.querySelectorAll(".coach-habit-table tbody tr").length })`);
  check("habit tracker highlights today", habit.current === 1, habit);
  await screenshot(app, "routines-habits-1280");
  check(
    "habit tracker shows the same occurrence done",
    Boolean(doneTitle) &&
      habit.labels.some((label) => label.startsWith(doneTitle) && label.endsWith("Done")),
    habit.labels,
  );
  if (todayIsWeekend)
    check(
      "weekend: weekday routines not scheduled, not missed",
      habit.labels.filter((label) => label.endsWith("Not scheduled")).length === 3,
      habit.labels,
    );
  const past = await app.shell.evaluate(
    `[...document.querySelectorAll(".coach-habit-table tbody tr")].find((row) => row.textContent.startsWith("Check the calendar"))?.querySelectorAll(".coach-habit-mark.done").length ?? 0`,
  );
  check(
    "past completion stays visible in the week",
    past >= (new Date().getDay() === 1 ? 1 : 2),
    past,
  );

  // Journal: write a note, then find it in the Timeline with a snippet; filter.
  await clickText(app, ".coach-modes button", "Journal");
  await waitFor(
    app.shell,
    `[...document.querySelectorAll(".coach-journal-view button")].some((b) => b.textContent.includes("Write a note"))`,
    "Write a note",
  );
  await clickText(app, ".coach-journal-view button", "Write a note");
  await waitFor(app.shell, `!!document.querySelector("#coach-journal-note")`, "note composer");
  await type(
    app,
    "#coach-journal-note",
    "Saturday morning note\nCheck the calendar, then choose one thing before email.",
  );
  await clickText(app, ".coach-journal-view button", "Save note");
  await waitFor(
    app.shell,
    `document.querySelector(".coach-journal-view")?.textContent.includes("Saved “Saturday morning note”")`,
    "note saved",
  );
  await waitFor(
    app.shell,
    `document.querySelector(".today-item-list")?.textContent.includes("Saturday morning note")`,
    "note listed in day folder",
  );
  check("written note lands in today's day folder", true);
  await screenshot(app, "journal-today-1280");
  await clickText(app, ".coach-view-tabs button", "Timeline");
  await waitFor(
    app.shell,
    `document.querySelectorAll(".coach-entry-details").length >= 1`,
    "timeline entries",
  );
  const snippet = await app.shell.evaluate(
    `document.querySelector(".coach-entry-details .coach-preview")?.textContent ?? ""`,
  );
  check("Journal timeline shows a body snippet", snippet.includes("Check the calendar"), snippet);
  await screenshot(app, "journal-timeline-1280");
  await app.shell.evaluate(
    `(() => { const s = [...document.querySelectorAll(".coach-filter-fields select")].find((e) => e.closest("label").textContent.startsWith("Entry type")); s.value = "report"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`,
  );
  await sleep(300);
  const reports = await app.shell.evaluate(
    `[...document.querySelectorAll(".coach-entry-details strong")].map((e) => e.textContent)`,
  );
  check(
    "Journal type filter shows only saved reports",
    reports.length === 1 && reports[0] === "Reply to Sam",
    reports,
  );
  await app.shell.evaluate(
    `(() => { const s = [...document.querySelectorAll(".coach-filter-fields select")].find((e) => e.closest("label").textContent.startsWith("Project")); s.value = "Studio"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`,
  );
  await sleep(200);
  check(
    "Journal project comes from the report",
    (await app.shell.evaluate(`document.querySelectorAll(".coach-entry-details").length`)) === 1,
  );
  await app.shell.evaluate(`document.querySelector(".coach-entry-details summary").click()`);
  await sleep(200);
  check(
    "Journal entry expands with Open file",
    await app.shell.evaluate(
      `[...document.querySelectorAll(".coach-entry-details[open] button")].some((b) => b.textContent.includes("Open file"))`,
    ),
  );

  // Spread: Timeline default, filter, open a task.
  await clickText(app, ".coach-modes button", "Spread");
  await waitFor(app.shell, `!!document.querySelector(".coach-spread-view")`, "Spread");
  const spreadState = await app.shell.evaluate(
    `({ pressed: document.querySelector(".coach-spread-view .coach-view-tabs [aria-pressed=true]")?.textContent, cards: document.querySelectorAll(".coach-entry-button").length })`,
  );
  check(
    "Spread opens on Timeline with task cards",
    spreadState.pressed === "Timeline" && spreadState.cards >= 1,
    spreadState,
  );
  await screenshot(app, "spread-timeline-1280");
  await type(app, ".coach-spread-view input[type=search]", "zzz-no-match");
  await sleep(200);
  check(
    "Spread search filters",
    (await app.shell.evaluate(`document.querySelectorAll(".coach-entry-button").length`)) === 0,
  );
  await app.shell.evaluate(
    `(() => { const i = document.querySelector(".coach-spread-view input[type=search]"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, ""); i.dispatchEvent(new Event("input", { bubbles: true })); })()`,
  );
  await sleep(200);
  if (spreadState.cards > 0) {
    await click(app, ".coach-entry-button");
    await waitFor(
      app.shell,
      `document.querySelector(".coach-modes [aria-pressed=true]")?.textContent.trim() === "Focus"`,
      "Focus after opening",
    );
    check("clicking a Spread record opens the task in Focus", true);
  }

  // Browser with a real HTTPS page; placement changes move the native view.
  await click(app, ".coach-browser-button");
  await waitFor(
    app.shell,
    `document.querySelector(".lattice-shell")?.dataset.surface !== "today"`,
    "Browser surface",
  );
  await sleep(500);
  // Like a person would: type the address into the new-tab search, or the omnibox if a tab is open.
  const addressField = await waitFor(
    app.shell,
    `document.querySelector(".omnibox input") ? ".omnibox input" : document.querySelector("form.new-tab-search input") ? "form.new-tab-search input" : ""`,
    "address field",
    10000,
  );
  await type(app, addressField, "https://example.com/");
  await app.shell.evaluate(
    `document.querySelector(${q(addressField)}).closest("form").requestSubmit()`,
  );
  const loaded = await (async () => {
    const end = Date.now() + 20000;
    while (Date.now() < end) {
      const views = await nativeViews(app);
      const view = views.find((item) => item.url.startsWith("https://example.com"));
      if (view) return view;
      await sleep(400);
    }
    return null;
  })();
  check("real HTTPS tab loads in a native view", Boolean(loaded), loaded);
  await sleep(1200);
  const slotLeft = await rect(app, ".native-view-slot");
  const nativeLeft = (await nativeViews(app)).find((item) =>
    item.url.startsWith("https://example.com"),
  );
  check(
    "native view matches slot with Today on the left",
    nativeLeft &&
      near(nativeLeft.bounds.x, slotLeft.left) &&
      Math.abs(nativeLeft.bounds.width - slotLeft.width) <= 1,
    { slotLeft, native: nativeLeft?.bounds },
  );
  await choosePosition(app, "Right");
  await sleep(600);
  const slotRight = await rect(app, ".native-view-slot");
  const nativeRight = (await nativeViews(app)).find((item) =>
    item.url.startsWith("https://example.com"),
  );
  check(
    "native view remeasures when Today moves right",
    nativeRight &&
      near(nativeRight.bounds.x, slotRight.left) &&
      (nativeRight.bounds.x === null || nativeRight.bounds.x !== nativeLeft?.bounds.x),
    { slotRight, native: nativeRight?.bounds },
  );
  await choosePosition(app, "Hidden");
  await sleep(600);
  const slotHidden = await rect(app, ".native-view-slot");
  const nativeHidden = (await nativeViews(app)).find((item) =>
    item.url.startsWith("https://example.com"),
  );
  check(
    "native view widens when Today is hidden",
    nativeHidden &&
      Math.abs(nativeHidden.bounds.width - slotHidden.width) <= 1 &&
      nativeHidden.bounds.width > (nativeRight?.bounds.width ?? 0),
    { slotHidden, native: nativeHidden?.bounds },
  );
  check(
    "trigger reachable in Browser while hidden",
    (await rect(app, ".tab-strip .today-position-trigger"))?.visible,
  );
  await choosePosition(app, "Left");
  await sleep(400);
  await screenshot(app, "browser-1280-left");
  await quit(app);

  /* --------------------- Cold launch with the expanded-navigation profile --------------------- */
  app = await launch("cold");
  await resize(app, 1280, 820);
  await waitFor(app.shell, `!!document.querySelector(".lattice-shell")`, "shell", 30000);
  const surface = await waitFor(
    app.shell,
    `document.querySelector(".lattice-shell")?.dataset.surface`,
    "surface",
  );
  check("cold launch opens Coach", surface === "today", surface);
  await waitFor(
    app.shell,
    `!!document.querySelector(".coach-today-rail")`,
    "rail on cold launch",
    20000,
  );
  const cold = await app.shell.evaluate(`({
    nav: localStorage.getItem("lattice.navigation-mode.v1"),
    panel: (() => { const r = document.querySelector(".workspace-panel").getBoundingClientRect(); return Math.round(r.width); })(),
    rail: Math.round(document.querySelector(".coach-today-rail").getBoundingClientRect().width),
    sidebars: [...document.querySelectorAll(".workspace-panel, .coach-today-rail")].filter((e) => e.getBoundingClientRect().width > 4 && getComputedStyle(e).visibility !== "hidden").length })`);
  check(
    "expanded profile: one Today rail, no legacy sidebar in Coach",
    cold.nav === "expanded" && cold.panel <= 1 && cold.rail >= 200 && cold.sidebars === 1,
    cold,
  );
  await screenshot(app, "coach-1280-cold");
  await click(app, ".navigation-mode-toggle");
  await sleep(500);
  check(
    "hamburger shows the workspace sidebar on request",
    ((await rect(app, ".workspace-panel"))?.width ?? 0) > 100,
  );
  await click(app, ".navigation-mode-toggle");
  await sleep(450);
  check(
    "expanded preference untouched",
    (await app.shell.evaluate(`localStorage.getItem("lattice.navigation-mode.v1")`)) === "expanded",
  );
  await clickText(app, ".coach-modes button", "Inbox");
  await waitFor(
    app.shell,
    `document.querySelectorAll(".coach-inbox-item").length >= 2`,
    "inbox after restart",
  );
  check("Inbox thoughts persist across restart", true);
  // Coach Dark keeps the views readable (visual evidence only).
  await app.shell.evaluate(
    `(() => { const shell = document.querySelector(".lattice-shell"); shell.dataset.theme = "lattice-dark"; shell.classList.remove("theme-adaptive"); })()`,
  );
  await clickText(app, ".coach-modes button", "Spread");
  await sleep(400);
  await screenshot(app, "spread-dark-1280");
  await clickText(app, ".coach-modes button", "Routines");
  await sleep(400);
  await screenshot(app, "routines-dark-1280");

  // 680 px with an active native Browser tab.
  await click(app, ".coach-browser-button");
  await sleep(800);
  await resize(app, 680, 800);
  await sleep(800);
  const narrow = await overflow(app);
  check(
    "680 px Browser: no horizontal overflow",
    narrow.shellScroll <= narrow.innerWidth &&
      narrow.docScroll <= narrow.innerWidth &&
      narrow.offenders.length === 0,
    narrow,
  );
  const strip = await rect(app, ".coach-today-strip");
  check(
    "680 px: Today strip at top by default",
    strip?.visible && (await triggerLabel(app)) === "Today position, Top",
    strip,
  );
  const trigger680 = await rect(app, ".today-position-trigger");
  check(
    "680 px: Today trigger inside the window",
    trigger680 && trigger680.right <= narrow.innerWidth,
    trigger680,
  );
  const add680 = await rect(app, ".coach-strip-add");
  check("680 px: + Task inside the window", add680 && add680.right <= narrow.innerWidth, add680);
  const toolbar = await app.shell.evaluate(
    `[...document.querySelectorAll(".browser-toolbar button, .omnibox")].map((e) => Math.round(e.getBoundingClientRect().right))`,
  );
  check(
    "680 px: Browser back/address controls fit",
    toolbar.every((right) => right <= narrow.innerWidth),
    toolbar,
  );
  const native680 = (await nativeViews(app)).find((item) =>
    item.url.startsWith("https://example.com"),
  );
  const slot680 = await rect(app, ".native-view-slot");
  check(
    "680 px: native view inside window and matches slot",
    await nativeMatchesSlot(app, native680, slot680),
    { native: native680?.bounds, slot680 },
  );
  await screenshot(app, "browser-680-top");
  await choosePosition(app, "Bottom");
  await sleep(600);
  const stripBottom = await rect(app, ".coach-today-strip");
  const nativeBottom = (await nativeViews(app)).find((item) =>
    item.url.startsWith("https://example.com"),
  );
  check(
    "680 px: Bottom moves the strip below and the native view up",
    stripBottom &&
      Math.abs((await rect(app, ".native-view-slot")).bottom - stripBottom.top) <= 1 &&
      (await nativeMatchesSlot(app, nativeBottom, await rect(app, ".native-view-slot"))) &&
      (nativeBottom.bounds.y === null || nativeBottom.bounds.y < (native680?.bounds.y ?? 0)),
    { stripBottom, native: nativeBottom?.bounds },
  );
  await screenshot(app, "browser-680-bottom");
  await choosePosition(app, "Hidden");
  await sleep(600);
  check(
    "680 px: Hidden removes the strip but keeps the trigger",
    !(await rect(app, ".coach-today-strip")) &&
      (await rect(app, ".today-position-trigger"))?.visible,
  );
  const narrowMenu = await (async () => {
    await click(app, ".today-position-trigger");
    await sleep(200);
    const items = await app.shell.evaluate(
      `[...document.querySelectorAll(".today-position-menu [role=menuitemradio]")].map((b) => b.textContent.trim())`,
    );
    await click(app, ".today-position-trigger");
    return items;
  })();
  check(
    "narrow menu offers Hidden/Top/Bottom",
    narrowMenu.join() === "Hidden,Top,Bottom",
    narrowMenu,
  );
  await resize(app, 1280, 820);
  check(
    "desktop and narrow choices are independent",
    (await triggerLabel(app)) === "Today position, Left",
  );
  await resize(app, 680, 800);
  check(
    "narrow choice kept after resizing back",
    (await triggerLabel(app)) === "Today position, Hidden",
  );
  // Between the narrow and desktop layouts (a zoomed or half-screen window).
  await resize(app, 820, 800);
  const middle = await overflow(app);
  const middleSlot = await rect(app, ".native-view-slot");
  check(
    "820 px Browser: compact sidebar and no overflow",
    middle.shellScroll <= middle.innerWidth + 1 &&
      middle.offenders.length === 0 &&
      middleSlot.left <= 48,
    { middle, middleSlot },
  );
  await screenshot(app, "browser-820");
  await resize(app, 680, 800);
  // Files at 680.
  await choosePosition(app, "Top");
  await app.shell.evaluate(`document.querySelector(".coach-strip-toggle")?.click()`);
  await sleep(300);
  await app.shell.evaluate(
    `[...document.querySelectorAll(".coach-rail-fold > button")].find((b) => b.textContent.includes("Tools"))?.click()`,
  );
  await sleep(200);
  await clickText(app, ".coach-rail-tool", "Files & Inbox");
  await waitFor(
    app.shell,
    `document.querySelector(".lattice-shell")?.dataset.surface === "files"`,
    "Files",
    10000,
  );
  await sleep(800);
  const files = await overflow(app);
  check(
    "680 px Files: no horizontal overflow and trigger reachable",
    files.shellScroll <= files.innerWidth &&
      files.docScroll <= files.innerWidth &&
      (await rect(app, ".today-position-trigger"))?.right <= files.innerWidth,
    files,
  );
  await screenshot(app, "files-680");
  await quit(app);
  app = null;

  // Files written by the run, as evidence that real persistence was used.
  const desktops = await readdir(path.join(vault, "Desktops")).catch(() => []);
  check("vault has desktop folders", desktops.length > 0, desktops);
} catch (error) {
  check("run completed", false, String(error?.stack ?? error));
  if (app) console.log(app.log().slice(-3000));
} finally {
  if (app) await quit(app).catch(() => undefined);
  killAll();
  clearTimeout(hardTimer);
}

const evidence = { at: new Date().toISOString(), packaged, fixture, results, passed: !failed };
await writeFile(
  path.join(artifacts, "four-views-evidence.json"),
  `${JSON.stringify(evidence, null, 2)}\n`,
);
console.log(`${results.filter((item) => item.ok).length}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
