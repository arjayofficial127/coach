/**
 * Focused regression for the Coach 0.23 candidate fixes, driven through the Chrome DevTools
 * Protocol against the built app (or a packaged executable) on Xvfb: Inbox paging past 120
 * items, Journal Timeline search across a 53-day archive, a Journal note save, the Today position
 * menu without the action hint over its choices, and the narrow Browser tab row with two or more
 * real tabs.
 *
 *   node scripts/verify-coach-candidate-fixes.mjs [path/to/Lattice]
 *
 * This historical fixture targets Coach 0.23.1 and requires HTTPS access to example.com.
 *
 * Everything runs in a throwaway HOME, profile and vault. Every CDP request has a timeout, every
 * phase has a deadline, and the whole run is killed after a hard limit, so it cannot hang.
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packaged = process.argv[2] ? path.resolve(process.argv[2]) : null;
const electronPath = packaged ?? (await import("electron")).default;
const fixture = await mkdtemp(path.join(os.tmpdir(), "coach-candidate-fixes-"));
const artifacts = path.join(root, "artifacts/coach-candidate-fixes");
await mkdir(artifacts, { recursive: true });
const home = path.join(fixture, "home");
const userData = path.join(fixture, "profile");
const vault = path.join(fixture, "vault");
await Promise.all([home, userData, vault].map((dir) => mkdir(dir, { recursive: true })));
await writeFile(
  path.join(userData, "vault.json"),
  `${JSON.stringify({ version: 1, directory: vault })}\n`,
);

const HARD_LIMIT_MS = 7 * 60_000;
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

const INBOX_COUNT = 130;
const JOURNAL_DAYS = 53;
const ARCHIVE_MARKER = "QA deep archive journal marker";
const OLDEST_INBOX = "QA oldest unique inbox marker";

/** An Inbox with more than 120 captures and a 53-day journal archive. */
async function seedArchive() {
  const { desktop } = await findTracker();
  const inbox = path.join(desktop, "Inbox");
  await mkdir(inbox, { recursive: true });
  const base = Date.now() - (INBOX_COUNT + 10) * 3600_000;
  for (let n = 0; n < INBOX_COUNT; n += 1) {
    const at = new Date(base + n * 3600_000);
    const id = String(n).padStart(3, "0");
    const text = n === 0 ? OLDEST_INBOX : `QA inbox item ${id}`;
    const file = path.join(inbox, `qa-${id}.md`);
    await writeFile(file, `---\ncreated_at: "${at.toISOString()}"\n---\n# ${text}\n`);
    await utimes(file, at, at);
  }
  for (let n = 0; n < JOURNAL_DAYS; n += 1) {
    const day = localDay(-n);
    const dir = path.join(desktop, "Planner/Days", day);
    await mkdir(dir, { recursive: true });
    const text = n === JOURNAL_DAYS - 1 ? ARCHIVE_MARKER : `Ordinary day ${n}`;
    await writeFile(path.join(dir, "Note 09.15.md"), `# ${text}\n\nWritten on ${day}.\n`);
  }
  return desktop;
}

/** Sets a React-controlled input the way typing does. */
const setInput = (app, selector, value) =>
  app.shell.evaluate(`(() => {
    const e = document.querySelector(${q(selector)}); if (!e) return false;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), "value").set;
    setter.call(e, ${q(value)}); e.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);

/** Is the element on screen and the topmost thing at its centre (not clipped or covered)? */
const onScreen = (app, selector) =>
  app.shell.evaluate(`(() => {
    const e = document.querySelector(${q(selector)}); if (!e) return { ok: false, missing: true };
    const r = e.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const inside = r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    const hit = inside ? document.elementFromPoint(x, y) : null;
    return { ok: inside && !!hit && (hit === e || e.contains(hit)), left: Math.round(r.left), right: Math.round(r.right), innerWidth };
  })()`);

startXvfb();
await sleep(800);
if (!packaged) previewUrl = await startPreview();
let app;
try {
  app = await launch("first-run");
  await waitFor(
    app.shell,
    `!!document.querySelector(".coach-today-rail .coach-rail-label, .coach-today-rail .coach-rail-now")`,
    "first-run Today rail",
    40000,
  );
  await sleep(1500);
  await quit(app);
  app = null;
  const desktop = await seedArchive();

  app = await launch("archive");
  await resize(app, 1280, 820);
  await waitFor(app.shell, `!!document.querySelector(".coach-titlebar")`, "Coach title bar", 30000);

  /* ------------------------------- 1. Inbox beyond 120 entries ------------------------------- */
  await clickText(app, ".coach-modes button", "Inbox");
  await waitFor(
    app.shell,
    `document.querySelectorAll(".coach-inbox-item").length > 0`,
    "Inbox items",
    20000,
  );
  const inboxItems = () =>
    app.shell.evaluate(
      `[...document.querySelectorAll(".coach-inbox-item > p")].map((p) => p.textContent.trim())`,
    );
  const first = await inboxItems();
  const moreLabel = await app.shell.evaluate(
    `document.querySelector(".coach-inbox .coach-more-row")?.textContent ?? ""`,
  );
  check(
    "Inbox: first page is bounded and offers older items",
    first.length === 50 &&
      moreLabel.includes("Show older items") &&
      moreLabel.includes(`of ${INBOX_COUNT}`),
    { shown: first.length, moreLabel },
  );
  for (let page = 0; page < 6; page += 1) {
    const before = (await inboxItems()).length;
    if (!(await clickText(app, ".coach-inbox .coach-more-button", "Show older items"))) break;
    await waitFor(
      app.shell,
      `document.querySelectorAll(".coach-inbox-item").length > ${before}`,
      "older Inbox page",
      15000,
    );
  }
  const all = await inboxItems();
  const numbers = all
    .map((text) => /QA inbox item (\d+)/.exec(text)?.[1])
    .filter(Boolean)
    .map(Number);
  check(
    "Inbox: every entry reachable, oldest last, no button left",
    all.length === INBOX_COUNT &&
      all.at(-1) === OLDEST_INBOX &&
      !(await app.shell.evaluate(`!!document.querySelector(".coach-inbox .coach-more-button")`)),
    { count: all.length, last: all.at(-1) },
  );
  check(
    "Inbox: order preserved newest first across pages",
    numbers.length === INBOX_COUNT - 1 && numbers.every((n, i) => i === 0 || n < numbers[i - 1]),
    { head: numbers.slice(0, 3), tail: numbers.slice(-3) },
  );
  await screenshot(app, "inbox-older-1280");

  /* ------------------------- 2. Journal Timeline search over 53 days ------------------------- */
  await clickText(app, ".coach-modes button", "Journal");
  await waitFor(app.shell, `!!document.querySelector(".coach-journal-view")`, "Journal");
  await clickText(app, ".coach-journal-view .coach-view-tabs button", "Timeline");
  await waitFor(
    app.shell,
    `[...document.querySelectorAll(".coach-journal-view .coach-entry")].length > 0 && !!document.querySelector(".coach-journal-view .coach-more-button")`,
    "unfiltered Timeline with Show older days",
    20000,
  );
  check(
    "Journal: unfiltered Timeline still pages (archive day not shown yet)",
    !(await app.shell.evaluate(
      `document.querySelector(".coach-journal-view .coach-feed").textContent.includes(${q(ARCHIVE_MARKER)})`,
    )),
  );
  // Record every empty-state text the user could see while the search runs.
  await app.shell.evaluate(`(() => {
    window.__journalEmpty = [];
    const note = () => { const e = document.querySelector(".coach-journal-view .coach-empty-line"); if (e) window.__journalEmpty.push(e.textContent); };
    window.__journalObserver?.disconnect();
    window.__journalObserver = new MutationObserver(note);
    window.__journalObserver.observe(document.body, { subtree: true, childList: true, characterData: true });
  })()`);
  await setInput(app, ".coach-journal-view input[type=search]", ARCHIVE_MARKER);
  const found = await waitFor(
    app.shell,
    `[...document.querySelectorAll(".coach-journal-view .coach-entry strong")].some((e) => e.textContent.includes(${q(ARCHIVE_MARKER)}))`,
    "archive marker found by search",
    20000,
  ).catch(() => false);
  const seen = await app.shell.evaluate("window.__journalEmpty");
  check("Journal: search finds a note 52 days back without Show older days", found === true, {
    emptyStates: [...new Set(seen)],
  });
  check(
    "Journal: no false 'No entries match' while the archive is still being read",
    !seen.includes("No entries match."),
    [...new Set(seen)],
  );
  await setInput(app, ".coach-journal-view input[type=search]", "zz no such qa entry");
  const final = await waitFor(
    app.shell,
    `document.querySelector(".coach-journal-view .coach-empty-line")?.textContent === "No entries match." ? document.querySelector(".coach-journal-view .coach-result").textContent : ""`,
    "final no-match",
    20000,
  ).catch(() => "");
  check(
    "Journal: a real miss reports 'No entries match' once all days are read",
    final === "0 entries",
    final,
  );
  await setInput(app, ".coach-journal-view input[type=search]", "");
  await waitFor(
    app.shell,
    `!!document.querySelector(".coach-journal-view .coach-more-button")`,
    "paging after clearing search",
    8000,
  ).catch(() => false);
  check(
    "Journal: clearing the search returns to the paged timeline",
    await app.shell.evaluate(
      `!!document.querySelector(".coach-journal-view .coach-more-button") && !document.querySelector(".coach-journal-view .coach-feed").textContent.includes(${q(ARCHIVE_MARKER)})`,
    ),
  );
  await setInput(app, ".coach-journal-view input[type=search]", ARCHIVE_MARKER);
  await sleep(600);
  await screenshot(app, "journal-archive-search-1280");
  await setInput(app, ".coach-journal-view input[type=search]", "");

  /* ------------------------------- Journal note save + Timeline ------------------------------ */
  await clickText(app, ".coach-journal-view .coach-view-tabs button", "Today");
  await waitFor(
    app.shell,
    `[...document.querySelectorAll(".coach-journal-view button")].some((b) => b.textContent.includes("Write a note"))`,
    "Write a note",
  );
  await clickText(app, ".coach-journal-view button", "Write a note");
  await waitFor(app.shell, `!!document.querySelector("#coach-journal-note")`, "note composer");
  await type(app, "#coach-journal-note", "QA journal save check");
  await clickText(app, ".coach-journal-view button[type=submit]", "Save note");
  const saved = await waitFor(
    app.shell,
    `document.querySelector(".coach-journal-view .coach-result")?.textContent ?? ""`,
    "note result",
  ).catch((error) => String(error));
  const todayDir = path.join(desktop, "Planner/Days", localDay(0));
  const notes = (await readdir(todayDir).catch(() => [])).filter((name) =>
    /^Note \d\d\.\d\d( \d+)?\.md$/.test(name),
  );
  const contents = await Promise.all(
    notes.map((name) => readFile(path.join(todayDir, name), "utf8")),
  );
  check(
    "Journal: Write a note saves Note HH.MM.md in today's folder",
    saved.startsWith("Saved") && contents.some((text) => text.includes("QA journal save check")),
    { saved, notes },
  );
  await clickText(app, ".coach-journal-view .coach-view-tabs button", "Timeline");
  check(
    "Journal: the new note appears in Timeline",
    await waitFor(
      app.shell,
      `document.querySelector(".coach-journal-view .coach-feed")?.textContent.includes("QA journal save check")`,
      "note in Timeline",
    ).catch(() => false),
  );

  /* --------------------------- Position menu: no hint over choices --------------------------- */
  await click(app, ".today-position-trigger");
  await waitFor(
    app.shell,
    `!!document.querySelector(".today-position-menu")`,
    "position menu",
    4000,
  );
  const menuCheck = [];
  for (let index = 0; index < 3; index += 1) {
    await app.shell.evaluate(
      `document.querySelectorAll(".today-position-menu [role=menuitemradio]")[${index}]?.focus()`,
    );
    await sleep(450);
    menuCheck.push(
      await app.shell.evaluate(`(() => {
        const tip = document.getElementById("coach-action-popover");
        const tipVisible = !!tip && tip.getBoundingClientRect().width > 0 && getComputedStyle(tip).visibility !== "hidden" && getComputedStyle(tip).opacity !== "0";
        const labels = [...document.querySelectorAll(".today-position-menu [role=menuitemradio] span")].map((s) => {
          const r = s.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return s.textContent + ":" + (hit === s || s.contains(hit) || s.parentElement.contains(hit) ? "clear" : "covered");
        });
        return { focused: document.activeElement?.textContent.trim(), tipVisible, tip: tipVisible ? tip.textContent : "", labels };
      })()`),
    );
  }
  await screenshot(app, "position-menu-focus-1280");
  check(
    "Position menu: focused choices show no action hint and all labels stay legible",
    menuCheck.every(
      (item) =>
        !item.tipVisible &&
        item.labels.length === 3 &&
        item.labels.every((l) => l.endsWith(":clear")),
    ),
    menuCheck,
  );
  await app.shell.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await app.shell.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await sleep(300);
  await app.shell.evaluate(`document.querySelector(".coach-browser-button")?.focus()`);
  await sleep(450);
  check(
    "Action hints still appear on other controls",
    await app.shell.evaluate(
      `(() => { const t = document.getElementById("coach-action-popover"); return !!t && t.textContent.trim().length > 0; })()`,
    ),
  );
  await app.shell.evaluate(`document.activeElement?.blur()`);

  /* ---------------------- 3. Narrow Browser with several real web tabs ---------------------- */
  await click(app, ".coach-browser-button");
  await waitFor(
    app.shell,
    `document.querySelector(".lattice-shell")?.dataset.surface !== "today"`,
    "Browser surface",
  );
  const openSite = async (url, count) => {
    const field = await waitFor(
      app.shell,
      `document.querySelector(".omnibox input") ? ".omnibox input" : document.querySelector("form.new-tab-search input") ? "form.new-tab-search input" : ""`,
      "address field",
      10000,
    );
    await setInput(app, field, "");
    await type(app, field, url);
    await app.shell.evaluate(`document.querySelector(${q(field)}).closest("form").requestSubmit()`);
    const end = Date.now() + 20000;
    while (Date.now() < end) {
      const views = (await nativeViews(app)).filter((item) =>
        item.url.startsWith("https://example.com"),
      );
      if (views.length >= count) return true;
      await sleep(400);
    }
    return false;
  };
  check("Browser: first real tab loads", await openSite("https://example.com/", 1));
  await click(app, ".new-tab-button");
  await sleep(800);
  check("Browser: second real tab loads", await openSite("https://example.com/?second", 2));
  await sleep(1000);
  await resize(app, 680, 800);
  await sleep(1200);

  const measureRow = async (label) => {
    const layout = await overflow(app);
    const newTab = await onScreen(app, ".tab-strip .new-tab-button");
    const strip = await rect(app, ".tab-strip");
    const add = await rect(app, ".coach-strip-add");
    const activeClose = await onScreen(app, ".tab-strip .browser-tab.active .tab-close");
    check(
      `${label}: shell does not overflow`,
      layout.shellScroll <= layout.innerWidth && layout.docScroll <= layout.innerWidth,
      layout,
    );
    check(`${label}: New tab on screen and clickable`, newTab.ok, newTab);
    check(
      `${label}: active tab and its close button visible, clear of New tab`,
      activeClose.ok && activeClose.right <= newTab.left,
      { activeClose, newTab },
    );
    check(`${label}: Today + Task inside the window`, add && add.right <= layout.innerWidth, add);
    check(`${label}: tab strip fits the window`, strip && strip.right <= layout.innerWidth, strip);
  };
  const nativeOk = async (label) => {
    await sleep(800);
    const views = await nativeViews(app);
    const visible = views.filter(
      (item) => item.url.startsWith("https://example.com") && item.visible !== false,
    );
    const slot = await rect(app, ".native-view-slot");
    const matches = [];
    for (const view of visible) matches.push(await nativeMatchesSlot(app, view, slot));
    check(
      `${label}: active web view matches its slot`,
      visible.length >= 1 && matches.some(Boolean),
      {
        slot,
        views: visible.map((item) => ({ url: item.url, bounds: item.bounds })),
      },
    );
  };
  await measureRow("680 px, two web tabs");
  await nativeOk("680 px, two web tabs");
  // Every tab stays reachable: bring each into view the way the row does, then hit-test it.
  const tabCount = await app.shell.evaluate(
    `document.querySelectorAll(".tab-strip .browser-tab").length`,
  );
  const reach = [];
  for (let index = 0; index < tabCount; index += 1) {
    await app.shell.evaluate(
      `document.querySelectorAll(".tab-strip .browser-tab")[${index}].scrollIntoView({ block: "nearest", inline: "nearest" })`,
    );
    await sleep(150);
    reach.push(
      await app.shell.evaluate(`(() => {
        const tab = document.querySelectorAll(".tab-strip .browser-tab")[${index}];
        const close = tab.querySelector(".tab-close, .tab-spinner"); const r = close.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { title: tab.querySelector(".tab-title")?.textContent, closeRight: Math.round(r.right), clear: tab.contains(hit) };
      })()`),
    );
  }
  check(
    "680 px: every tab's close control reachable",
    reach.every((item) => item.clear && item.closeRight <= 680),
    reach,
  );
  await screenshot(app, "browser-680-two-tabs");

  // More tabs than fit: the row scrolls, New tab stays put, the wheel scrolls the row.
  for (let n = 0; n < 4; n += 1) {
    await click(app, ".new-tab-button");
    await sleep(500);
  }
  await sleep(800);
  await measureRow("680 px, six tabs");
  const wheel = await app.shell.evaluate(
    `(() => { const s = document.querySelector(".tab-strip"); s.scrollLeft = 0; const r = s.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), scrollable: s.scrollWidth > s.clientWidth }; })()`,
  );
  await app.shell.send("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: wheel.x,
    y: wheel.y,
    deltaX: 0,
    deltaY: 240,
  });
  await sleep(400);
  const scrolled = await app.shell.evaluate(`document.querySelector(".tab-strip").scrollLeft`);
  check(
    "680 px, six tabs: the row scrolls and the wheel moves it",
    wheel.scrollable && scrolled > 0,
    { ...wheel, scrolled },
  );
  await screenshot(app, "browser-680-six-tabs");
  // Back to a web tab: it comes into view and its page is shown in the slot.
  await app.shell.evaluate(
    `(() => { const t = [...document.querySelectorAll(".tab-strip .browser-tab")].find((e) => e.querySelector(".tab-title")?.textContent.includes("Example")); t.scrollIntoView({ inline: "nearest", block: "nearest" }); t.querySelector(".tab-select").click(); })()`,
  );
  await sleep(1000);
  await measureRow("680 px, web tab reselected");
  await nativeOk("680 px, web tab reselected");
  await screenshot(app, "browser-680-web-tab");
  await quit(app);
  app = null;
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
  path.join(artifacts, `candidate-fixes-evidence${process.env.COACH_EVIDENCE_SUFFIX ?? ""}.json`),
  `${JSON.stringify(evidence, null, 2)}\n`,
);
console.log(`${results.filter((item) => item.ok).length}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
