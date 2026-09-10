# ADR 0034: Canvas boards as JSON Canvas files, with viewable images and PDFs

Status: Accepted for Phase 18
Date: 2026-09-10

## Context

Files & Inbox could create notes, text files, and `.coach` objects, and paste any file from
Explorer, but an image or PDF that landed there was inert: listed, never shown. Designers,
editors and learners also asked for an infinite board where images, PDFs, text, and websites can
be arranged freely, with layers and a history of the board itself. The existing `Lattice Pages`
canvases (ADR 0013) are a separate, page-oriented surface with their own index; they are not the
right home for a free-form board that lives beside ordinary files in a desktop.

## Decision

- **Boards are JSON Canvas 1.0 files** (`.canvas`) created and edited inside Files & Inbox. The
  public shape is kept: `nodes` of type `text`, `file`, `link` and `group`, plus `edges`. Obsidian
  and other readers open the same file. Everything Coach adds lives in a `coach` extension object:
  a top-level `{ version, kind: "canvas", layers, viewport }` and a per-node
  `{ layer, locked, opacity, kind, page, natural, source, title, snapshot }`.
- **Layers are ordering.** Nodes are serialized in draw order (layer order first, array order
  within a layer), so other readers stack items the way Coach shows them. Hidden and locked layers
  are Coach-only; readers that ignore the extension still see every node.
- **Files placed on a board are copied beside it.** A board `Files/Moodboard.canvas` keeps its
  copies in `Files/Moodboard.assets/`. Pasted clipboard images, dropped files, files chosen in the
  OS picker, captured website previews and images fetched from an HTTPS address all land there
  under numbered names; nothing is ever replaced (`O_EXCL` / `COPYFILE_EXCL`). A file that already
  exists in the workspace can instead be **referenced** from the tree or the picker; references
  are vault-relative paths (`Desktops/<folder>/...`) the way Obsidian stores them.
- **Provenance is recorded so broken links can be repaired.** A file node remembers the basename,
  the absolute location it was copied from, the web address it was fetched from, and when. A
  missing file shows a dashed card that offers same-name candidates from the desktop index,
  "copy again from where it was added", or a fresh file picker. Coach never rewrites a reference
  on its own.
- **Websites become cards with a captured preview.** Adding an HTTPS address creates a `link`
  node; the main process loads the page in a throwaway isolated `WebContentsView` parked
  off-screen (same partition and session policies as tabs, never in the tab list), captures a PNG,
  and stores it as an asset the card displays. No iframe or webview is ever created in the trusted
  shell. **Open** goes to the browser.
- **Images and PDFs are viewable files.** Directory listings mark them `image` / `pdf`, opening
  one returns an identity-only document and the bytes travel through a new `readAsset` IPC as a
  data URL, which the shell CSP already permits. Saves against viewable files are refused. PDFs
  are rasterised in the renderer with pdf.js, loaded lazily on first use, and parsed in a worker
  served from the shell's own origin: the packaged CSP now allows `worker-src 'self'` (remote,
  blob and data workers stay blocked) and the `lattice://` handler labels `.mjs` bundles as
  JavaScript so `nosniff` accepts them. Other file types stay listed but inert, exactly as before.
- **Board history has two layers.** Every autosave still produces a pruned automatic revision.
  A user can also name a **snapshot**; it is stored in the same `.coach/history` folder with a
  `.pin.json.gz` suffix, is never pruned, and is capped at 40 per file with a hard error rather
  than a silent deletion. Snapshots work for every editable file type, not only boards. Undo and
  redo inside the board are session-local and separate from disk history.
- **Filesystem authority stays in main.** The renderer submits desktop IDs, desktop-relative or
  vault-relative paths, clipboard bytes, dropped-file paths resolved by the preload bridge, and
  HTTPS addresses. Main validates each: containment in the connected folder, no hidden segments,
  no symlinks, extension allow-lists for bytes and fetched assets, 32 MB served / 256 MB copied
  caps, and a streaming byte cap on downloads.

## Consequences

- A board is portable and readable outside Coach at the standard JSON Canvas layer; layers and
  snapshots are Coach conveniences that degrade gracefully.
- Renaming a board does not move its `.assets` folder; the folder keeps working because nodes
  store vault-relative paths, and the next added file creates a new sibling folder. Moving assets
  by hand is repaired through the missing-file card.
- `.canvas` boards inside `Desktops/` carry no `lattice` metadata and are therefore invisible to
  the `Lattice Pages` index, which only lists canvases it created.
- The dev browser preview keeps pasted images in memory and reports file paths and web addresses
  as unavailable, so the editor can be exercised without Electron.

## Verification

Unit tests cover the format (lenient parse of plain Obsidian boards, refusal of malformed nodes,
draw-order round trips, layers, connections, frames), the geometry model (anchored zoom, fit,
resize handles with aspect lock, hit testing with locks and hidden layers, snapping, alignment,
history bounds, paste classification, placement), the asset broker (numbered copies that never
replace, clipboard bytes, fetched images through an injected fetcher, containment and extension
refusals), viewable listings, canvas save validation, and pinned snapshots surviving automatic
saves.
