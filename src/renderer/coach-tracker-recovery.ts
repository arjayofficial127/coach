import {
  type CoachTracker,
  emptyTracker,
  mergeTrackers,
  parseTracker,
} from "../shared/coach-tracker";

/**
 * A tracker edit that has not reached the file yet. It is written to shell storage synchronously
 * on every change and cleared once the file holds it, so a close, crash, or conflict can always
 * be recovered on the next load.
 */
export interface PendingTracker {
  desktopId: string;
  relativePath: string;
  /** File revision the edit was made on top of. */
  baseUpdatedAt: string;
  /** File content the edit was made on top of (the merge base). */
  base: string;
  content: string;
  savedAt: string;
}

const PENDING_PREFIX = "coach.tracker-pending.v1.";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function parsePendingTracker(value: string | null): PendingTracker | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<PendingTracker>;
    if (
      typeof parsed.desktopId !== "string" ||
      typeof parsed.relativePath !== "string" ||
      typeof parsed.baseUpdatedAt !== "string" ||
      typeof parsed.base !== "string" ||
      typeof parsed.content !== "string"
    )
      return null;
    return {
      desktopId: parsed.desktopId,
      relativePath: parsed.relativePath,
      baseUpdatedAt: parsed.baseUpdatedAt,
      base: parsed.base,
      content: parsed.content,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "",
    };
  } catch {
    return null;
  }
}

export function readPendingTracker(desktopId: string): PendingTracker | null {
  const pending = parsePendingTracker(storage()?.getItem(PENDING_PREFIX + desktopId) ?? null);
  return pending?.desktopId === desktopId ? pending : null;
}

export function writePendingTracker(pending: PendingTracker): void {
  try {
    storage()?.setItem(PENDING_PREFIX + pending.desktopId, JSON.stringify(pending));
  } catch {
    // Storage full or unavailable: the debounced file save still runs.
  }
}

export function clearPendingTracker(desktopId: string): void {
  try {
    storage()?.removeItem(PENDING_PREFIX + desktopId);
  } catch {
    // Nothing to clear.
  }
}

export function isOutsideChangeError(error: unknown): boolean {
  return error instanceof Error && /changed outside Coach/i.test(error.message);
}

export interface TrackerRecovery {
  tracker: CoachTracker;
  conflicts: string[];
  notice: string;
}

/**
 * Decide what to keep when this window's edit (`mine`, made on top of `base`) meets the file.
 * When the file did not change since `base`, the edit is simply applied. Otherwise both sides
 * are merged task by task; nothing either side wrote is discarded.
 */
export function recoverTracker(input: {
  base: string;
  mine: string;
  file: string;
  fileChangedSinceBase: boolean;
}): TrackerRecovery {
  const mine = parseTracker(input.mine);
  if (!input.fileChangedSinceBase || input.file === input.base) {
    return {
      tracker: mine,
      conflicts: [],
      notice: "Recovered task edits that had not been saved yet.",
    };
  }
  const base = input.base ? parseTracker(input.base) : emptyTracker();
  const result = mergeTrackers(base, mine, parseTracker(input.file));
  return {
    tracker: result.tracker,
    conflicts: result.conflicts,
    notice:
      result.conflicts.length > 0
        ? `Your task list changed outside Coach while you were editing. Both were kept. ${result.conflicts.length === 1 ? `“${result.conflicts[0]}” was` : `${result.conflicts.length} tasks were`} changed in both places: this window's version is in the list and the outside version was saved beside it as “tracker outside copy”.`
        : "Your task list changed outside Coach while you were editing. Both sets of changes were merged.",
  };
}
