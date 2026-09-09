# ADR 0031: Name files by their first line and never let a paste replace one

Status: Accepted for Phase 17
Date: 2026-09-07

## Context

Captures were written as `2026-09-03 - catch this bros - 92da95fb.md`. The generated wrapper was
unreadable on disk and in Obsidian, and Coach had to strip it again for display. Meanwhile a file's
title and its filename were the same string, so a note could only be retitled by renaming the file.
Coach also had no way to copy files between folders, and any future paste would inherit the usual
file-manager hazard: silently replacing something already there.

## Decision

- A file is titled by its own first line, read after any frontmatter and without leading Markdown
  markers. Directory listings carry that title, so lists, tabs, and the editor heading agree.
- The filename is the fallback title, and stays the file's identity: renaming is an explicit action
  that shows the real name, and editing a heading never renames a file.
- Captures are written under a plain name. When it is taken, the lowest free number is appended
  after a space — `note`, then `note 1`, `note 2`. `link()` remains the atomic publish step.
- Paste scans before it writes. Conflicts are reported with the name each item would take, the user
  confirms, and copies then land under numbered names. Existing files are never replaced, and
  `COPYFILE_EXCL` enforces that even if the folder changes between the scan and the copy.
- One item failing — unreadable, a folder pasted into itself, over budget — never cancels the rest.
- Files dragged in from the file manager resolve to real paths through `webUtils` in the preload
  bridge. Reading the OS clipboard is best effort, because platforms describe copied files
  differently; dragging is the reliable path for several files at once.
- Paste follows the selection rather than a hidden "current folder": onto a folder it goes inside,
  onto a file it lands beside that file, and with nothing selected it uses the folder in view.
  Ctrl+C, Ctrl+X and Ctrl+V drive the same paths as the menus, and only while focus is inside Files
  & Inbox and not in a text field, so copying text in the editor still means copying text.
- Cut is a move, and only on paste. Nothing leaves its folder until it has landed somewhere: a file
  moves by link() then unlink() so it can never clobber the destination, a folder by rename(), and
  across volumes by copying first and removing the original only after the copy succeeds. A cut is
  spent once pasted, so the same item cannot be moved twice by accident. Items from outside the
  workspace are always copied, because the file manager does not say whether the user cut or copied.

## Consequences

- Retitling a note is editing its first line. The file keeps its name until the user renames it,
  so links, references, and Obsidian paths do not move underneath them.
- Listing a folder reads the head of each Markdown and text file, bounded to 4 KB per file.
- Numbering fills gaps: beside `note 1`, `note 2`, and `note 4`, a pasted `note` becomes `note 3`.
- A paste can rename what it writes but can never destroy what is already there.

## Verification

Unit tests cover first-line titles through frontmatter, headings, CRLF and empty files; the
numbering rule including gaps, case-insensitive collisions and its refusal limit; and the paste
engine's scan-writes-nothing, never-replace, batch-numbering, folder-tree, self-paste and
unreadable-source behaviour. Renderer tests assert the list and editor heading follow the note's
own first line while the rename control still shows the filename.
