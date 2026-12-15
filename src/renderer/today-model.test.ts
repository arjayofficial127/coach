import { describe, expect, it } from "vitest";
import {
  dayFolderPath,
  dayKey,
  dayNotePath,
  formatDayHeading,
  formatFileSize,
  isDayKey,
  newNoteName,
  shiftDay,
  weekDays,
} from "./today-model";

describe("today model", () => {
  it("uses the local calendar date, not UTC", () => {
    expect(dayKey(new Date(2026, 11, 11, 23, 59))).toBe("2026-12-11");
    expect(dayKey(new Date(2026, 0, 1, 0, 1))).toBe("2026-01-01");
  });

  it("validates real dates only", () => {
    expect(isDayKey("2026-12-11")).toBe(true);
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("2026-12-1")).toBe(false);
    expect(isDayKey("../etc")).toBe(false);
  });

  it("moves across month and year boundaries", () => {
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("builds a Monday-first week", () => {
    const week = weekDays("2026-12-11");
    expect(week).toHaveLength(7);
    expect(week[0]).toBe("2026-12-07");
    expect(week[6]).toBe("2026-12-13");
    expect(weekDays("2026-12-13")[0]).toBe("2026-12-07");
  });

  it("keeps every day inside the Planner area", () => {
    expect(dayFolderPath("Planner", "2026-12-11")).toBe("Planner/Days/2026-12-11");
    expect(dayNotePath("Planner", "2026-12-11")).toBe("Planner/Days/2026-12-11/2026-12-11.md");
  });

  it("labels nearby days relative to today", () => {
    expect(formatDayHeading("2026-12-11", "2026-12-11").title).toBe("Today");
    expect(formatDayHeading("2026-12-10", "2026-12-11").title).toBe("Yesterday");
    expect(formatDayHeading("2026-12-12", "2026-12-11").title).toBe("Tomorrow");
  });

  it("formats sizes and note names", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2 KB");
    expect(newNoteName(new Date(2026, 11, 11, 9, 5))).toBe("Note 09.05.md");
  });
});
