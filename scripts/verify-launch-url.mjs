/** End-to-end launch checks use a disposable OS config root and a loopback fixture only. */
import { spawn, spawnSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const executable = path.join(root, "out/Lattice-linux-x64/Lattice");
const fixture = await mkdtemp(path.join(os.tmpdir(), "coach-launch-check-"));
const environment = {
  ...process.env,
  XDG_CONFIG_HOME: path.join(fixture, "config"),
  COACH_LAUNCH_TRACE: "1",
};
delete environment.LATTICE_DEV_SERVER_URL;
const keyPath = path.join(fixture, "fixture-key.pem");
const certificatePath = path.join(fixture, "fixture-cert.pem");
const certificate = spawnSync(
  "openssl",
  [
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    keyPath,
    "-out",
    certificatePath,
    "-days",
    "1",
    "-subj",
    "/CN=localhost",
    "-addext",
    "subjectAltName=IP:127.0.0.1,DNS:localhost",
  ],
  { encoding: "utf8" },
);
if (certificate.status !== 0) throw new Error("Could not create the disposable TLS fixture.");
const cert = await readFile(certificatePath);
const spki = new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" });
const certificatePin = createHash("sha256").update(spki).digest("base64");
const requests = [];
const server = createServer({ key: await readFile(keyPath), cert }, (request, response) => {
  // Favicon discovery may fetch the same HTML; count actual native document navigations only.
  if (request.headers["sec-fetch-dest"] === "document") requests.push(request.url);
  response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
  response.end(
    "<!doctype html><title>Coach notes shortcut check</title><h1>Local shortcut check</h1>",
  );
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("No fixture port.");
const origin = `https://127.0.0.1:${address.port}`;
let main = null;
let logs = "";
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, label) {
  const deadline = Date.now() + 25000;
  while (!predicate()) {
    if (main?.exitCode !== null && main?.exitCode !== undefined) {
      throw new Error(`Coach exited while waiting for ${label}: ${logs.slice(-1800)}`);
    }
    if (Date.now() >= deadline) throw new Error(`Timed out: ${label}. ${logs.slice(-1800)}`);
    await pause(100);
  }
}
function start(destination) {
  const child = spawn(
    executable,
    [
      `--ignore-certificate-errors-spki-list=${certificatePin}`,
      "--open-url",
      `${origin}${destination}`,
    ],
    {
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout.on("data", (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    logs += chunk.toString();
  });
  return child;
}
async function second(destination) {
  const child = start(destination);
  const result = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Second launch did not hand off."));
    }, 10000);
    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timeout);
      resolve(code);
    });
  });
  if (result !== 0) throw new Error(`Second launch exited ${result}.`);
}
async function stop() {
  if (!main || main.exitCode !== null || main.signalCode !== null) return;
  const child = main;
  await new Promise((resolve) => {
    const timeout = setTimeout(() => child.kill("SIGKILL"), 2000);
    child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
    child.kill("SIGTERM");
  });
  main = null;
}

try {
  main = start("/notes");
  await until(() => requests.includes("/notes"), "cold-start destination after session restore");
  await second("/other");
  await until(() => requests.includes("/other"), "running-instance destination");
  await second("/notes");
  await pause(1000);
  if (requests.filter((url) => url === "/notes").length !== 1) {
    throw new Error("Repeated shortcut duplicated or reloaded the notes tab.");
  }
  await stop();
  main = start("/notes");
  await until(() => requests.filter((url) => url === "/notes").length >= 2, "relaunch destination");
  await pause(1000);
  if (requests.filter((url) => url === "/notes").length !== 2) {
    throw new Error("Cold relaunch duplicated the destination.");
  }
  const evidence = {
    coldStart: true,
    runningInstanceHandoff: true,
    existingTabReused: true,
    relaunch: true,
    requests: requests.filter((url) => url === "/notes" || url === "/other"),
    disposableConfig: true,
    loopbackTlsFixture: true,
    temporaryCertificatePinned: true,
    fixture,
  };
  const artifacts = path.join(root, "artifacts/notes-shortcut");
  await mkdir(artifacts, { recursive: true });
  await writeFile(
    path.join(artifacts, "launch-check.json"),
    `${JSON.stringify(evidence, null, 2)}\n`,
  );
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await stop();
  server.close();
}
