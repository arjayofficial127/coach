# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Lattice / "Coach Browser" (`package.json` name is `lattice`, product name is `Coach Browser`): an
Electron desktop research browser. Websites render in isolated native `WebContentsView` tabs; all
durable user data is plain files (Obsidian-compatible Markdown, JSON Canvas `.canvas`, versioned
`.coach` JSON) in a user-selected local folder — there is no application database.

Requires Node.js 24+ and pnpm 11.19.0. If `pnpm` dies with `No such built-in module: node:sqlite`,
the shell is on an older Node — put a Node 24 on `PATH` first (`START-COACH.cmd` shows the bundled
runtime location it prefers).

## Commands

```powershell
pnpm install --frozen-lockfile
pnpm start                # build main+preload, then vite dev server + auto-restarting Electron
pnpm run check            # the gate: biome check . && tsc --noEmit && vitest run
pnpm run format           # biome check --write .
pnpm test                 # vitest run (pnpm run test:watch for watch mode)
pnpm run typecheck        # tsc --noEmit
```

Run one test file or one test:

```powershell
pnpm vitest run src/main/vault/canvas-page.test.ts
pnpm vitest run -t "saves atomically"
```

Release gates (Windows x64, unsigned):

```powershell
pnpm run package          # runs check + build, then scripts/package.mjs -> out/Lattice-win32-x64/Lattice.exe
pnpm run smoke:packaged   # launches the packaged exe with --phase9-smoke, verifies evidence
pnpm run installer        # electron-builder NSIS -> release/Lattice-Setup-<version>.exe
pnpm run smoke:installer  # installs, verifies byte-identical binaries/fuses, uninstalls
pnpm run verify:phase16   # all four in sequence (verify:phaseN aliases are identical)
node scripts/verify-markdown-commands.mjs   # real-Chromium smoke of the Markdown command bar (not a pnpm script)
```

`pnpm start` hot-reloads the renderer and auto-restarts Electron on main/preload changes. Do not
repackage or reinstall to see a normal change — only when testing packaged/installed behavior.

UI-only iteration without Electron: open the Vite URL (`http://127.0.0.1:5173`) in an ordinary
browser. When `window.lattice` is absent in dev, `src/renderer/browser-preview.ts` installs an
in-memory fake bridge (tabs, profiles, vault, workspace) so the whole shell renders and can be
exercised; anything that needs real files or native views reports as unavailable there.

## Architecture

Three processes, strict trust boundary (see `docs/decisions/0001-electron-trust-boundaries.md`):

- **Main** (`src/main`, bundled by esbuild to `dist/main/index.cjs`) — the only code with filesystem,
  dialog, and network authority. `index.ts` owns one `BrowserWindow` + `ProfileRuntime` per open
  Coach window (extra windows per profile via `profiles:open-window`) and persists `profiles.json`,
  `profile-avatars/`, and `vault.json` under `app.getPath("userData")`.
- **Preload** (`src/preload/index.ts` → `dist/main/preload.cjs`) — the sole bridge; exposes the typed
  `LatticeApi` as `window.lattice`. Everything is `ipcRenderer.invoke`/`on` except
  `localWorkspace.pathForDroppedFile`, which uses `webUtils.getPathForFile` for drag-and-drop paths.
- **Renderer** (`src/renderer`, Vite + React 19) — the trusted shell UI. Packaged, it is served from
  the custom `lattice://app/` scheme with a locked CSP (`src/main/protocol.ts`: `connect-src 'none'`,
  `worker-src 'self'` only for the pdf.js worker); in dev it loads `LATTICE_DEV_SERVER_URL`.
  `will-navigate` outside the trusted shell origin and every `window.open` are blocked.

`src/shared` is the contract layer imported by all three: `contracts.ts` holds the `IPC` channel-name
map plus every request/response type, and pure logic lives here so it is testable without Electron
(`lattice-search`, `zoom`, `source-capture`, `tab-order`, `entry-names`, `note-title`, `coach-board`
for the `.coach` envelope, `coach-canvas` for JSON Canvas boards).

### Adding an IPC surface

Touch four files in order: `src/shared/contracts.ts` (channel name + types) → `src/main/ipc.ts`
(handler with a zod schema validating the renderer payload) → `src/preload/index.ts` (bridge method)
→ renderer call site. `registerIpc` registers handlers per window; every invoke is rejected unless
the sender is that window's main frame at a trusted shell origin. Renderer input is untrusted: every
path/URL/ID is validated in main. The renderer submits stable IDs and desktop-relative paths, never
absolute paths — canonical path resolution and external dispatch (Obsidian/Explorer handoff) stay in
main (`docs/decisions/0012-stable-id-obsidian-handoff.md`), and errors returned to the renderer must
not carry absolute paths either.

Main → renderer pushes are `browser:state` (tab snapshots), `browser:link-action`, and
`shell:command`: global shortcuts (`Ctrl+K/L/T/W`, `Alt+1..8`, zoom, focus) are intercepted in
`BrowserRuntime`'s `before-input-event` handler so they keep working while a native website has focus.

### Websites and profiles

`BrowserRuntime` (`src/main/browser/browser-runtime.ts`) owns native `WebContentsView` tabs with
sandbox/contextIsolation on and no preload, no Node, no downloads, no popups, no device permissions.
`src/main/policies/navigation.ts` restricts navigation to HTTPS (plus `about:blank` and loopback
HTTP); `policies/bounds.ts` constrains the view rectangle the renderer requests. Background tabs
defer loading until first activation. Website previews for canvas cards come from throwaway
off-screen views (`captureUrlPreview`) — never an iframe in the shell.

`ProfileRuntime` (`src/main/profiles`) holds one `BrowserRuntime` per website profile, each on its own
`persist:` partition so cookies, storage, cache, and tabs stay isolated (max 8; the primary profile
keeps the `legacy` partition). Renderer shell state is likewise profile-scoped: it lives in the shell
partition's `localStorage` under versioned keys (`lattice.session.v1`, `lattice.settings.v2`,
`lattice.workspace.v1`, `lattice.focus.v1`, `coach.dashboard.v1`, `coach.open-file-tabs.v1`, …)
suffixed `.profile.<id>` by `profile-shell-model.ts` (the primary profile falls back to the bare key).
Bump the version suffix when a stored shape changes and keep the `parse*` model function tolerant
of the old shape.

### Local files

`VaultService` (`src/main/vault/vault-service.ts`) fronts the vault modules and holds the single
canonical connected-root path. Layout inside the connected folder:

- `Saved Links/<Desktop>/*.md` — captured pages with YAML frontmatter; reading state lives there.
- `Lattice Pages/**/*.canvas` — "spatial pages" (ADR 0013, `lattice` extension object;
  `canvas-page.ts`, rendered by `src/renderer/canvas-workspace.tsx`).
- `Desktops/<name>-<ID>/{Inbox,Notes,Files,Planner}/` — the per-desktop workspace behind Files &
  Inbox (`local-workspace.ts`). Folder names survive desktop renames; area roles are mapped in
  `.coach/workspace.json`.
- `<Board>.assets/` beside a Files & Inbox `.canvas` board — copies of pasted, dropped, or fetched
  files (ADR 0034, `coach` extension object; `src/shared/coach-canvas.ts` + `canvas-assets.ts`,
  rendered by `src/renderer/workspace-canvas.tsx`). Despite the similar names this is a different
  format from Lattice Pages, and boards under `Desktops/` are invisible to the Lattice Pages index.
- `.coach/workspace.json` (desktop ↔ folder map, archived desktops) and `.coach/history/` (gzipped
  automatic revisions, pruned; named snapshots `*.pin.json.gz`, never pruned).
- `.lattice-trash/` — same-vault atomic rename target for removed saved links and pages; the
  one-click restore token is process-local and lasts 10 seconds.
- `.coach` files are JSON `{ version: 1, kind, ... }`: `document` and `board` get structured editors
  (Planner is a board with a calendar default view); unknown valid kinds fall back to raw JSON.

Write invariants (`atomic-note.ts`, `local-workspace.ts`, `workspace-paste.ts`): new files are
created exclusively and never overwrite (hard link / `O_EXCL` / `COPYFILE_EXCL`; a taken name gets
the lowest free ` N` suffix); edits go temp+rename with an expected-revision check that rejects
external changes; rename, paste, and cut never replace an occupant; every path passes
`assertPathWithinRoot` plus symlink/junction/hidden-segment rejection; workspace mutations are
serialized per root through `mutateWorkspace`. Saved-link edits are frontmatter-only and preserve
body, path, and filename. `reference-index.ts` builds the read-only backlink/broken-reference index
and never repairs anything.

Data-format and behavior invariants are recorded as ADRs in `docs/decisions/` — read the relevant one
before changing a file format, a lifecycle rule, or a trust boundary (0024/0026/0028/0031/0033/0034
cover the Files & Inbox workspace). `docs/unresolved-risks.md` lists what is deliberately not built.

### Renderer

`src/renderer/lattice-app.tsx` is the shell composition root (large by design); feature surfaces are
`*-surface.tsx` and their logic lives in sibling pure `*-model.ts` modules — put testable behavior in
the model, not the component. Files & Inbox is `workspace-studio.tsx` (imported as
`LocalFilesSurface`); `workspace-document.tsx` routes an open tab to the Markdown editor, the
`.coach` board, the canvas board, or the read-only image/PDF viewer (`workspace-viewers.tsx`, pdf.js
loaded lazily in `workspace-pdf.tsx`). Markdown renders as React elements, never injected HTML, and
remote images are never fetched into the shell. `Surface` (`focus-model.ts`) names the left-nav
destinations; `surface-tabs-model.ts` maps them onto the per-desktop top tab strip shared with
browser tabs.

## Testing

Vitest, `environment: "node"`, tests colocated as `*.test.ts(x)` next to their source. Vault tests
run against real `mkdtemp` folders; component tests use `renderToStaticMarkup` rather than a DOM
environment. Main-process behavior that cannot be unit tested is covered by the in-process Electron
smoke harness (`src/main/smoke.ts` with `workspace-studio-smoke.ts` and `workspace-vision-smoke.ts`,
entered via `--phase9-smoke` — older `--phaseN-smoke` flags run the same gate — or
`--new-tab-reactivation-smoke`), whose JSON evidence the `smoke:*` scripts assert against and publish
under `artifacts/` (mostly gitignored). The smoke gates find UI by CSS class names and button labels,
so renaming shell controls can break the packaged gate without failing any unit test. Packaged
evidence is bound to a source manifest hash (`scripts/source-manifest.mjs`), so `dist/` must be
rebuilt from the checked-out source before packaging.

## Conventions

Biome formats and lints (2-space indent, 100 cols, **CRLF**, organize-imports on); the root
`biome check .` also covers `website/`. TypeScript is `strict` with `noUncheckedIndexedAccess`. Run
`pnpm run check` before committing.

## Website

`website/frontend` is a standalone Vite + React marketing site deployed from that directory on
Vercel (`vercel.json`). It has its own `package.json` (`pnpm install --ignore-workspace`, `pnpm dev`,
`pnpm build`) and sits outside the root `tsc`/`vitest` gates. `website/backend` is an empty
placeholder.

## Workflow (from AGENTS.md)

- Work in implementation mode unless planning/diagnosis/review is explicitly requested; complete
  queued phases and tasks sequentially.
- Commit after a phase or task passes its gates, then continue to the next defined task without
  asking for routine confirmation. Stop only when the next scope needs a material product choice,
  new authority, or cannot pass its gates safely.
- Never commit incomplete or failing work — document the blocker and stop instead.
- Keep each commit scoped to its task and preserve unrelated user changes.
