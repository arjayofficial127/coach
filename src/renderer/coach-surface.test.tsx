import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type CoachTask,
  type CoachTracker,
  emptyTracker,
  starterRoutines,
} from "../shared/coach-tracker";
import { CoachHeader, CoachSurface } from "./coach-surface";
import { CoachTodayRail, CoachTodayStrip, taskSummary } from "./coach-today-panel";
import type { CoachStore } from "./coach-tracker-store";

const at = "2026-12-11T10:55:00.000Z";

function plan(): CoachTask {
  const routine = starterRoutines(at)[0];
  if (!routine) throw new Error("missing starter routine");
  return {
    id: "routine-plan-day-2026-12-11",
    title: "Plan the day",
    kind: "guided",
    date: "2026-12-11",
    time: "08:00",
    tags: ["routine"],
    steps: routine.steps.map((item) => ({ ...item })),
    notes: "",
    why: routine.why,
    routineId: routine.id,
    occurrence: "2026-12-11",
    createdAt: at,
  };
}

function store(tracker: CoachTracker): CoachStore {
  return {
    tracker,
    ready: true,
    error: "",
    notice: "",
    dismissNotice: () => undefined,
    plannerFolder: "Planner",
    today: "2026-12-12",
    update: () => undefined,
    writeReport: async () => "",
    resolveFile: async () => null,
    flush: async () => undefined,
    reload: () => undefined,
  };
}

const later: CoachTask = {
  id: "later",
  title: "Review follow-ups",
  kind: "todo",
  date: "2026-12-12",
  tags: [],
  steps: [],
  notes: "",
  createdAt: at,
};

const tracker: CoachTracker = {
  ...emptyTracker(),
  tasks: [plan(), later],
  focus: { now: "routine-plan-day-2026-12-11", next: [] },
  resume: { taskId: "routine-plan-day-2026-12-11", mode: "focus" },
};

function surface(value: CoachTracker) {
  return renderToStaticMarkup(
    <CoachSurface
      store={store(value)}
      desktopId="d1"
      desktopName="J"
      connected
      request={null}
      onRequestHandled={() => undefined}
      onConnect={() => undefined}
      onOpenFile={() => undefined}
      onOpenUrl={() => undefined}
    />,
  );
}

beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T01:00:00.000Z"));
});
afterAll(() => {
  vi.useRealTimers();
});

describe("Coach Focus", () => {
  it("opens on one next action with the scheduled date in the header", () => {
    const html = surface(tracker);
    expect(html).toContain("In focus");
    expect(html).toContain("Due Fri, 11 Dec");
    expect(html).not.toContain("Continued from");
    expect(html.match(/coach-next-card/g)).toHaveLength(1);
    expect(html).toContain("Next step · 1 of 3");
    expect(html).toContain("Look at today&#x27;s calendar");
    expect(html).toContain("Open calendar");
    expect(html).toContain("Leave for later");
    expect(html).toContain("Checklist");
    expect(html).toContain('<aside class="coach-task-activity" aria-label="Activity"><h2>Activity</h2>');
    expect(html).toContain("More task actions");
    expect(html).toContain('aria-label="Rename Plan the day"');
    expect(html).toContain("<h2>Notes</h2>");
    expect(html).not.toContain("Finish and save report");
    expect(html).not.toContain("Catch a thought");
    expect(html).toContain("Attach files");
    expect(html).toContain("Archive task");
  });

  it("offers a Now and Next picker on the planning step", () => {
    const first = plan();
    const stepped: CoachTracker = {
      ...tracker,
      tasks: [
        {
          ...first,
          steps: first.steps.map((item, index) => (index === 0 ? { ...item, doneAt: at } : item)),
        },
        later,
      ],
    };
    const html = surface(stepped);
    expect(html).toContain("Next step · 2 of 3");
    expect(html).toContain("Review follow-ups");
    expect(html).toContain("Save plan");
    expect(html).toContain("Add a task for today");
  });

  it("offers an explicit focus action without changing the selected task", () => {
    const html = surface({ ...tracker, resume: { taskId: "later", mode: "focus" } });
    expect(html).toContain("Review follow-ups");
    expect(html).toContain("Set as focus");
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain("Add to Next");
    expect(html).not.toContain("Completion note");
    expect(html).toContain("Mark done");
  });

  it("offers an explicit continue after a task is done", () => {
    const done: CoachTracker = {
      ...tracker,
      tasks: [{ ...later, doneAt: "2026-12-11T16:02:00.000Z", outcome: "Sent" }, plan()],
      resume: { taskId: "later", mode: "focus" },
    };
    const html = surface(done);
    expect(html).toContain("Continue to Plan the day");
    expect(html).toContain("<strong>Completed</strong>");
    expect(html).toContain(">Completion note</label>");
    expect(html).toContain(">Sent</span>");
    expect(html).toContain("<p>Sent</p>");
  });

  it("shows Files beside Focus and Timeline in Coach’s title bar", () => {
    const html = renderToStaticMarkup(
      <CoachHeader
        mode="focus"
        desktopName="J"
        onMode={() => undefined}
        onShowFiles={() => undefined}
        onShowBrowser={() => undefined}
      />,
    );
    for (const label of ["Focus", "Timeline", "Files", "Browser", "J workspace"])
      expect(html).toContain(label);
    expect(html.indexOf("Timeline")).toBeLessThan(html.indexOf(">Files<"));
    expect(html.indexOf(">Files<")).toBeLessThan(html.indexOf("Browser"));
    expect(html).not.toContain("Inbox");
  });
});

describe("Today rail", () => {
  const props = {
    desktopId: "research",
    store: store(tracker),
    connected: true,
    activeTaskId: null,
    onOpenTask: () => undefined,
    onOpenEvent: () => undefined,
  };

  it("lists tasks and calendar events together with independent focus and completion controls", () => {
    const html = renderToStaticMarkup(<CoachTodayRail {...props} activeTaskId="later"
      store={store({ ...tracker, calendar: { events: [{ id: "meeting", date: "2026-12-12", title: "Team check-in" }] } })} />);
    expect(html).toContain("Today checklist");
    expect(html).toContain("Complete Team check-in");
    expect(html).toContain("Priority for Team check-in");
    expect(html).toContain("Current focus");
    expect(html).toContain('aria-current="true"');
    expect(html).toContain("Saturday, 12 Dec");
    expect(html).toContain("Plan the day");
    expect(html).toContain('class="coach-earlier" open=""');
    expect(html).toContain('aria-label="Hide all Today groups"');
    expect(html).toContain('aria-label="Earlier items"');
    expect(html).toContain("step 1 of 3");
    expect(html.indexOf("Team check-in")).toBeLessThan(html.indexOf('aria-label="Earlier items"'));
    expect(html.indexOf('aria-label="Earlier items"')).toBeLessThan(html.indexOf("Complete Plan the day"));
    expect(html).not.toContain("Pinned");
  });

  it("folds into a one-line strip on narrow windows", () => {
    const html = renderToStaticMarkup(<CoachTodayStrip {...props} />);
    expect(html).toContain("Today");
    expect(html).toContain("Saturday, 12 Dec");
    expect(html).toContain('aria-expanded="false"');
  });

  it("summarises a task in one line", () => {
    expect(taskSummary(plan(), "2026-12-12")).toBe("From Friday · step 1 of 3");
  });
});
