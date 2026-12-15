import { describe, expect, it } from "vitest";
import {
  type CoachRoutine,
  type CoachTask,
  type CoachTracker,
  emptyTracker,
  parseTracker,
  serializeTracker,
  spawnRoutines,
} from "../shared/coach-tracker";
import {
  activeTodayPosition,
  capturedAt,
  chooseTodayPosition,
  DEFAULT_TODAY_PLACEMENT,
  EMPTY_JOURNAL_FILTERS,
  habitWeek,
  INBOX_PAGE_SIZE,
  type JournalEntry,
  journalDaysNeeded,
  journalFeed,
  journalProject,
  journalTypeOf,
  markdownSummary,
  menuIndexAfterKey,
  nextJournalBatch,
  noteMarkdown,
  orderInboxEntries,
  parseTodayPlacement,
  plainSnippet,
  routineOccurrences,
  routinesOffToday,
  serializeTodayPlacement,
  sortInbox,
  spreadFeed,
  thoughtText,
  inboxCapture,
  thoughtTitle,
  toggleOccurrenceDone,
  weekRangeLabel,
} from "./coach-views-model";

const at = "2026-12-01T00:00:00.000Z";
// Saturday 12 December 2026.
const today = "2026-12-12";

function routine(id: string, fields: Partial<CoachRoutine> = {}): CoachRoutine {
  return {
    id,
    title: id,
    kind: "todo",
    repeat: "daily",
    tags: [],
    steps: [],
    active: true,
    createdAt: at,
    ...fields,
  };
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

function trackerWith(fields: Partial<CoachTracker>): CoachTracker {
  return { ...emptyTracker(), ...fields };
}

describe("Today position", () => {
  it("defaults to Left on desktop and Top on narrow windows", () => {
    expect(parseTodayPlacement(null)).toEqual({ desktop: "left", narrow: "top" });
    expect(parseTodayPlacement("{broken")).toEqual(DEFAULT_TODAY_PLACEMENT);
    expect(parseTodayPlacement('{"desktop":"top","narrow":"left"}')).toEqual(
      DEFAULT_TODAY_PLACEMENT,
    );
  });

  it("saves desktop and narrow choices independently", () => {
    let value = chooseTodayPosition(DEFAULT_TODAY_PLACEMENT, false, "hidden");
    value = chooseTodayPosition(value, true, "bottom");
    expect(value).toEqual({ desktop: "hidden", narrow: "bottom" });
    // A narrow-only choice cannot land in the desktop slot, or the reverse.
    expect(chooseTodayPosition(value, false, "top")).toEqual(value);
    expect(chooseTodayPosition(value, true, "right")).toEqual(value);
    const restored = parseTodayPlacement(serializeTodayPlacement(value));
    expect(activeTodayPosition(restored, false)).toBe("hidden");
    expect(activeTodayPosition(restored, true)).toBe("bottom");
  });

  it("moves through menu items with arrows, Home and End, wrapping", () => {
    expect(menuIndexAfterKey("ArrowDown", 2, 3)).toBe(0);
    expect(menuIndexAfterKey("ArrowUp", 0, 3)).toBe(2);
    expect(menuIndexAfterKey("ArrowDown", -1, 3)).toBe(0);
    expect(menuIndexAfterKey("End", 0, 3)).toBe(2);
    expect(menuIndexAfterKey("Home", 2, 3)).toBe(0);
    expect(menuIndexAfterKey("Tab", 0, 3)).toBeNull();
  });
});

describe("tracker preferences", () => {
  it("keeps the sub-views across a save, and reads older files", () => {
    const value = trackerWith({
      resume: {
        taskId: null,
        mode: "focus",
        routines: "habits",
        journal: "timeline",
        spread: {
          groupBy: "project",
          sort: "newest",
          view: "today",
          filters: { status: "done", project: "Studio", tag: "admin" },
        },
      },
    });
    const parsed = parseTracker(serializeTracker(value));
    expect(parsed.resume).toEqual(value.resume);
    const legacyInbox = parseTracker(JSON.stringify({
      ...value,
      resume: { ...value.resume, mode: "inbox" },
    }));
    expect(legacyInbox.resume).toEqual(value.resume);
    const old = parseTracker(
      JSON.stringify({
        version: 1,
        kind: "tracker",
        resume: { mode: "spread", spread: { groupBy: "tag", sort: "oldest" } },
      }),
    );
    expect(old.resume.mode).toBe("spread");
    expect(old.resume.spread).toMatchObject({ groupBy: "tag", sort: "oldest" });
    expect(old.resume.spread?.view).toBeUndefined();
    expect(old.resume.routines).toBeUndefined();
  });
});

describe("Routines", () => {
  const weekdays = routine("teams", { title: "Open Teams", repeat: "weekdays", time: "09:30" });
  const daily = routine("calendar", { title: "Check the calendar", time: "08:00" });

  it("lists today's occurrences and says when off-today routines run next", () => {
    const tracker = spawnRoutines(trackerWith({ routines: [weekdays, daily] }), today, at);
    expect(routineOccurrences(tracker, today).map((item) => item.routineId)).toEqual(["calendar"]);
    const off = routinesOffToday(tracker, today);
    expect(off).toEqual([{ routine: weekdays, next: "2026-12-14" }]);
  });

  it("marks the same occurrence done in Today and in the habit tracker, and can undo", () => {
    const base = spawnRoutines(trackerWith({ routines: [daily] }), today, at);
    const id = routineOccurrences(base, today)[0]?.id ?? "";
    const done = toggleOccurrenceDone(base, id, "2026-12-12T01:00:00.000Z", today);
    expect(done.tasks.find((item) => item.id === id)?.doneAt).toBeTruthy();
    expect(done.resume).toEqual(base.resume);
    const cell = habitWeek(done, today, today).rows[0]?.cells.find((item) => item.day === today);
    expect(cell).toEqual({ day: today, taskId: id, state: "done" });
    const undone = toggleOccurrenceDone(done, id, "2026-12-12T01:05:00.000Z", today);
    expect(habitWeek(undone, today, today).rows[0]?.cells[5]?.state).toBe("open");
  });

  it("tells an unscheduled day apart from a missed one", () => {
    const tracker = trackerWith({
      routines: [weekdays],
      tasks: [
        task("teams-2026-12-07", {
          routineId: "teams",
          occurrence: "2026-12-07",
          date: "2026-12-07",
          doneAt: "2026-12-07T02:00:00.000Z",
        }),
        task("teams-2026-12-08", {
          routineId: "teams",
          occurrence: "2026-12-08",
          date: "2026-12-08",
        }),
      ],
    });
    const week = habitWeek(tracker, today, today);
    expect(week.days[0]).toBe("2026-12-07");
    expect(week.rows[0]?.cells.map((cell) => cell.state)).toEqual([
      "done",
      "missed",
      "missed",
      "missed",
      "missed",
      "unscheduled",
      "unscheduled",
    ]);
    // Next week: weekdays are upcoming, the weekend is not scheduled.
    const next = habitWeek(tracker, "2026-12-14", today);
    expect(next.rows[0]?.cells.map((cell) => cell.state)).toEqual([
      "upcoming",
      "upcoming",
      "upcoming",
      "upcoming",
      "upcoming",
      "unscheduled",
      "unscheduled",
    ]);
    expect(weekRangeLabel(week.days)).toBe("7–13 December");
  });

  it("keeps rows for removed routines that ran this week, and treats a moved occurrence by its day", () => {
    const tracker = trackerWith({
      routines: [],
      tasks: [
        task("old", {
          title: "Old routine",
          routineId: "gone",
          occurrence: "2026-12-09",
          date: "2026-12-15",
        }),
      ],
    });
    const row = habitWeek(tracker, today, today).rows[0];
    expect(row?.note).toBe("Removed");
    expect(row?.cells[2]).toEqual({ day: "2026-12-09", taskId: "old", state: "missed" });
  });
});

describe("Spread", () => {
  const tracker = trackerWith({
    tasks: [
      task("old-done", {
        title: "Export email archive",
        date: "2026-12-10",
        project: "Personal",
        tags: ["admin"],
        doneAt: "2026-12-10T01:00:00.000Z",
        outcome: "Saved a dated archive",
      }),
      task("plan", {
        title: "Plan the day",
        time: "08:00",
        steps: [{ id: "s1", title: "Look at today's calendar" }],
      }),
      task("reply", { title: "Reply to Sam", date: "2026-12-11", project: "Studio" }),
      task("launch", {
        title: "Review launch checklist",
        date: "2026-12-14",
        project: "BaseOfUI",
        tags: ["planning"],
      }),
    ],
    focus: { now: "plan", next: [] },
  });

  it("shows one newest-first feed with upcoming, current, past and done tasks", () => {
    const feed = spreadFeed(tracker, today, "09:00", {
      view: "timeline",
      query: "",
      filters: { status: "", project: "", tag: "" },
    });
    expect(feed.map((entry) => entry.task.id)).toEqual(["launch", "plan", "reply", "old-done"]);
    expect(feed.map((entry) => entry.status)).toEqual(["upcoming", "now", "due", "done"]);
    expect(feed[1]?.preview).toBe("Next step · Look at today's calendar (1 of 1)");
  });

  it("combines search with status, project and tag filters, and Today narrows the day", () => {
    const run = (query: string, filters: Partial<Parameters<typeof spreadFeed>[3]["filters"]>) =>
      spreadFeed(tracker, today, "09:00", {
        view: "timeline",
        query,
        filters: { status: "", project: "", tag: "", ...filters },
      }).map((entry) => entry.task.id);
    expect(run("archive", {})).toEqual(["old-done"]);
    expect(run("", { status: "done" })).toEqual(["old-done"]);
    expect(run("", { status: "focus" })).toEqual(["plan"]);
    expect(run("", { project: "Studio" })).toEqual(["reply"]);
    expect(run("", { tag: "planning", status: "upcoming" })).toEqual(["launch"]);
    expect(run("#admin", { project: "Studio" })).toEqual([]);
    expect(
      spreadFeed(tracker, today, "09:00", {
        view: "today",
        query: "",
        filters: { status: "", project: "", tag: "" },
      }).map((entry) => entry.task.id),
    ).toEqual(["plan"]);
  });
});

describe("Journal", () => {
  it("classifies day-folder files and summarises Markdown without front matter", () => {
    expect(journalTypeOf("Report - Reply to Sam.md", "markdown")).toBe("report");
    expect(journalTypeOf("Plan - Launch.md", "markdown")).toBe("plan");
    expect(journalTypeOf("2026-12-12.md", "markdown")).toBe("note");
    expect(journalTypeOf("photo.png", "image")).toBe("file");
    expect(markdownSummary("---\na: 1\n---\n\n# Title\n\nBody line\n")).toEqual({
      title: "Title",
      body: "Body line",
    });
    expect(markdownSummary("Just a line\nand more")).toEqual({
      title: "Just a line",
      body: "Just a line\nand more",
    });
  });

  it("finds a report's project from its task or its Project line", () => {
    const tracker = trackerWith({
      tasks: [
        task("t", { reportPath: "Planner/Days/2026-12-11/Report - t.md", project: "Studio" }),
      ],
    });
    expect(journalProject(tracker, "Planner/Days/2026-12-11/Report - t.md", "")).toBe("Studio");
    expect(journalProject(tracker, "x.md", "- Day: 2026\n- Project: BaseOfUI\n")).toBe("BaseOfUI");
  });

  it("filters the continuous feed by type, project, date and search", () => {
    const entry = (fields: Partial<JournalEntry>): JournalEntry => ({
      relativePath: fields.name ?? "",
      name: "",
      day: today,
      time: "09:00",
      updatedAt: `${fields.day ?? today}T01:00:00.000Z`,
      type: "note",
      title: "",
      body: "",
      fileType: "markdown",
      ...fields,
    });
    const entries = [
      entry({
        name: "a",
        day: "2026-12-10",
        title: "Offer page",
        type: "note",
        project: "BaseOfUI",
      }),
      entry({ name: "b", day: today, title: "Saturday plan", type: "plan" }),
      entry({
        name: "c",
        day: "2026-12-11",
        title: "Friday follow-ups",
        type: "report",
        body: "Sam",
      }),
    ];
    const run = (query: string, filters: Partial<Parameters<typeof journalFeed>[3]>) =>
      journalFeed(entries, today, query, { type: "", project: "", date: "", ...filters }).map(
        (item) => item.name,
      );
    expect(run("", {})).toEqual(["b", "c", "a"]);
    expect(run("sam", {})).toEqual(["c"]);
    expect(run("", { type: "plan" })).toEqual(["b"]);
    expect(run("", { date: "yesterday" })).toEqual(["c"]);
    expect(run("", { date: "week", project: "BaseOfUI" })).toEqual(["a"]);
  });

  it("previews a report by its outcome, not its metadata", () => {
    const { body } = markdownSummary(
      "# Reply to Sam\n\n- Day: 2026-12-11 16:45\n- Project: Studio\n\n## Outcome\n\nSent the reply.\n\n## Plan\n\n- Why: —\n",
    );
    expect(plainSnippet(body)).toBe("Sent the reply.");
    expect(plainSnippet("## Ideas\n- one\n- [ ] two")).toBe("one two");
  });

  it("writes a note's first line as its heading", () => {
    expect(noteMarkdown("Check calendar\nthen email")).toBe("# Check calendar\n\nthen email\n");
    expect(noteMarkdown("One line")).toBe("# One line\n");
  });
});

describe("Inbox", () => {
  const capture = (title: string, body: string, created: string) =>
    `---\ncoach_type: "inbox-item"\ncreated_at: "${created}"\n---\n\n# ${title}\n\n${body}\n`;

  it("reads a capture's text and time, newest first", () => {
    const content = capture("Ask Sam", "Ask Sam if Monday can move.", "2026-12-12T01:12:00.000Z");
    expect(capturedAt(content)).toBe("2026-12-12T01:12:00.000Z");
    expect(thoughtText(content)).toBe("Ask Sam if Monday can move.");
    const sorted = sortInbox([
      {
        relativePath: "a",
        name: "a",
        text: "",
        at: "2026-12-11T00:00:00Z",
        kind: "thought",
        fileType: "markdown",
      },
      {
        relativePath: "b",
        name: "b",
        text: "",
        at: "2026-12-12T00:00:00Z",
        kind: "file",
        fileType: "pdf",
      },
    ]);
    expect(sorted.map((item) => item.name)).toEqual(["b", "a"]);
  });

  it("titles a pasted link by its address", () => {
    expect(thoughtTitle("https://www.example.com/brief")).toBe("example.com/brief");
    expect(thoughtTitle("Find the brief\nhttps://example.com")).toBe("Find the brief");
  });

  it("keeps full notes and links in the sidebar capture", () => {
    const at = "2026-12-15T00:00:00.000Z";
    expect(inboxCapture("   ", at)).toBeNull();
    expect(inboxCapture("Read the brief", at)).toMatchObject({
      title: "Read the brief",
      entryType: "note",
      date: "",
      notes: "",
    });
    const notes = `Read the brief\n${"x".repeat(250)}\nhttps://example.com/brief`;
    expect(inboxCapture(notes, at)).toMatchObject({
      title: "Read the brief",
      notes,
      link: "https://example.com/brief",
    });
    expect(inboxCapture("https://www.example.com/brief", at)).toMatchObject({
      title: "example.com/brief",
      notes: "https://www.example.com/brief",
      link: "https://www.example.com/brief",
    });
  });
});

describe("Inbox paging", () => {
  it("orders the whole listing once so older pages append without dropping or reshuffling", () => {
    const stamp = (n: number) => new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString();
    const entries = Array.from({ length: 126 }, (_, n) => ({
      relativePath: `Inbox/item-${String(n).padStart(3, "0")}.md`,
      updatedAt: stamp(n),
    }));
    entries.push({ relativePath: "Inbox/a-tie.md", updatedAt: stamp(125) });
    const ordered = orderInboxEntries(entries.reverse());
    expect(ordered).toHaveLength(127);
    expect(ordered[0]?.relativePath).toBe("Inbox/a-tie.md");
    expect(ordered[1]?.relativePath).toBe("Inbox/item-125.md");
    expect(ordered.at(-1)?.relativePath).toBe("Inbox/item-000.md");
    const pages = [0, 1, 2].flatMap((page) =>
      ordered.slice(page * INBOX_PAGE_SIZE, (page + 1) * INBOX_PAGE_SIZE),
    );
    expect(pages.map((item) => item.relativePath)).toEqual(
      ordered.map((item) => item.relativePath),
    );
  });
});

describe("Journal archive search", () => {
  const today = "2026-12-12";
  const folders = Array.from({ length: 53 }, (_, n) => {
    const date = new Date(Date.UTC(2026, 11, 12 - n));
    return date.toISOString().slice(0, 10);
  });

  it("pages unfiltered, but searches and filters cover every day folder", () => {
    expect(journalDaysNeeded(folders, 1, 45, today, "", EMPTY_JOURNAL_FILTERS)).toHaveLength(45);
    expect(journalDaysNeeded(folders, 2, 45, today, "", EMPTY_JOURNAL_FILTERS)).toHaveLength(53);
    const search = journalDaysNeeded(folders, 1, 45, today, "deep archive", EMPTY_JOURNAL_FILTERS);
    expect(search).toHaveLength(53);
    expect(search.at(-1)).toBe(folders.at(-1));
    expect(
      journalDaysNeeded(folders, 1, 45, today, " ", { ...EMPTY_JOURNAL_FILTERS, type: "report" }),
    ).toHaveLength(53);
    // A date filter only needs the days it allows.
    expect(
      journalDaysNeeded(folders, 1, 45, today, "x", { ...EMPTY_JOURNAL_FILTERS, date: "week" }),
    ).toHaveLength(7);
  });

  it("reads unread days in bounded newest-first batches", () => {
    const loaded = new Set(folders.slice(0, 45));
    expect(nextJournalBatch(folders, loaded, 6)).toEqual(folders.slice(45, 51));
    expect(nextJournalBatch(folders, new Set(folders), 6)).toEqual([]);
    expect(nextJournalBatch(folders, new Set(), 12)).toHaveLength(12);
  });
});
