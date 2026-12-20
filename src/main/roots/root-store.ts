import { randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";

const rootEntry = z.object({ id: z.uuid(), directory: z.string() });
export type RootEntry = z.infer<typeof rootEntry>;
const registrySchema = z.object({
  version: z.literal(1),
  roots: z.array(rootEntry),
  activeId: z.uuid().nullable(),
  exportJob: z.object({ rootId: z.uuid(), destination: z.string() }).optional(),
});
type Registry = z.infer<typeof registrySchema>;

export function inside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

export function runtimePath(root: string): string {
  return path.join(root, ".coach", "runtime");
}

function directoryWithoutLink(directory: string): boolean {
  try {
    return lstatSync(directory).isDirectory();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export function availableRoot(root: string): boolean {
  try {
    return realpathSync(root) === root && directoryWithoutLink(root);
  } catch {
    return false;
  }
}

export function transientProfileEntry(name: string): boolean {
  return /^(?:Singleton(?:Lock|Cookie|Socket)|LOCK|DevToolsActivePort|Cache|Code Cache|GPUCache|ShaderCache|DawnGraphiteCache|DawnWebGPUCache|Crashpad)$/i.test(
    name,
  );
}

export function prepareRoot(root: string, legacyDirectory?: string): string {
  if (!availableRoot(root)) throw new Error("The root folder is unavailable.");
  const metadata = path.join(root, ".coach");
  mkdirSync(metadata, { recursive: true, mode: 0o700 });
  if (!directoryWithoutLink(metadata)) throw new Error("The root has a linked .coach folder.");
  const runtime = runtimePath(root);
  if (directoryWithoutLink(runtime)) {
    if (!directoryWithoutLink(path.join(runtime, "chromium"))) {
      throw new Error("The root's browser storage is unavailable.");
    }
    return runtime;
  }
  if (existsSync(runtime)) throw new Error("The root has a linked or invalid runtime folder.");
  const temporary = mkdtempSync(path.join(metadata, ".runtime-"));
  try {
    const chromium = path.join(temporary, "chromium");
    mkdirSync(chromium, { mode: 0o700 });
    if (legacyDirectory) {
      for (const [name, target] of [
        ["profiles.json", temporary],
        ["profile-avatars", temporary],
        ["Partitions", chromium],
        ["Local State", chromium],
      ] as const) {
        const source = path.join(legacyDirectory, name);
        if (!existsSync(source)) continue;
        cpSync(source, path.join(target, name), {
          recursive: true,
          filter: (entry) => {
            const info = lstatSync(entry);
            return (
              !transientProfileEntry(path.basename(entry)) && (info.isFile() || info.isDirectory())
            );
          },
          errorOnExist: true,
          force: false,
        });
      }
    }
    renameSync(temporary, runtime);
    return runtime;
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

export class RootStore {
  private readonly filename: string;
  private data: Registry;

  constructor(readonly installDirectory: string) {
    this.filename = path.join(installDirectory, "coach-roots.json");
    try {
      this.data = registrySchema.parse(JSON.parse(readFileSync(this.filename, "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.data = { version: 1, roots: [], activeId: null };
    }
  }

  get active() {
    return this.data.roots.find((entry) => entry.id === this.data.activeId);
  }

  get exportJob() {
    return this.data.exportJob;
  }

  find(id: string) {
    return this.data.roots.find((entry) => entry.id === id);
  }

  list() {
    return {
      activeId: this.data.activeId,
      roots: this.data.roots.map(({ id, directory }) => ({
        id,
        name: path.basename(directory),
        location: directory,
        available: availableRoot(directory),
      })),
    };
  }

  legacyRoot() {
    if (this.data.roots.length) return;
    try {
      const vault = z
        .object({ version: z.literal(1), directory: z.string() })
        .parse(JSON.parse(readFileSync(path.join(this.installDirectory, "vault.json"), "utf8")));
      return realpathSync(vault.directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
  }

  checkLocation(directory: string) {
    if (
      inside(this.installDirectory, directory) ||
      inside(directory, this.installDirectory) ||
      directory === path.parse(directory).root ||
      this.data.roots.some(
        (root) =>
          root.directory !== directory &&
          (inside(root.directory, directory) || inside(directory, root.directory)),
      )
    ) {
      throw new Error("Choose a standalone folder outside Coach's settings and other roots.");
    }
  }

  add(directory: string, migrateLegacy = false) {
    const canonical = realpathSync(directory);
    this.checkLocation(canonical);
    const entry = this.data.roots.find((root) => root.directory === canonical) ?? {
      id: randomUUID(),
      directory: canonical,
    };
    prepareRoot(
      canonical,
      migrateLegacy && !this.data.roots.length ? this.installDirectory : undefined,
    );
    this.save({
      ...this.data,
      roots: this.find(entry.id) ? this.data.roots : [...this.data.roots, entry],
      activeId: entry.id,
    });
    return entry;
  }

  activate(id: string) {
    const entry = this.find(id);
    if (!entry) throw new Error("This root is no longer registered.");
    prepareRoot(entry.directory);
    this.save({ ...this.data, activeId: id });
  }

  queueExport(rootId: string, destination: string) {
    this.save({ ...this.data, exportJob: { rootId, destination } });
  }

  clearExport() {
    this.save({ ...this.data, exportJob: undefined });
  }

  private save(next: Registry) {
    mkdirSync(this.installDirectory, { recursive: true, mode: 0o700 });
    const temporary = `${this.filename}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, JSON.stringify(next, null, 2), { mode: 0o600, flag: "wx" });
      renameSync(temporary, this.filename);
      this.data = next;
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}
