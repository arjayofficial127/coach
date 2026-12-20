# ADR 0036: Today keeps one ordinary folder per day

Status: Accepted
Date: 2026-12-11

## Context

The owner wants a daily tracker that is mostly notes for the day, with files attached, where
items can be moved. The Coach Notes shortcut used to open a website (the owner's Airunote Book)
inside Coach's browser. When that site's sign-in expired, the shortcut landed on a sign-in page
inside a browser frame, and Coach's restore-last-surface behaviour reopened Browse. The result
felt disorienting: three products on one screen and nothing that said "this is your day".

## Decision

- Add a **Today** surface (`today-surface.tsx`, pure logic in `today-model.ts`), first in the
  left navigation, `Alt+9`.
- Each day is an ordinary folder inside the active desktop's Planner area:
  `Planner/Days/YYYY-MM-DD/`. The day note is `YYYY-MM-DD.md` in that folder. Any other note or
  file in the folder belongs to that day. There is no index, database, or hidden metadata: the
  folder listing is the source of truth, and Obsidian or a file manager sees the same thing.
- The day note is edited inline with the existing Markdown editor and saved through the normal
  `saveFile` path (atomic write, revision history, external-change check). The file is created
  only when the first non-empty text is typed, so browsing days leaves no empty files behind.
- **New note** creates `Note HH.MM.md` in the day folder and opens it in Files & Inbox.
  **Add files** and drag-and-drop copy files in through `pasteEntries` (copy, never move,
  never overwrite).
- Moving is a real file move through `renameEntry` with a destination folder: drag an item onto a
  day in the week strip, or use **Move** (next day, previous day, today, any date, or keep it in the
  desktop's Notes or Files). Moves never replace an existing file with the same name.
- Dates are local calendar dates, not UTC. The page rolls over at midnight while Coach is open.
- `--open-today` opens Coach on Today, both on cold start and when Coach is already running
  (second-instance handoff through `shell:take-launch-today`). The Coach Notes shortcut uses it.
  When there is no saved location, Coach now starts on Today instead of an empty desktop.

## Consequences

- Daily Flow (tasks, Today limit of three) is unchanged and still stored in profile state. Today
  is the file-backed daily notebook. The two can be joined later if wanted.
- Airunote stays the product for customers and is no longer the target of the personal shortcut.
