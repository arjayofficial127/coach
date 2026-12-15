import { readlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** Chromium can mistake another executable name for a stale Linux singleton lock. */
export function conflictingCoachBuild(userData: string): boolean {
  if (process.platform !== "linux") return false;
  try {
    const lock = readlinkSync(path.join(userData, "SingletonLock"));
    const prefix = `${os.hostname()}-`;
    if (!lock.startsWith(prefix)) return false;
    const pid = Number(lock.slice(prefix.length));
    if (!Number.isSafeInteger(pid) || pid < 1 || pid === process.pid) return false;
    process.kill(pid, 0);
    const executable = readlinkSync(`/proc/${pid}/exe`);
    return path.basename(executable) !== path.basename(process.execPath);
  } catch (error) {
    // A closed process has no /proc entry. Unreadable live state must not be treated as stale.
    return (
      (error as NodeJS.ErrnoException).code !== "ENOENT" &&
      (error as NodeJS.ErrnoException).code !== "ESRCH"
    );
  }
}
