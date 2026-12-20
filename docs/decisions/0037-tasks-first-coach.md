# ADR 0037: Coach is tasks first

Status: Accepted
Date: 2026-12-11

## Context

The owner is finding simple tasks hard because work is scattered across tabs, apps and notes.
They asked for Coach to become a task tracker first (browser, history, notes and apps second):
always reopen where they left off, keep done tasks visible, open a task's contents beside the
list, write a report after planning and after doing, run repeating and preprogrammed tasks,
read their calendar, and remind them to open Teams. Codex drew a prototype (Spread, Focus,
Journal, Routines, Browser, Today pinned). The agreed final design keeps that look but opens on
Focus: one task and its single next step, because the point is to calm, not to show everything.

## Decision

- The `today` surface is now **Coach** (`coach-surface.tsx`): Focus, Spread, Journal, Routines,
  plus a Browser button. Every launch opens it, on the task and view that were open last
  (`resume` in the tracker file). Browser tabs are still restored and one click away.
- **Today is pinned** in the left panel (`coach-today-panel.tsx`) on every surface, including
  the browser: Now (one task), Next (at most two), Later (folded), Done (kept), and today's
  calendar events. `normalizeFocus` enforces one Now and at most two Next.
- **Storage is one file per desktop**: `Planner/Coach/tracker.coach` (`kind: "tracker"`, logic in
  `src/shared/coach-tracker.ts`), saved through the normal atomic, revision-checked `saveFile`.
  Nothing about tasks lives in browser storage.
- **Focus shows one next step**: its prompt (Copy prompt), its HTTPS link (opens in Coach's
  browser), "I did this step" and "Not now". When the steps are done, one line of outcome finishes
  the task.
- **Reports**: Coach drafts the done report from the plan, steps with times, notes and the
  outcome, and saves it as `Planner/Days/YYYY-MM-DD/Report - <task>.md`. Plan fields (why, done
  looks like) live on the task and go into the report.
- **Routines** create one task per scheduled day (daily, weekdays, weekly); missed days are not
  back-filled. Three starter routines are created with a new tracker: Plan the day, email, and
  Open Microsoft Teams. They are ordinary routines the owner can edit, pause or remove.
- **Reminders** use a desktop notification at the task's time, once per task, plus the status
  line. Clicking it opens the task.
- **Calendar**: the owner imports an exported `.ics` file (`src/shared/ics-calendar.ts`). Coach
  reads the next 14 days, including simple daily and weekly repeats; monthly and yearly repeats
  are skipped rather than guessed. No account sign-in or network access is involved.
- **Catch a thought** in the Coach header writes to the desktop Inbox without leaving the task.
- Journal reuses the day folders from ADR 0036.

## Not done yet

- Coach does not sign in to email or Teams or run them on its own. "Coach ran it" automation
  needs an explicit, separately approved integration; for now routines are guided checklists.
- Calendar is a manual file import, not a live subscription.
