import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  answerStep,
  type CoachTask,
  type CoachTracker,
  carryoverLabel,
  draftPlanNote,
  draftReport,
  dueReminders,
  emptyTracker,
  finishTask,
  localDayOf,
  markReminded,
  mergeTrackers,
  moveTaskToDay,
  normalizeFocus,
  notNow,
  PLAN_ROUTINE_ID,
  parseStepLines,
  parseTracker,
  planTitles,
  queueNext,
  relinkPaths,
  routineRunsOn,
  savePlan,
  serializeTracker,
  setNow,
  spawnRoutines,
  spread,
  starterRoutines,
  stepLines,
  todayGroups,
  toggleStep,
  updateTaskFields,
} from "./coach-tracker";

// Local-time rules are checked in Singapore, where the owner works (UTC+8, no DST).
const originalZone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "Asia/Singapore";
});
afterAll(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

const today = "2026-12-11"; // a Friday
const at = "2026-12-11T09:00:00.000Z";

function task(id: string, fields: Partial<CoachTask> = {}): CoachTask {
  return {
    id,
    title: `Task ${id}`,
    kind: "todo",
    date: today,
    tags: [],
    steps: [],
    notes: "",
    createdAt: at,
    ...fields,
  };
}

function tracker(tasks: CoachTask[], fields: Partial<CoachTracker> = {}): CoachTracker {
  return { ...emptyTracker(), tasks, ...fields };
}

describe("coach tracker", () => {
  it("round-trips through the file and drops unreadable entries", () => {
    const value = tracker([task("a"), task("b")], {
      focus: { now: "a", next: ["b", "missing"] },
    });
    const parsed = parseTracker(serializeTracker(value));
    expect(parsed.tasks).toHaveLength(2);
    expect(parsed.focus).toEqual({ now: "a", next: ["b"] });
    expect(parseTracker("not json")).toEqual(emptyTracker());
    expect(
      parseTracker(JSON.stringify({ version: 1, kind: "tracker", tasks: [{ id: "x" }] })).tasks,
    ).toEqual([]);
  });

  it("rejects links that are not HTTPS", () => {
    const parsed = parseTracker(
      JSON.stringify({
        version: 1,
        kind: "tracker",
        tasks: [
          { ...task("a"), link: "file:///etc/passwd" },
          { ...task("b"), link: "https://x.test/" },
        ],
      }),
    );
    expect(parsed.tasks[0]?.link).toBeUndefined();
    expect(parsed.tasks[1]?.link).toBe("https://x.test/");
  });

  it("runs routines on the right days, once per day", () => {
    const [plan] = starterRoutines(at);
    if (!plan) throw new Error("missing starter routine");
    expect(routineRunsOn(plan, "2026-12-11")).toBe(true);
    expect(routineRunsOn(plan, "2026-12-12")).toBe(false);
    const once = spawnRoutines({ ...emptyTracker(), routines: starterRoutines(at) }, today, at);
    expect(once.tasks).toHaveLength(3);
    expect(spawnRoutines(once, today, at).tasks).toHaveLength(3);
    expect(spawnRoutines(once, "2026-12-13", at).tasks).toHaveLength(3);
  });

  it("keeps one Now and at most two Next", () => {
    let value = normalizeFocus(tracker([task("a"), task("b"), task("c"), task("d")]), today);
    expect(value.focus.now).toBe("a");
    value = queueNext(value, "b", today);
    value = queueNext(value, "c", today);
    value = queueNext(value, "d", today);
    expect(value.focus.next).toEqual(["b", "c"]);
    value = setNow(value, "d", today);
    expect(value.focus).toEqual({ now: "d", next: ["a", "b"] });
  });

  it("moves a task out of Focus with Not now and promotes the next one", () => {
    const value = notNow(
      tracker([task("a"), task("b")], { focus: { now: "a", next: ["b"] } }),
      "a",
      today,
    );
    expect(value.focus).toEqual({ now: "b", next: [] });
    const groups = todayGroups(value, today);
    expect(groups.later.map((item) => item.id)).toEqual(["a"]);
  });

  it("keeps finished tasks visible under Done", () => {
    let value = tracker([task("a"), task("b")], { focus: { now: "a", next: ["b"] } });
    value = finishTask(value, "a", { at, outcome: "Sent" }, today);
    const groups = todayGroups(value, today);
    expect(groups.now?.id).toBe("b");
    expect(groups.done.map((item) => item.id)).toEqual(["a"]);
    expect(value.tasks.find((item) => item.id === "a")?.outcome).toBe("Sent");
    expect(value.resume.taskId).toBe("a");
  });

  it("tracks steps and drafts a report", () => {
    const steps = parseStepLines("Gather notes\nRun prompt | List open follow-ups");
    expect(steps[1]?.prompt).toBe("List open follow-ups");
    let value = tracker([task("a", { kind: "guided", steps, why: "Stay on top" })]);
    value = toggleStep(value, "a", steps[0]?.id ?? "", at);
    const item = value.tasks[0];
    if (!item) throw new Error("missing task");
    expect(item.steps[0]?.doneAt).toBe(at);
    const report = draftReport(item, { at, outcome: "Two replies sent" });
    expect(report).toContain("# Task a");
    expect(report).toContain("Two replies sent");
    expect(report).toContain("- [x] Gather notes");
    expect(report).toContain("- [ ] Run prompt");
  });

  it("keeps step progress when the step list is edited", () => {
    const steps = parseStepLines("One\nTwo").map((item, index) =>
      index === 0 ? { ...item, doneAt: at } : item,
    );
    const edited = parseStepLines("One\nTwo\nThree", steps);
    expect(edited[0]?.doneAt).toBe(at);
    // Editing a routine or task keeps each unchanged step's action (Open calendar, plan, note).
    const [plan] = starterRoutines(at);
    const reEdited = parseStepLines(stepLines(plan?.steps ?? []), plan?.steps);
    expect(reEdited.map((item) => item.action)).toEqual(["calendar", "plan", "note"]);
    expect(edited[2]?.doneAt).toBeUndefined();
  });

  it("announces each due reminder once", () => {
    const value = tracker([
      task("teams", { kind: "reminder", time: "09:30" }),
      task("later", { kind: "reminder", time: "15:00" }),
    ]);
    expect(dueReminders(value, today, "09:31", new Set()).map((item) => item.id)).toEqual([
      "teams",
    ]);
    expect(dueReminders(value, today, "09:31", new Set(["teams"]))).toEqual([]);
  });

  it("spreads tasks by timeline, project and tag", () => {
    const value = tracker([
      task("a", { date: "2026-12-10", project: "Studio", tags: ["follow-up"] }),
      task("b", { project: "Operations", tags: ["routine", "files"] }),
      task("c", { date: "2026-12-14" }),
    ]);
    expect(spread(value, "timeline", "oldest").map((group) => group.key)).toEqual([
      "2026-12-10",
      "2026-12-11",
      "2026-12-14",
    ]);
    expect(spread(value, "project", "oldest").map((group) => group.label)).toEqual([
      "Operations",
      "Studio",
      "No project",
    ]);
    expect(spread(value, "tag", "name").map((group) => group.label)).toEqual([
      "#files",
      "#follow-up",
      "#routine",
      "No tag",
    ]);
  });

  it("gives each routine occurrence one immutable identity, even after a move", () => {
    let value = spawnRoutines({ ...emptyTracker(), routines: starterRoutines(at) }, today, at);
    const email = value.tasks.find((item) => item.routineId === "routine-email");
    if (!email) throw new Error("missing email task");
    expect(email.occurrence).toBe(today);
    // Move Friday's email task to Monday, then ask for today's routines again.
    value = moveTaskToDay(value, email.id, "2026-12-14");
    value = spawnRoutines(value, today, at);
    expect(value.tasks.filter((item) => item.routineId === "routine-email")).toHaveLength(1);
    // Monday's own occurrence is a different record with a different ID.
    value = spawnRoutines(value, "2026-12-14", at);
    const emails = value.tasks.filter((item) => item.routineId === "routine-email");
    expect(emails.map((item) => item.occurrence).sort()).toEqual(["2026-12-11", "2026-12-14"]);
    expect(new Set(value.tasks.map((item) => item.id)).size).toBe(value.tasks.length);
    // Edits by ID touch exactly one record.
    const edited = updateTaskFields(value, email.id, { notes: "only me" });
    expect(edited.tasks.filter((item) => item.notes === "only me")).toHaveLength(1);
  });

  it("repairs 0.21 files that stored a moved routine task and its twin under one ID", () => {
    const twin = { ...task("routine-email-2026-12-11"), routineId: "routine-email" };
    const parsed = parseTracker(
      JSON.stringify({
        version: 1,
        kind: "tracker",
        tasks: [{ ...twin, date: "2026-12-12" }, twin],
        focus: { now: "routine-email-2026-12-11", next: [] },
      }),
    );
    expect(parsed.tasks.map((item) => item.id)).toEqual([
      "routine-email-2026-12-11",
      "routine-email-2026-12-11-2",
    ]);
    // Both are the 11 December occurrence, so no third copy is generated.
    expect(parsed.tasks.every((item) => item.occurrence === "2026-12-11")).toBe(true);
    const routines = starterRoutines(at).filter((item) => item.id === "routine-email");
    expect(spawnRoutines({ ...parsed, routines }, today, at).tasks).toHaveLength(2);
  });

  it("never reuses a taken ID when spawning", () => {
    const [plan] = starterRoutines(at);
    if (!plan) throw new Error("missing starter routine");
    const value = spawnRoutines(
      { ...emptyTracker(), routines: [plan], tasks: [task(`${plan.id}-${today}`)] },
      today,
      at,
    );
    expect(value.tasks.map((item) => item.id)).toEqual([
      `${plan.id}-${today}`,
      `${plan.id}-${today}-2`,
    ]);
  });

  it("lets a single task be left for later without Focus pulling it straight back", () => {
    let value = normalizeFocus(tracker([task("only")]), today);
    expect(value.focus.now).toBe("only");
    value = normalizeFocus(notNow(value, "only", today), today);
    expect(value.focus.now).toBeNull();
    expect(value.resume.taskId).toBeNull();
    expect(todayGroups(value, today).later.map((item) => item.id)).toEqual(["only"]);
    // It comes back by choice, or on another day.
    expect(normalizeFocus(value, "2026-12-12").focus.now).toBe("only");
    const chosen = setNow(value, "only", today);
    expect(chosen.focus.now).toBe("only");
    expect(chosen.tasks[0]?.setAsideOn).toBeUndefined();
  });

  it("lists work finished after local midnight under the local day", () => {
    // 00:02 on 12 December in Singapore is still 11 December in UTC.
    const finishedAt = "2026-12-11T16:02:00.000Z";
    expect(localDayOf(finishedAt)).toBe("2026-12-12");
    const value = tracker([task("early", { date: "2026-12-10", doneAt: finishedAt })]);
    expect(todayGroups(value, "2026-12-12").done.map((item) => item.id)).toEqual(["early"]);
    expect(todayGroups(value, "2026-12-11").done).toEqual([]);
  });

  it("writes report times in local time with the zone", () => {
    const finishedAt = "2026-12-11T16:02:00.000Z";
    const steps = parseStepLines("One").map((item) => ({ ...item, doneAt: finishedAt }));
    const report = draftReport(task("a", { steps }), { at: finishedAt, outcome: "Done" });
    expect(report).toContain("- Finished: 2026-12-12 00:02 (UTC+08:00)");
    expect(report).toContain("- [x] One (00:02)");
  });

  it("remembers shown reminders in the file, across a restart", () => {
    let value = tracker([task("teams", { kind: "reminder", time: "09:30" })]);
    expect(dueReminders(value, today, "09:31").map((item) => item.id)).toEqual(["teams"]);
    value = markReminded(value, ["teams"], at);
    const restarted = parseTracker(serializeTracker(value));
    expect(dueReminders(restarted, today, "09:45")).toEqual([]);
    // A new time re-arms it.
    const moved = updateTaskFields(restarted, "teams", { time: "10:00" });
    expect(dueReminders(moved, today, "10:01").map((item) => item.id)).toEqual(["teams"]);
  });

  it("keeps report links valid when a report or its day folder moves", () => {
    const value = tracker([
      task("a", { reportPath: "Planner/Days/2026-12-11/Report - A.md" }),
      task("b", { planPath: "Planner/Days/2026-12-11/Plan - B.md" }),
    ]);
    const moved = relinkPaths(
      value,
      "Planner/Days/2026-12-11/Report - A.md",
      "Planner/Days/2026-12-12/Report - A.md",
    );
    expect(moved.tasks[0]?.reportPath).toBe("Planner/Days/2026-12-12/Report - A.md");
    const folder = relinkPaths(value, "Planner/Days/2026-12-11", "Notes/2026-12-11");
    expect(folder.tasks[1]?.planPath).toBe("Notes/2026-12-11/Plan - B.md");
    expect(relinkPaths(value, "Elsewhere.md", "Moved.md")).toBe(value);
  });

  it("merges outside edits with unsaved edits instead of discarding either", () => {
    const base = tracker([task("a"), task("b")]);
    const mine = updateTaskFields(base, "a", { notes: "typed in Coach" });
    const theirs = {
      ...updateTaskFields(base, "b", { notes: "edited outside" }),
      tasks: [...updateTaskFields(base, "b", { notes: "edited outside" }).tasks, task("c")],
    };
    const merged = mergeTrackers(base, mine, theirs);
    expect(merged.conflicts).toEqual([]);
    expect(merged.tracker.tasks.map((item) => [item.id, item.notes])).toEqual([
      ["a", "typed in Coach"],
      ["b", "edited outside"],
      ["c", ""],
    ]);
    const clash = mergeTrackers(base, mine, updateTaskFields(base, "a", { notes: "outside" }));
    expect(clash.conflicts).toEqual(["Task a"]);
    expect(clash.tracker.tasks[0]?.notes).toBe("typed in Coach");
  });

  it("saves a plan on the planning step and applies it when planning finishes", () => {
    const planTask = task("plan", {
      kind: "guided",
      routineId: PLAN_ROUTINE_ID,
      steps: starterRoutines(at)[0]?.steps.map((item) => ({ ...item })) ?? [],
    });
    let value = normalizeFocus(
      tracker([planTask, task("x"), task("y"), task("z")], {
        focus: { now: "plan", next: [] },
      }),
      today,
    );
    expect(value.tasks[0]?.steps.map((item) => item.action)).toEqual(["calendar", "plan", "note"]);
    value = savePlan(value, "plan", { now: "y", next: ["z", "x", "y"] }, at, "s2");
    const saved = value.tasks[0];
    expect(saved?.plan).toMatchObject({ now: "y", next: ["z", "x"] });
    expect(saved?.steps[1]?.doneAt).toBe(at);
    value = answerStep(value, "plan", "s3", "Ship the brief", at);
    const note = draftPlanNote(value.tasks[0] as CoachTask, {
      at,
      plan: planTitles(value, value.tasks[0] as CoachTask),
    });
    expect(note).toContain("- Now: Task y");
    expect(note).toContain("Write one line: what would make today good? (17:00) — Ship the brief");
    value = finishTask(value, "plan", { at, outcome: "Planned" }, today);
    expect(value.focus).toEqual({ now: "y", next: ["z", "x"] });
  });

  it("names the day a carried-over task comes from", () => {
    expect(carryoverLabel(task("a", { date: "2026-12-11" }), "2026-12-12")).toBe(
      "Continued from Friday, 11 Dec",
    );
    expect(carryoverLabel(task("a"), today)).toBeNull();
  });

  it("gives starter planning steps their actions in files written before actions existed", () => {
    const legacy = {
      ...task(`${PLAN_ROUTINE_ID}-${today}`),
      routineId: PLAN_ROUTINE_ID,
      steps: [
        { id: "s1", title: "Look at today's calendar" },
        { id: "s2", title: "Choose the one thing for Now and up to two for Next" },
        { id: "s3", title: "Write one line: what would make today good?" },
      ],
    };
    const parsed = parseTracker(JSON.stringify({ version: 1, kind: "tracker", tasks: [legacy] }));
    expect(parsed.tasks[0]?.steps.map((item) => item.action)).toEqual(["calendar", "plan", "note"]);
  });

  it("keeps Spread grouping and sorting in the file", () => {
    const value = tracker([task("a")], {
      resume: { taskId: null, mode: "spread", spread: { groupBy: "tag", sort: "name" } },
    });
    expect(parseTracker(serializeTracker(value)).resume.spread).toEqual({
      groupBy: "tag",
      sort: "name",
    });
  });
});
