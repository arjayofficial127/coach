/**
 * Today keeps one ordinary folder per day inside the desktop's Planner area:
 * `Planner/Days/2026-12-11/`. The day's own note is `2026-12-11.md` in that folder; everything
 * else placed there (more notes, images, PDFs, any file) belongs to that day and can be moved to
 * another day by moving the file. Nothing is stored anywhere except those folders.
 */

export const DAYS_FOLDER = "Days";

const dayKeyPattern = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Local calendar date as YYYY-MM-DD (never UTC, so late-night notes stay on the right day). */
export function dayKey(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isDayKey(value: string): boolean {
  const match = dayKeyPattern.exec(value);
  if (!match) return false;
  const date = parseDayKey(value);
  return date !== null && dayKey(date) === value;
}

export function parseDayKey(value: string): Date | null {
  const match = dayKeyPattern.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function shiftDay(key: string, days: number): string {
  const date = parseDayKey(key);
  if (!date) return key;
  date.setDate(date.getDate() + days);
  return dayKey(date);
}

/** Monday-first week containing the day. */
export function weekDays(key: string): string[] {
  const date = parseDayKey(key);
  if (!date) return [key];
  const offset = (date.getDay() + 6) % 7;
  const monday = shiftDay(key, -offset);
  return Array.from({ length: 7 }, (_, index) => shiftDay(monday, index));
}

export function daysFolderPath(plannerFolder: string): string {
  return plannerFolder ? `${plannerFolder}/${DAYS_FOLDER}` : DAYS_FOLDER;
}

export function dayFolderPath(plannerFolder: string, key: string): string {
  return `${daysFolderPath(plannerFolder)}/${key}`;
}

export function dayNoteName(key: string): string {
  return `${key}.md`;
}

export function dayNotePath(plannerFolder: string, key: string): string {
  return `${dayFolderPath(plannerFolder, key)}/${dayNoteName(key)}`;
}

export function formatDayHeading(key: string, today: string): { title: string; detail: string } {
  const date = parseDayKey(key);
  if (!date) return { title: key, detail: "" };
  const weekday = date.toLocaleDateString(undefined, { weekday: "long" });
  const full = date.toLocaleDateString(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const relative =
    key === today
      ? "Today"
      : key === shiftDay(today, -1)
        ? "Yesterday"
        : key === shiftDay(today, 1)
          ? "Tomorrow"
          : weekday;
  return { title: relative, detail: relative === weekday ? full : `${weekday}, ${full}` };
}

export function formatWeekdayShort(key: string): { weekday: string; day: string } {
  const date = parseDayKey(key);
  if (!date) return { weekday: "", day: key };
  return {
    weekday: date.toLocaleDateString(undefined, { weekday: "short" }),
    day: String(date.getDate()),
  };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`;
  return `${Math.round(bytes / (1024 * 102.4)) / 10} MB`;
}

/**
 * A file name for a new note in a day folder, based on the time it was started. It carries its
 * `.md` extension: without one, the "." in "09.05" would be read as the file's extension.
 */
export function newNoteName(now: Date): string {
  const hours = String(now.getHours()).padStart(2, "0");
  const minutes = String(now.getMinutes()).padStart(2, "0");
  return `Note ${hours}.${minutes}.md`;
}
