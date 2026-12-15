import { spawnSync } from "node:child_process";
import {
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index < 0 ? undefined : args[index + 1];
};

if (process.platform !== "linux") throw new Error("This desktop installer supports Linux only.");
const markdownOnly = args.includes("--markdown-only");
// `--today` points Coach Notes at Coach's own Today page instead of a website.
const todayMode = !markdownOnly && args.includes("--today");
const url = markdownOnly || todayMode ? null : new URL(option("--url") ?? "");
if (url && (url.protocol !== "https:" || url.username || url.password || url.href.length > 8192)) {
  throw new Error("Choose an HTTPS notes URL without embedded credentials.");
}
const packageRoot = path.join(repositoryRoot, "out/Lattice-linux-x64");
const manifestBytes = await readFile(path.join(packageRoot, "resources/source-manifest.json"));
const manifest = JSON.parse(manifestBytes.toString("utf8"));
if (!/^[a-f0-9]{64}$/.test(manifest.sha256)) throw new Error("Invalid package source manifest.");
await stat(path.join(packageRoot, "Lattice"));

const dataRoot = path.resolve(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local/share"));
const configRoot = path.resolve(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"));
const desktopLookup = spawnSync("xdg-user-dir", ["DESKTOP"], { encoding: "utf8" });
const desktopRoot = path.resolve(
  option("--desktop-dir") ?? desktopLookup.stdout?.trim() ?? path.join(os.homedir(), "Desktop"),
);
const installedRoot = path.join(dataRoot, "coach-browser", manifest.sha256.slice(0, 16));
try {
  const installed = await readFile(path.join(installedRoot, "resources/source-manifest.json"));
  if (!installed.equals(manifestBytes))
    throw new Error("The existing install has a different manifest.");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  await mkdir(path.dirname(installedRoot), { recursive: true });
  await cp(packageRoot, installedRoot, { recursive: true, errorOnExist: true, force: false });
}
const executable = path.join(installedRoot, "Lattice");
const launcher = path.join(installedRoot, "coach-launch");
const icon = path.join(installedRoot, "coach-notes.png");
await cp(path.join(repositoryRoot, "build/icon.png"), icon);

const quoteShell = (value) => `'${value.replaceAll("'", "'\\''")}'`;
const launcherScript = [
  "#!/bin/sh",
  "binary=/opt/coach-markdown/Lattice",
  "sandbox=/opt/coach-markdown/chrome-sandbox",
  'if [ -f "$binary" ] && [ ! -L "$binary" ] && [ -x "$binary" ] &&',
  '   [ "$(/usr/bin/stat -c \'%u\' -- "$binary" 2>/dev/null)" = 0 ] &&',
  '   [ -f "$sandbox" ] && [ -x "$sandbox" ] &&',
  '   [ "$(/usr/bin/stat -c \'%u:%a\' -- "$sandbox" 2>/dev/null)" = 0:4755 ]; then',
  '  exec "$binary" "$@"',
  "fi",
  `exec ${quoteShell(executable)} "$@"`,
  "",
].join("\n");

try {
  const current = await lstat(launcher);
  if (!current.isFile() || (await readFile(launcher, "utf8")) !== launcherScript) {
    throw new Error(`Unexpected contents in the installed Coach launcher: ${launcher}`);
  }
  if ((current.mode & 0o7777) !== 0o755) await chmod(launcher, 0o755);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  const temporary = await mkdtemp(path.join(installedRoot, ".coach-launch-"));
  try {
    const staged = path.join(temporary, "coach-launch");
    await writeFile(staged, launcherScript, { mode: 0o755 });
    await chmod(staged, 0o755);
    await rename(staged, launcher);
  } finally {
    await rm(temporary, { force: true, recursive: true });
  }
}

// Desktop files unescape key values before parsing Exec arguments.
const desktopValue = (value) =>
  value
    .replaceAll("\\", "\\\\")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
const quoteExec = (value) =>
  desktopValue(`"${value.replaceAll("%", "%%").replace(/[\\"`$]/g, "\\$&")}"`);
const entry =
  (url || todayMode) &&
  [
    "[Desktop Entry]",
    "Version=1.0",
    "Type=Application",
    "Name=Coach Notes",
    todayMode ? "Comment=Open today's notes in Coach" : "Comment=Open my notes page in Coach",
    "X-Coach-Managed=true",
    todayMode
      ? `Exec=${quoteExec(launcher)} --open-today`
      : `Exec=${quoteExec(launcher)} --open-url ${quoteExec(url.href)}`,
    `TryExec=${desktopValue(launcher)}`,
    `Icon=${desktopValue(icon)}`,
    "Terminal=false",
    "StartupNotify=false",
    "Categories=Office;Utility;",
    "",
  ].join("\n");
const markdownEntry = [
  "[Desktop Entry]",
  "Type=Application",
  "Name=Coach Markdown",
  "Comment=Open or create local Markdown files",
  "X-Coach-Managed=true",
  `Exec=${quoteExec(launcher)} --markdown-editor -- %F`,
  `TryExec=${desktopValue(launcher)}`,
  `Icon=${desktopValue(icon)}`,
  "Terminal=false",
  "StartupNotify=false",
  "Categories=Utility;TextEditor;",
  "MimeType=text/markdown;text/x-markdown;",
  "",
].join("\n");

async function writeManaged(destination, content, mode) {
  try {
    const previous = await readFile(destination, "utf8");
    if (!previous.includes("X-Coach-Managed=true")) {
      throw new Error(`Preserving an existing unmanaged shortcut: ${destination}`);
    }
    if (previous !== content) await writeFile(`${destination}.previous`, previous, { mode: 0o600 });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await mkdir(path.dirname(destination), { recursive: true });
  await writeFile(destination, content, { mode });
  await chmod(destination, mode);
}

const desktopPath = path.join(desktopRoot, "Coach Notes.desktop");
const applicationPath = path.join(dataRoot, "applications/coach-notes.desktop");
const markdownApplicationPath = path.join(dataRoot, "applications/coach-markdown.desktop");
if (markdownOnly) await writeManaged(markdownApplicationPath, markdownEntry, 0o644);
if (entry) {
  await writeManaged(desktopPath, entry, 0o755);
  await writeManaged(applicationPath, entry, 0o644);
}
let autostartPath = null;
if (entry && args.includes("--autostart")) {
  autostartPath = path.join(configRoot, "autostart/coach-notes.desktop");
  await writeManaged(
    autostartPath,
    `${entry}X-GNOME-Autostart-enabled=true\nX-GNOME-Autostart-Delay=8\n`,
    0o600,
  );
}
const trusted = entry
  ? spawnSync("gio", ["set", desktopPath, "metadata::trusted", "true"], { encoding: "utf8" })
  : null;
const entries = entry ? [desktopPath, applicationPath] : [markdownApplicationPath];
const validate = spawnSync("desktop-file-validate", entries, {
  encoding: "utf8",
});
if (validate.status !== null && validate.status !== 0) {
  throw new Error(validate.stderr || validate.stdout || "Desktop Entry validation failed.");
}
if (markdownOnly) spawnSync("update-desktop-database", [path.dirname(applicationPath)]);
console.log(
  JSON.stringify(
    {
      desktopPath: entry ? desktopPath : null,
      applicationPath: entry ? applicationPath : null,
      markdownApplicationPath: markdownOnly ? markdownApplicationPath : null,
      autostartPath,
      executable,
      launcher,
      desktopTrusted: trusted?.status === 0,
      desktopEntryValidated: validate.status === 0,
    },
    null,
    2,
  ),
);
