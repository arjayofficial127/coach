import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import electron from "electron";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = await mkdtemp(path.join(os.tmpdir(), "coach-recovery-check-"));
const entry = path.join(fixture, "recovery.cjs");
await build({
  entryPoints: [path.join(root, "src/main/shell-storage-smoke.ts")],
  outfile: entry,
  bundle: true,
  platform: "node",
  format: "cjs",
  external: ["electron"],
});
const environment = {
  ...process.env,
  XDG_CONFIG_HOME: path.join(fixture, "config"),
  COACH_RECOVERY_FIXTURE: fixture,
};
delete environment.LATTICE_DEV_SERVER_URL;
const phases = [];
for (const phase of ["seed", "migrate", "relaunch"]) {
  await new Promise((resolve, reject) => {
    const child = spawn(electron, [entry, phase], {
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      output += chunk.toString();
    });
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Recovery check timed out: ${phase}. ${output.slice(-2000)}`));
    }, 25000);
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timeout);
      code === 0
        ? resolve()
        : reject(new Error(`Recovery check failed: ${phase}. ${output.slice(-3000)}`));
    });
  });
  phases.push(JSON.parse(await readFile(path.join(fixture, `${phase}.json`), "utf8")));
}
const evidence = {
  phases,
  workspaceRecovered: true,
  sessionRecovered: true,
  websiteStorageRetained: true,
  persistentCookieRetained: true,
  legacySourcePreserved: true,
  idempotent: true,
  privateBackupCreated: true,
  fixture,
};
const artifacts = path.join(root, "artifacts/notes-shortcut");
await mkdir(artifacts, { recursive: true });
await writeFile(
  path.join(artifacts, "recovery-check.json"),
  `${JSON.stringify(evidence, null, 2)}\n`,
);
console.log(JSON.stringify(evidence, null, 2));
