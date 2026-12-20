# Lattice — Phase 16

## Run Coach Browser

On Windows, double-click `START-COACH.cmd`. It selects the compatible bundled Node.js runtime when
available and then starts the Electron development app.

From a terminal with Node.js 24 or newer:

```powershell
pnpm start
```

**Status: PASS (2026-08-29).** Lattice is an installable, focus-first personal research browser with
secure native website tabs, restart-safe desktops, Obsidian-compatible saved links, and local
spatial pages made of connected notes, websites, files, objects, and more pages. A read-only local
index now shows backlinks and broken-reference diagnostics without exposing vault paths. Named
website profiles keep personal, work, or client sign-ins and focus context separate. Local runnable
apps now turn focused work into durable activity records. Pomodoro provides an honest timer, Daily
Flow combines bullet-journal capture with a bounded GTD funnel, and Wealth Lab tracks private money
decisions and earning experiments without gaining financial-account authority. New tabs now stay
quiet: one URL/search action, useful local suggestions, and a paper-note capture whose original
waits in a deliberate Inbox. The former home overview is now an explicit Dashboard.
Each desktop can now also own a visible local folder with Inbox, Notes, Files, and Planner, while
Coach keeps its private coordination metadata in `.coach`.

![Phase 16 minimal New Tab](artifacts/phase-16/new-tab.png)

## What works

- **New Tab** has one URL/search field and one Search action, followed only by bounded suggestions
  from local apps, recent tabs, saved links, canvas pages, and resolved vault-file references.
- A washed-out yellow paper note captures a thought without forcing organization. The immutable
  original enters Daily Flow's Inbox, remains profile-scoped, supports Undo, and can be deliberately
  filed into Reference later.
- **Dashboard** is now a stable `Alt+1` destination in the left navigation. It owns the richer
  review view—intention, recent thread, current canvas, Today, and reading queue—without duplicating
  the left navigation's saved-links, apps, and settings routes.
- **Files & Inbox** is a first-class dashboard section, left-navigation destination, and context tab
  beside the active desktop. The selected desktop is visibly highlighted, so local material always
  has an unambiguous owner.
- Connecting any local folder creates `.coach/workspace.json` plus stable
  `Desktops/<Desktop name-ID>/{Inbox,Notes,Files,Planner}` folders. Renaming a desktop keeps its
  existing folder in place; archive, disconnect, and navigation actions never move or delete it.
- Settings makes the connected root and active desktop folder obvious without exposing an absolute
  device path. Desktop removal is archive-first; only the archived list offers permanent deletion,
  which clears browser history and closed-tab records but never deletes local notes or files.
- When a local folder is connected, New Tab quick notes are atomically written as inspectable
  Markdown into the active desktop's Inbox as well as entering Daily Flow.
- New Tab and Runnable apps use dimensional, destination-specific app tiles with consistent
  silhouettes, color families, gloss, and depth instead of generic boxes.
- The supplied cap artwork is now Lattice's shared in-app logo, SVG/PNG favicon set, portable-app
  icon, Start-menu shortcut icon, and NSIS installer/uninstaller icon.
- Appearance is profile-scoped: **Lattice Dark** preserves the original shell, **Felt White** adds a
  neutral off-white palette with fine CSS-rendered speckle noise, and **Custom** saves one named
  five-color palette per website profile. Changes preview live and can be undone, and Windows caption
  controls follow the active palette.
- Real HTTPS websites render in isolated native `WebContentsView` tabs.
- Up to eight named website profiles can be created and switched from the rail. Each owns distinct
  Chromium cookies, origin storage, cache, tabs, desktops, settings, and focus intention.
- Profiles can use a local picture chosen through a native dialog. Lattice converts it to a bounded
  private PNG and never exposes the source path or stores website passwords/tokens.
- Runnable apps have a dedicated local surface and profile-scoped state. Pomodoro provides task
  naming, custom duration, pause/resume, explicit stop, and explicit completion.
- Daily Flow captures Tasks, Notes, and Events. Tasks move through Inbox, Today, Next, Waiting, and
  Someday; Notes and Events enter the durable Log without creating task clutter.
- Today is capped at three tasks and Now at one. Carryover is explicit rather than automatic, and
  the original capture survives organizing, migration, completion, cancellation, reopening, and
  corrected wording.
- A Now task can start a linked 25-minute Pomodoro. Timer outcomes never infer task completion;
  finishing the journal task remains a separate explicit action.
- Wealth Lab records PHP income, spending, and investment contributions with monthly targets, net
  cash, savings/investment rates, and append-only corrections, voids, and restores.
- Earning ideas are explicit experiments with a hypothesis, smallest paid test, unverified upside,
  status, and one featured money move. That move can start a linked Pomodoro without inventing
  income or changing its status.
- Net-worth snapshots record assets minus liabilities with original-preserving corrections. Wealth
  Lab has no bank/broker connection, price feed, trade execution, or investment recommendations.
- Every stopped or completed timer creates an immutable original result. Corrections are appended as
  visible overrides—such as **Originally stopped at 12m; corrected completed at 1h**—without
  rewriting what was first recorded.
- Dashboard is a calm return point with one optional local intention and one-action resume choices for
  the active website, next reading item, and latest canvas page.
- Eight labeled destinations remain stable across the rail, workspace panel, internal toolbars, and
  `Alt+1` through `Alt+8` shortcuts—even when a native website has keyboard focus.
- Focus view hides navigation and tab chrome without trapping the user: Save remains available over
  websites, while **Show navigation**, `Escape`, and `Ctrl/Cmd+Shift+F` restore the full shell.
- Internal pages use their own orientation toolbar instead of irrelevant browser controls.
- Tabs retain their URL, active state, and desktop membership across app restarts.
- The global command palette searches actions, desktops, open tabs, saved links, and the web.
- `Ctrl/Cmd+K`, `L`, `T`, and `W` work even while a native website has focus.
- Desktops can be created, safely renamed, and deleted only when they contain no open tabs or saved
  links. Those actions never rename, move, or delete Obsidian folders.
- A live native tab can move to another desktop without reloading or losing its active state.
- A desktop session can be reset with **Close all tabs**.
- Any local folder can be selected once and restored on the next launch. Existing Obsidian folders
  remain compatible, but Obsidian is not required.
- Files & Inbox is an in-app nested workspace rather than an Explorer shortcut. Every folder level can
  create more folders, Markdown, text, versioned `.coach` objects, and canvas boards; supported files
  open in local document tabs and save with external-change detection. Images and PDFs pasted or
  dropped from Explorer open read-only in their own viewer tabs; other files stay listed for Explorer.
- Canvas boards are JSON Canvas `.canvas` files with an infinite pan-and-zoom surface: paste or drop
  images, PDFs, text, files, and website addresses, arrange them with snapping, layers, frames, and
  connections, and keep named snapshots that are never pruned. Copies land in a sibling `.assets`
  folder, references stay vault-relative for Obsidian, and a missing file offers repairs instead of
  a silent rewrite.
- `.coach` files are readable JSON with a versioned `kind` envelope. Coach provides a structured
  document editor today and keeps future valid kinds editable as raw JSON instead of locking data in
  an application database.
- Canvas pages are stored as open JSON Canvas `.canvas` files under `Lattice Pages/`, including
  safe nested folders that Obsidian can browse directly.
- Saved links and canvas references form a local index across pages, objects, HTTPS URLs, documents,
  images, and files. Repair diagnostics navigate to the authored source but never rewrite, move, or
  delete Obsidian files.
- A spatial page can contain draggable Markdown note objects, website objects, and typed link-list
  objects. The page title, description, object positions, and timestamps round-trip atomically.
- Link lists support page, object, HTTPS URL, document, image, and file references. Page links open
  another page, object links focus an object, URLs open a new isolated native tab, and local-file
  links reveal a canonical file inside the active vault.
- Website objects never create an iframe in the trusted shell. **Open live** delegates to the same
  locked-down `WebContentsView` boundary used by normal browser tabs.
- Pages can be queued during capture, marked read, or queued again from the local library.
- Saved-link titles and descriptions can be edited after capture through an atomic frontmatter-only
  update; the note path, URL, reading state, filename, folder, and Markdown body are preserved.
- A saved card can open its exact existing note in Obsidian or reveal the Markdown file in Explorer.
  The renderer submits only a stable ID; canonical path resolution and external dispatch stay in the
  trusted main process.
- Reading state lives in the Markdown note and works across every desktop without a private
  database.
- Settings report cookies and cache for the active website profile.
- Website cookies, cache, local storage, IndexedDB, service workers, and related data can be cleared
  through an explicit two-step action without clearing other profiles.
- Tab restoration can be disabled, and a vault can be disconnected without deleting Markdown.
- An assisted current-user Windows installer supports a selectable destination and clean uninstall.
- Installation preserves the byte-exact hardened executable, ASAR, source manifest, and Electron
  fuses; uninstall preserves user data and external Obsidian Markdown.
- Saving a page atomically writes Markdown under `Saved Links/<Desktop>/` with a stable desktop ID,
  URL, title, and description.
- The in-app library reads those files recursively and filters them by desktop or text.
- Phase 0's isolation remains intact: remote pages have no Node, preload, Lattice bridge, filesystem
  access, downloads, popups, device permissions, or non-HTTPS navigation.

## Workspace roots

Open **Settings → Workspace roots** to register a folder, switch roots, or import and export a ZIP.
You can open an existing Obsidian folder or start with an empty folder. Each root keeps its files
alongside Coach’s workspace data and browser profiles in `.coach`. Coach’s application data folder
keeps the list of roots and their locations. The first launch upgrades an existing connected workspace
in place by copying its app settings into that root and preserving the original settings.

Coach reopens when you switch roots or export the current one so it can close its browser databases
cleanly. To move a root manually, close Coach, copy the whole folder including `.coach`, and open the
copy from Settings. When importing a ZIP, choose a parent folder. Coach extracts to a new folder there
and opens it. Existing roots are preserved. Keep ZIPs private because they contain browsing data and
files. Websites may require sign-in again on a different device. Files opened externally and their
machine-specific permissions stay on their original device.

## Coach Markdown on Linux

**Files & Inbox** is Coach's Markdown editor. Open a note from the connected workspace,
or use **Open File** and **Open Folder** for Markdown elsewhere on disk. Both routes share
the folder pane, document tabs, file toolbar, and **View** and **Code** modes. **Code** edits
the whole file. Ctrl+F opens Find and Replace, Ctrl+S saves, and Ctrl+Shift+S opens Save As.
Files opened through a desktop launcher or the command line use the same Files & Inbox view.

The editor uses the existing Coach profile by default. To recover drafts from the old
standalone editor profile, start the Coach executable with
`--markdown-editor --legacy-markdown-profile`. The old profile remains on disk.

The Linux x86-64 release offers a portable AppImage and a Debian/Ubuntu package. Debian users
can install the release with `sudo apt install ./coach-markdown_<version>_amd64.deb` and open
a document with `coach-markdown path/to/file.md`. Use the Debian package on Ubuntu desktops
that restrict unprivileged user namespaces. It installs the matching Chromium sandbox helper
as a root-owned executable. Managed Coach shortcuts use that system installation when its
sandbox helper is available. An AppImage can be made executable and run
with the file path as an argument. The user-local installer can register a **Coach Markdown**
launcher with the desktop’s Open With menu without changing the Coach Notes shortcut.

From a built checkout, `node scripts/package.mjs --linux` creates the portable Electron build.
Run `node scripts/verify-markdown-linux.mjs` to test it on a Linux desktop using only a temporary
profile and fixtures, then run `node scripts/build-linux-installers.mjs` to build the release packages.

## Notes shortcut on Linux

A launch destination can be passed explicitly:

```sh
/path/to/Lattice --open-url 'https://example.com/notes'
```

Coach waits for session restoration, then selects the matching existing tab (including its desktop)
or opens a new one in the active website profile. Repeated launches reuse the running Coach window.
HTTPS destinations are accepted; executable URIs, files, HTTP and embedded credentials are
rejected. A website may still require its normal sign-in. No passwords are saved in a shortcut.

For a standalone Linux build, run the normal check/build gates, then
`node scripts/package.mjs --linux`. This does not require a development server after packaging.
The Windows packaging target remains the default. Install a user-owned desktop/menu shortcut with:

```sh
node scripts/install-notes-shortcut.mjs --url 'https://example.com/notes' --autostart
```

This copies the Linux build into the current user's local applications, creates **Coach Notes** on
the desktop and application menu, and optionally starts it after desktop sign-in. It preserves
Coach profiles and website sessions. Removing `~/.config/autostart/coach-notes.desktop` disables
login startup without removing the manual shortcut. No reboot is performed by setup.

`node scripts/verify-launch-url.mjs` checks cold launch, second-instance URL handoff, tab reuse and
relaunch with a disposable config directory and a loopback TLS fixture. Its temporary certificate
pin applies only to the disposable test process; the installed shortcut has no certificate exceptions.

Close development Coach before opening the installed build. On Linux, startup refuses to take over
a profile owned by a differently named live executable. A fresh installed shell automatically
recovers known Coach settings from the earlier default Vite origins, before session restoration.
It preserves an existing installed workspace, leaves the original settings and website partitions
untouched, and writes a private recovery backup under user data. Website sign-in is still owned by
the website. `node scripts/verify-shell-recovery.mjs` checks recovery, repeat launch, and website
storage/cookie retention using a disposable local fixture.
It never touches real profiles.

## Run it

Prerequisites are Node.js 24+ and pnpm 11.19.0. Install dependencies once:

```powershell
pnpm install --frozen-lockfile
```

Start the high-iteration development loop:

```powershell
pnpm start
```

Renderer edits hot-reload. Main/preload edits rebuild and restart Electron automatically. You do
**not** reinstall Lattice after each change; rebuild the package only when testing packaged
behavior.

Run the quality and release gates:

```powershell
pnpm run check
pnpm run package
pnpm run smoke:packaged
pnpm run installer
pnpm run smoke:installer
pnpm run verify:phase16
```

The unsigned Windows x64 portable app is generated at
`out/Lattice-win32-x64/Lattice.exe`. The assisted installer is generated at
`release/Lattice-Setup-0.16.0.exe`. Windows reputation warnings are expected until a later release
phase adds a protected signing identity. The installer and updater are intentionally not presented
as production distribution yet.

## Evidence and decisions

- [Cap brand-mark decision](docs/decisions/0021-cap-brand-mark.md)
- [Extensible theme-system decision](docs/decisions/0022-extensible-profile-themes.md)
- [New Tab and capture decision](docs/decisions/0023-minimal-new-tab-and-capture-inbox.md)
- [Logo preview](artifacts/brand/lattice-logo-preview.png)
- [Phase 16 report](docs/phase-16-report.md)
- [Minimal New Tab screenshot](artifacts/phase-16/new-tab.png)
- [Phase 15 report](docs/phase-15-report.md)
- [Wealth Lab screenshot](artifacts/phase-15/wealth-lab.png)
- [Phase 14 report](docs/phase-14-report.md)
- [Daily Flow screenshot](artifacts/phase-14/daily-flow.png)
- [Phase 13 report](docs/phase-13-report.md)
- [Runnable apps screenshot](artifacts/phase-13/runnable-apps.png)
- [Phase 12 report](docs/phase-12-report.md)
- [Website profiles screenshot](artifacts/phase-12/website-profiles.png)
- [Phase 11 report](docs/phase-11-report.md)
- [Phase 10 report](docs/phase-10-report.md)
- [Focus navigation screenshot](artifacts/phase-10/focus-navigation.png)
- [Phase 9 canvas and data report](docs/phase-9-report.md)
- [Packaged smoke evidence](artifacts/phase-9/packaged-smoke-evidence.json)
- [Installed-app smoke evidence](artifacts/phase-9/installed-smoke-evidence.json)
- [Installer lifecycle evidence](artifacts/phase-9/installer-lifecycle-evidence.json)
- [Canvas screenshot](artifacts/phase-9/phase-9-canvas.png)
- [Generated JSON Canvas](artifacts/phase-9/packaged-smoke-canvas.canvas)
- [Installed canvas screenshot](artifacts/phase-9/installed-canvas.png)
- [Real WebContentsView screenshot](artifacts/phase-9/installed-remote-example-com.png)
- [Generated edited Markdown](artifacts/phase-9/installed-smoke-note.md)
- [Remaining risks](docs/unresolved-risks.md)
- [Architecture decisions](docs/decisions/)
- [Historical Phase 7 report](docs/phase-7-report.md)
- [Historical Phase 3 report](docs/phase-3-report.md)

The packaged evidence is bound to the exact source manifest used to build it. The smoke gate also
checks Authenticode state, Electron fuses, CSP, session separation, effective remote isolation,
native tab lifecycle, reload reconciliation, command/native-view composition, guarded desktop
deletion, live tab movement, atomic metadata editing with body/path preservation, layout bounds,
safe stable-ID Obsidian/Explorer handoff, JSON Canvas shape, nested page indexing, all typed link
kinds, page/object/file actions, website-object isolation, focus entry/exit, stable destination
shortcuts, screenshot hashes, reading-state transitions, privacy clearing, non-destructive vault
disconnect, and library read-back.
It additionally creates and switches profiles, proves cookie values remain isolated across distinct
persistent partitions, verifies inactive native views stay hidden, checks profile-scoped shell state,
and scans the profile registry for credential-shaped data. The Phase 13 gate additionally runs a
Pomodoro through pause, resume, and stop; appends a one-hour completed correction; proves the original
stopped result remains; verifies profile-scoped persistence; and captures the installed UI.
The Phase 14 gate then captures and clarifies a task, chooses Today and Now, runs a linked Pomodoro,
proves the timer does not infer completion, explicitly completes the task, appends corrected wording,
and verifies the profile-scoped version-2 record and screenshot in both portable and installed apps.
The Phase 15 gate sets money targets, records and corrects cash-flow entries, separates investment
contributions, advances an earning experiment, records a net-worth snapshot, explicitly stops its
linked Pomodoro, and verifies the profile-scoped version-3 record and financial safety boundary.
The Phase 16 gate then opens the minimal New Tab, verifies app/history/saved/file suggestions,
captures a real immutable note, opens it from Daily Flow's Inbox, and publishes screenshots from
both the portable and installed apps.

## Current phase boundary

Phase 16 intentionally does not add downloads, OAuth popups, browser extensions, site permissions,
automatic updates, code signing, full history/scroll restoration, or Chrome-equivalent Safe
Browsing. It also does not claim full compatibility with every third-party JSON Canvas extension or
automatic reference repair. Profile deletion, incognito, Chrome-profile import, provider-account
inspection, popup-based identity flows, background notifications, sound, OS wake locks, cross-device
timer sync, or editable/deletable timer history remain outside this phase. Daily Flow projects,
contexts, recurrence, calendars, reminders, weekly-review automation, Obsidian export, and sync also
remain outside this phase. Wealth Lab also excludes account aggregation, transaction import,
multi-currency conversion, market prices, trade execution, tax calculations, return forecasts, and
investment recommendations. Quick Capture also remains profile-local rather than automatically
writing every transient thought into the connected Obsidian vault. See the risk register before
selecting Phase 17.
