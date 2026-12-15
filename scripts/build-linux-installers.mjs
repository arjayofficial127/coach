import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Arch, build, Platform } from "electron-builder";
import { createSourceManifest } from "./source-manifest.mjs";

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const portable = path.join(root, "out/Lattice-linux-x64");
const release = path.join(root, "release");
const icon = path.join(root, "build/icon.png");
const project = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const { version } = project;
const manifestPath = path.join(portable, "resources/source-manifest.json");

if (process.platform !== "linux" || process.arch !== "x64") {
  throw new Error("Build the Linux x64 installers on Linux x64.");
}
if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?$/.test(version)) {
  throw new Error("Invalid Coach release version.");
}
const portableManifest = JSON.parse(await readFile(manifestPath, "utf8"));
const sourceManifest = await createSourceManifest(root);
if (portableManifest.sha256 !== sourceManifest.sha256) {
  throw new Error("Run the build and `node scripts/package.mjs --linux` before making installers.");
}

async function sha256(filename) {
  return createHash("sha256")
    .update(await readFile(filename))
    .digest("hex");
}

const protectedFiles = [
  path.join(portable, "Lattice"),
  path.join(portable, "chrome-sandbox"),
  path.join(portable, "resources/app.asar"),
];
const protectedDigests = await Promise.all(protectedFiles.map(sha256));
await mkdir(release, { recursive: true });
const staging = await mkdtemp(path.join(release, ".coach-linux-"));
await chmod(staging, 0o755);

const name = "Coach Markdown";
const description = "Local Markdown editor with formatted editing, source view, and file tabs";
const mimeTypes = "text/markdown;text/x-markdown;";
const appImageName = `Coach-Markdown-${version}-linux-x64.AppImage`;
const debName = `coach-markdown_${version}_amd64.deb`;

async function buildDeb() {
  const tree = path.join(staging, "deb");
  const control = path.join(tree, "DEBIAN");
  const application = path.join(tree, "opt/coach-markdown");
  const desktopDir = path.join(tree, "usr/share/applications");
  const iconDir = path.join(tree, "usr/share/pixmaps");
  const binaryDir = path.join(tree, "usr/bin");
  await Promise.all(
    [control, application, desktopDir, iconDir, binaryDir].map((dir) =>
      mkdir(dir, { recursive: true }),
    ),
  );
  // Explicit system library alternatives keep the package installable on Debian and Ubuntu.
  const dependencies = [
    "libasound2t64 | libasound2",
    "libatk-bridge2.0-0t64 | libatk-bridge2.0-0",
    "libatk1.0-0t64 | libatk1.0-0",
    "libc6",
    "libcups2t64 | libcups2",
    "libdbus-1-3",
    "libdrm2",
    "libgbm1",
    "libglib2.0-0t64 | libglib2.0-0",
    "libgtk-3-0t64 | libgtk-3-0",
    "libnotify4",
    "libnspr4",
    "libnss3",
    "libx11-6",
    "libxcb1",
    "libxcomposite1",
    "libxdamage1",
    "libxext6",
    "libxfixes3",
    "libxkbcommon0",
    "libxrandr2",
    "xdg-utils",
  ];
  const desktopEntry = [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${name}`,
    `Comment=${description}`,
    "Exec=coach-markdown %F",
    "TryExec=coach-markdown",
    "Icon=coach-markdown",
    `MimeType=${mimeTypes}`,
    "Categories=Utility;TextEditor;",
    "Terminal=false",
    "StartupNotify=true",
    "",
  ].join("\n");
  await Promise.all([
    cp(portable, application, { recursive: true }),
    cp(icon, path.join(iconDir, "coach-markdown.png")),
    writeFile(
      path.join(binaryDir, "coach-markdown"),
      '#!/bin/sh\nexec /opt/coach-markdown/Lattice --markdown-editor -- "$@"\n',
      { mode: 0o755 },
    ),
    writeFile(path.join(desktopDir, "coach-markdown.desktop"), desktopEntry),
    writeFile(
      path.join(control, "control"),
      [
        "Package: coach-markdown",
        `Version: ${version}`,
        "Architecture: amd64",
        "Section: editors",
        "Priority: optional",
        "Maintainer: Coach Browser Project",
        `Depends: ${dependencies.join(", ")}`,
        `Description: ${description}`,
        "",
      ].join("\n"),
    ),
  ]);
  // Chromium uses this matching helper when desktop policy blocks its user-namespace sandbox.
  const sandboxHelper = path.join(application, "chrome-sandbox");
  if (!(await lstat(sandboxHelper)).isFile()) {
    throw new Error("The Debian package requires its own Chromium sandbox helper.");
  }
  await chmod(application, 0o755);
  await chmod(sandboxHelper, 0o4755);

  await run("desktop-file-validate", [path.join(desktopDir, "coach-markdown.desktop")]);
  const archive = path.join(staging, debName);
  await run("dpkg-deb", ["--root-owner-group", "-Zgzip", "--build", tree, archive]);
  const { stdout: contents } = await run("dpkg-deb", ["--contents", archive], {
    env: { ...process.env, LC_ALL: "C" },
  });
  if (
    !/^-rwsr-xr-x\s+root\/root\s+[^\n]*\s\.\/opt\/coach-markdown\/chrome-sandbox$/m.test(contents)
  ) {
    throw new Error("The Debian archive must install chrome-sandbox as root:root with mode 4755.");
  }
}

async function buildAppImage() {
  await build({
    projectDir: root,
    prepackaged: portable,
    targets: Platform.LINUX.createTarget(["AppImage"], Arch.x64),
    publish: "never",
    config: {
      appId: "app.lattice.browser",
      productName: name,
      directories: { output: staging },
      toolsets: { appimage: "1.0.3" },
      linux: {
        executableName: "Lattice",
        artifactName: appImageName,
        category: "Office",
        icon,
        desktop: { entry: { Comment: description, MimeType: mimeTypes } },
      },
      appImage: { executableArgs: ["--markdown-editor"] },
    },
  });
}

try {
  await buildDeb();
  const buildPortable = !process.argv.includes("--deb-only");
  if (buildPortable) await buildAppImage();
  const actualDigests = await Promise.all(protectedFiles.map(sha256));
  if (actualDigests.some((digest, index) => digest !== protectedDigests[index])) {
    throw new Error("Installer creation changed the hardened portable build.");
  }
  for (const artifact of buildPortable ? [debName, appImageName] : [debName]) {
    const target = path.join(release, artifact);
    await rename(path.join(staging, artifact), target);
    await writeFile(`${target}.sha256`, `${await sha256(target)}  ${artifact}\n`);
    console.log(target);
  }
} finally {
  await rm(staging, { recursive: true, force: true });
}
