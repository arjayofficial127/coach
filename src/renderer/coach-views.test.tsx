import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  type CoachTask,
  type CoachTracker,
  emptyTracker,
  spawnRoutines,
} from "../shared/coach-tracker";
import { CoachHeader } from "./coach-surface";
import { TodayPositionControl } from "./coach-today-panel";
import { HabitTracker, RoutinesTodayList, SpreadFeedView, ViewTabs } from "./coach-views";

const at = "2026-12-01T00:00:00.000Z";
const today = "2026-12-12";

function tracker(fields: Partial<CoachTracker> = {}): CoachTracker {
  return { ...emptyTracker(), ...fields };
}

function task(id: string, fields: Partial<CoachTask> = {}): CoachTask {
  return {
    id,
    title: id,
    kind: "todo",
    date: today,
    tags: [],
    steps: [],
    notes: "",
    createdAt: at,
    ...fields,
  };
}

describe("Coach header", () => {
  it("keeps the everyday task views together and workspace controls before Browser", () => {
    const html = renderToStaticMarkup(
      <CoachHeader
        mode="focus"
        desktopName="J"
        onMode={() => undefined}
        onShowFiles={() => undefined}
        onShowBrowser={() => undefined}
        trailing={<span data-testid="trailing">T</span>}
      />,
    );
    const labels = [
      ...html.matchAll(/<button[^>]*>(?:<svg[\s\S]*?<\/svg>)?([A-Za-z ]+)<\/button>/g),
    ].map((match) => match[1]);
    expect(labels).toEqual(["Focus", "Timeline", "Files", "Browser"]);
    expect(html).toContain('aria-current="page"');
    expect(html.indexOf('data-testid="trailing"')).toBeLessThan(html.indexOf("Browser"));
  });
});

describe("Today position control", () => {
  it("is one icon button whose label names the current position", () => {
    const left = renderToStaticMarkup(
      <TodayPositionControl narrow={false} position="left" onChoose={() => undefined} />,
    );
    expect(left).toContain('aria-label="Today position, Left"');
    expect(left).toContain('data-icon="panel-left"');
    expect(left).toContain('aria-haspopup="menu"');
    expect(left).toContain('aria-expanded="false"');
    // Icon only: no visible text inside the trigger.
    expect(left.replace(/<[^>]+>/g, "")).toBe("");
    const hidden = renderToStaticMarkup(
      <TodayPositionControl narrow position="hidden" onChoose={() => undefined} />,
    );
    expect(hidden).toContain('aria-label="Today position, Hidden"');
    expect(hidden).toContain('data-icon="square-dashed"');
  });
});

describe("Routines", () => {
  const value = spawnRoutines(
    tracker({
      routines: [
        {
          id: "cal",
          title: "Check the calendar",
          kind: "todo",
          repeat: "daily",
          time: "08:00",
          tags: [],
          steps: [],
          active: true,
          createdAt: at,
        },
        {
          id: "teams",
          title: "Open Teams",
          kind: "reminder",
          repeat: "weekdays",
          tags: [],
          steps: [],
          active: true,
          createdAt: at,
        },
      ],
    }),
    today,
    at,
  );

  it("shows today's occurrences with Mark done and when off-day routines come back", () => {
    const html = renderToStaticMarkup(
      <RoutinesTodayList
        tracker={value}
        today={today}
        onToggle={() => undefined}
        onOpen={() => undefined}
      />,
    );
    expect(html).toContain("Check the calendar");
    expect(html).toContain("Mark done");
    expect(html).toContain("0 of 1 done today");
    expect(html).toContain("Open Teams repeats weekdays. Next up Mon, 14 Dec.");
  });

  it("draws the week with today highlighted and labelled cells", () => {
    const html = renderToStaticMarkup(<HabitTracker tracker={value} today={today} />);
    expect(html).toContain("7–13 December");
    expect(html).toContain('aria-current="date"');
    expect(html).toContain("Open Teams, Sat, 12 Dec: Not scheduled");
    expect(html).toContain("Check the calendar, Sat, 12 Dec: Open");
  });
});

describe("Spread", () => {
  it("opens on the Timeline with search, filters and newest-first cards", () => {
    const html = renderToStaticMarkup(
      <SpreadFeedView
        tracker={tracker({
          tasks: [
            task("a", { title: "Old", date: "2026-12-01", doneAt: "2026-12-01T03:00:00.000Z" }),
            task("b", { title: "Upcoming", date: "2026-12-20", project: "Studio" }),
          ],
        })}
        today={today}
        onOpen={() => undefined}
        onPreferences={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Search tasks"');
    expect(html).toContain("Filters");
    expect(html.indexOf("Upcoming</strong>")).toBeLessThan(html.indexOf("Old</strong>"));
    expect(html).toMatch(/aria-pressed="true"[^>]*>Timeline/);
    expect(html).toContain("2 tasks");
  });

  it("view tabs mark the chosen one", () => {
    const html = renderToStaticMarkup(
      <ViewTabs
        label="Journal view"
        value="timeline"
        options={[
          ["today", "Today"],
          ["timeline", "Timeline"],
        ]}
        onChange={() => undefined}
      />,
    );
    expect(html).toMatch(/aria-pressed="false"[^>]*>Today/);
    expect(html).toMatch(/aria-pressed="true"[^>]*>Timeline/);
  });
});
