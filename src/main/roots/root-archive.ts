import { randomUUID } from "node:crypto";
import { on } from "node:events";
import { constants, createWriteStream } from "node:fs";
import {
  copyFile,
  link,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  realpath,
  rm,
} from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { crc32 } from "node:zlib";
import yauzl, { type Entry, type ZipFile } from "yauzl";
import { ZipFile as ZipWriter } from "yazl";
import { availableRoot, inside, transientProfileEntry } from "./root-store";

const maxEntries = 100_000;
const maxBytes = 64 * 1024 ** 3;

function archivePath(name: string): string[] {
  const parts = name.replace(/\/$/, "").split("/");
  if (
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        /[<>:"|?*\\]/.test(part) ||
        [...part].some((character) => character.charCodeAt(0) < 32) ||
        /[. ]$/.test(part) ||
        /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part),
    )
  )
    throw new Error("The ZIP contains a path that is unsafe or unsupported across devices.");
  return parts;
}

function isTransient(parts: string[]): boolean {
  return (
    parts[0] === ".coach" &&
    parts[1] === "runtime" &&
    parts[2] === "chromium" &&
    parts.slice(3).some(transientProfileEntry)
  );
}

export async function exportRoot(root: string, destination: string): Promise<void> {
  if (!availableRoot(root)) throw new Error("The root folder is unavailable.");
  const parent = await realpath(path.dirname(destination));
  if (inside(root, parent)) throw new Error("Save the ZIP outside the root being exported.");
  const target = path.join(parent, path.basename(destination));
  const temporary = path.join(parent, `.coach-export-${randomUUID()}.tmp`);
  const writer = new ZipWriter();
  const destinationStream = createWriteStream(temporary, { flags: "wx", mode: 0o600 });
  const output = pipeline(writer.outputStream, destinationStream);
  // A failed destination can occur while the directory walk is still in progress.
  void output.catch(() => undefined);
  let bytes = 0;
  const names = new Set<string>();
  async function addEntries(parts: string[]): Promise<void> {
    const directory = path.join(root, ...parts);
    if ((await realpath(directory)) !== directory)
      throw new Error("A root directory changed during export.");
    for (const name of await readdir(directory)) {
      const next = [...parts, name];
      if (isTransient(next)) continue;
      const entry = next.join("/");
      archivePath(entry);
      const key = entry.normalize("NFC").toLowerCase();
      if (names.has(key)) throw new Error("The root has names that conflict on other devices.");
      names.add(key);
      const filename = path.join(root, ...next);
      const stat = await lstat(filename);
      if (stat.isFile()) bytes += stat.size;
      if (names.size > maxEntries || bytes > maxBytes) {
        throw new Error("The root exceeds the supported ZIP size.");
      }
      if (stat.isDirectory()) {
        writer.addEmptyDirectory(entry, { mtime: stat.mtime });
        await addEntries(next);
      } else if (stat.isFile()) {
        writer.addReadStreamLazy(entry, { size: stat.size, mtime: stat.mtime }, (callback) => {
          void realpath(filename)
            .then((canonical) => {
              if (canonical !== filename) throw new Error("A root file changed during export.");
              return open(
                filename,
                constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
              );
            })
            .then(async (file) => {
              try {
                if (!(await file.stat()).isFile())
                  throw new Error("A root file changed during export.");
                callback(null, file.createReadStream());
              } catch (error) {
                await file.close();
                throw error;
              }
            })
            .catch((error: Error) => callback(error, Readable.from([])));
        });
      } else {
        throw new Error(
          "The root contains a linked or special file. Move it outside the root before exporting.",
        );
      }
    }
  }
  writer.on("error", (error: Error) => destinationStream.destroy(error));
  try {
    await addEntries([]);
    writer.end();
    await output;
    try {
      await link(temporary, target);
    } catch (error) {
      // Removable drives may lack hard links. Still reserve the ZIP name without overwriting.
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "ENOTSUP" && code !== "EOPNOTSUPP") throw error;
      await copyFile(temporary, target, constants.COPYFILE_EXCL);
    }
  } catch (error) {
    destinationStream.destroy();
    await output.catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error("A ZIP already exists at that destination. Choose a new filename.");
    }
    throw error;
  } finally {
    await rm(temporary, { force: true });
  }
}

function openZip(filename: string): Promise<ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(
      filename,
      { lazyEntries: true, autoClose: false, strictFileNames: true },
      (error, zip) => {
        if (error) reject(error);
        else resolve(zip);
      },
    );
  });
}

async function extractEntry(zip: ZipFile, entry: Entry, filename: string): Promise<void> {
  const source = await new Promise<NodeJS.ReadableStream>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => (error ? reject(error) : resolve(stream)));
  });
  let bytes = 0;
  let checksum = 0;
  const check = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      if (bytes > entry.uncompressedSize)
        return done(new Error("A ZIP file exceeds its declared size."));
      checksum = crc32(chunk, checksum);
      done(null, chunk);
    },
    flush(done) {
      done(
        bytes === entry.uncompressedSize && checksum === entry.crc32
          ? undefined
          : new Error("A file in the ZIP is damaged."),
      );
    },
  });
  await pipeline(source, check, createWriteStream(filename, { flags: "wx", mode: 0o600 }));
}

export async function importRoot(
  archive: string,
  parent: string,
): Promise<{
  root: string;
  directory: string;
}> {
  const canonicalParent = await realpath(parent);
  const basename = path
    .basename(archive, path.extname(archive))
    .replace(/[^a-zA-Z0-9 _.-]/g, "_")
    .slice(0, 70);
  const directory = await mkdtemp(path.join(canonicalParent, `${basename || "Coach Root"} - `));
  try {
    const zip = await openZip(archive);
    try {
      if (zip.entryCount > maxEntries) throw new Error("The ZIP contains too many entries.");
      const entries = on(zip, "entry", { close: ["end"] });
      const names = new Set<string>();
      let totalBytes = 0;
      zip.readEntry();
      for await (const [entry] of entries as AsyncIterable<[Entry]>) {
        const parts = archivePath(entry.fileName);
        const key = parts.join("/").normalize("NFC").toLowerCase();
        const type = (entry.externalFileAttributes >>> 16) & 0o170000;
        const folder = entry.fileName.endsWith("/");
        if (names.has(key) || (type && type !== (folder ? 0o040000 : 0o100000))) {
          throw new Error("The ZIP contains duplicate paths, links or special files.");
        }
        names.add(key);
        totalBytes += entry.uncompressedSize;
        if (totalBytes > maxBytes) throw new Error("The ZIP exceeds the supported size.");
        const filename = path.join(directory, ...parts);
        if (folder) {
          await mkdir(filename, { recursive: true, mode: 0o700 });
        } else {
          await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
          await extractEntry(zip, entry, filename);
        }
        zip.readEntry();
      }
    } finally {
      zip.close();
    }
    const contents = await readdir(directory, { withFileTypes: true });
    const onlyEntry = contents.length === 1 ? contents[0] : undefined;
    if (onlyEntry?.isDirectory() && !onlyEntry.name.startsWith(".")) {
      const nested = path.join(directory, onlyEntry.name);
      const children = await readdir(nested, { withFileTypes: true });
      if (
        children.some(
          (child) =>
            child.isDirectory() && [".coach", ".obsidian", "Desktops"].includes(child.name),
        )
      ) {
        return { root: nested, directory };
      }
    }
    return { root: directory, directory };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
