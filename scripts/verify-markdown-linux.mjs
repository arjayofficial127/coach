import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const executable = path.resolve(process.argv[2] ?? "out/Lattice-linux-x64/Lattice");
const directory = await mkdtemp(path.join(tmpdir(), "coach-markdown-verify-"));
const profile = path.join(directory, "profile");
const fixture = path.join(directory, "markdown-smoke.md");
await mkdir(profile, { mode: 0o700 });
await writeFile(
  fixture,
  "---\r\nrelease: 1\r\n---\r\n\r\n# Release checklist\n\nRead **bold** text for the old release.\r\n\r\n![Sample](sample.png)\n\n- [ ] Review\r\n\r\n| Task | Status |\n| --- | --- |\n| Review | Ready |\n",
);
await writeFile(
  path.join(directory, "sample.png"),
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf0sAAAAASUVORK5CYII=",
    "base64",
  ),
);

for (const phase of ["edit", "recover", "reopen"]) {
  await new Promise((resolve, reject) => {
    const child = spawn(executable, ["--markdown-editor", `--user-data-dir=${profile}`, fixture], {
      env: { ...process.env, COACH_MARKDOWN_VERIFY: phase },
      stdio: "inherit",
    });
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(`Markdown verification phase ${phase} timed out`));
    }, 45000);
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error(`Markdown verification phase ${phase} exited with ${code}`));
    });
  });
}
console.log(`Markdown evidence directory ${directory}`);
