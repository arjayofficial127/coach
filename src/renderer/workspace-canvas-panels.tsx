import { useEffect, useRef, useState } from "react";
import {
  CANVAS_COLOR_PRESETS,
  type CoachCanvas,
  type CoachCanvasEdge,
  type CoachCanvasNode,
  type CoachCanvasNodeMeta,
  canvasLayerSummary,
  canvasNodeKind,
  canvasNodeTitle,
  colorValue,
  isNodeLocked,
  type ZOrderCommand,
} from "../shared/coach-canvas";
import type { WorkspaceDirectoryEntry } from "../shared/contracts";
import { Icon, type IconName } from "./icon";
import { workspaceEntryTitle } from "./local-workspace-model";
import type { CanvasTool } from "./workspace-canvas";
import { type AlignCommand, formatZoom } from "./workspace-canvas-model";

const KIND_ICONS: Record<string, IconName> = {
  text: "text",
  image: "image",
  pdf: "papers",
  note: "file",
  file: "file",
  link: "globe",
  group: "frame",
};

export function kindIcon(kind: string): IconName {
  return KIND_ICONS[kind] ?? "file";
}

function useDismiss(
  open: boolean,
  close: () => void,
  container: React.RefObject<HTMLElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, close, container]);
}

export function CanvasToolbar({
  tool,
  onTool,
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onFit,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  layersOpen,
  onToggleLayers,
  onAddFiles,
  onAddText,
  onAddLink,
  onAddReference,
  onAddFrame,
  entries,
  disabled,
}: {
  tool: CanvasTool;
  onTool: (tool: CanvasTool) => void;
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onZoomReset: () => void;
  onFit: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  layersOpen: boolean;
  onToggleLayers: () => void;
  onAddFiles: () => void;
  onAddText: () => void;
  onAddLink: (url: string) => void;
  onAddReference: (entry: WorkspaceDirectoryEntry) => void;
  onAddFrame: () => void;
  entries: readonly WorkspaceDirectoryEntry[];
  disabled: boolean;
}) {
  const [menu, setMenu] = useState<"none" | "add" | "link" | "reference">("none");
  const [url, setUrl] = useState("");
  const [query, setQuery] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const close = () => setMenu("none");
  useDismiss(menu !== "none", close, container);
  const tools: { id: CanvasTool; icon: IconName; label: string; key: string }[] = [
    { id: "select", icon: "cursor", label: "Select", key: "V" },
    { id: "hand", icon: "hand", label: "Pan", key: "H" },
    { id: "text", icon: "text", label: "Text", key: "T" },
    { id: "frame", icon: "frame", label: "Frame", key: "F" },
  ];
  const files = entries.filter(
    (entry) =>
      entry.kind === "file" &&
      (!query.trim() ||
        entry.relativePath.toLowerCase().includes(query.trim().toLowerCase()) ||
        workspaceEntryTitle(entry).toLowerCase().includes(query.trim().toLowerCase())),
  );
  return (
    <div className="cv-toolbar" ref={container} data-canvas-toolbar>
      <fieldset className="cv-tool-group" aria-label="Tools" disabled={disabled}>
        {tools.map((item) => (
          <button
            type="button"
            key={item.id}
            aria-pressed={tool === item.id}
            aria-label={`${item.label} (${item.key})`}
            title={`${item.label} (${item.key})`}
            onClick={() => onTool(item.id)}
          >
            <Icon name={item.icon} />
          </button>
        ))}
      </fieldset>
      <fieldset className="cv-tool-group" aria-label="Add to board" disabled={disabled}>
        <button
          type="button"
          className="cv-add-button"
          aria-expanded={menu === "add"}
          onClick={() => setMenu(menu === "add" ? "none" : "add")}
        >
          <Icon name="plus" /> Add
          <Icon name="chevron-down" />
        </button>
      </fieldset>
      <fieldset className="cv-tool-group" aria-label="History" disabled={disabled}>
        <button
          type="button"
          aria-label="Undo (Ctrl+Z)"
          title="Undo (Ctrl+Z)"
          disabled={!canUndo}
          onClick={onUndo}
        >
          <Icon name="undo" />
        </button>
        <button
          type="button"
          aria-label="Redo (Ctrl+Y)"
          title="Redo (Ctrl+Y)"
          disabled={!canRedo}
          onClick={onRedo}
        >
          <Icon name="redo" />
        </button>
      </fieldset>
      <fieldset className="cv-tool-group" aria-label="Zoom">
        <button
          type="button"
          aria-label="Zoom out (Ctrl+-)"
          title="Zoom out (Ctrl+-)"
          onClick={onZoomOut}
        >
          <Icon name="minus" />
        </button>
        <button
          type="button"
          className="cv-zoom-value"
          title="Reset to 100% (Ctrl+0)"
          onClick={onZoomReset}
        >
          {formatZoom(zoom)}
        </button>
        <button
          type="button"
          aria-label="Zoom in (Ctrl+=)"
          title="Zoom in (Ctrl+=)"
          onClick={onZoomIn}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          aria-label="Fit everything (Ctrl+1)"
          title="Fit everything (Ctrl+1)"
          onClick={onFit}
        >
          <Icon name="fit" />
        </button>
      </fieldset>
      <fieldset className="cv-tool-group" aria-label="Panels">
        <button
          type="button"
          aria-pressed={layersOpen}
          aria-label="Layers and details"
          title="Layers and details"
          onClick={onToggleLayers}
        >
          <Icon name="layers" />
        </button>
      </fieldset>
      {menu === "add" && (
        <div className="cv-menu" role="menu" aria-label="Add to board">
          <button type="button" role="menuitem" onClick={() => (close(), onAddFiles())}>
            <Icon name="image" /> Images, PDFs, or files from this computer…
          </button>
          <button type="button" role="menuitem" onClick={() => (close(), onAddText())}>
            <Icon name="text" /> Text
          </button>
          <button type="button" role="menuitem" onClick={() => setMenu("link")}>
            <Icon name="globe" /> Website or image address…
          </button>
          <button type="button" role="menuitem" onClick={() => setMenu("reference")}>
            <Icon name="folder" /> Reference a file from this desktop…
          </button>
          <button type="button" role="menuitem" onClick={() => (close(), onAddFrame())}>
            <Icon name="frame" /> Frame
          </button>
          <small>Or paste anything with Ctrl+V, or drop files onto the board.</small>
        </div>
      )}
      {menu === "link" && (
        <form
          className="cv-menu cv-menu-form"
          onSubmit={(event) => {
            event.preventDefault();
            const value = url.trim();
            if (!value) return;
            onAddLink(/^https?:\/\//i.test(value) ? value : `https://${value}`);
            setUrl("");
            close();
          }}
        >
          <label>
            Web address
            <input
              // biome-ignore lint/a11y/noAutofocus: the form opens from an explicit menu choice.
              autoFocus
              value={url}
              placeholder="https://…"
              onChange={(event) => setUrl(event.target.value)}
            />
          </label>
          <small>
            Pages become a card with a captured preview; image addresses are saved beside the board.
          </small>
          <div>
            <button type="submit" className="primary-action" disabled={!url.trim()}>
              Add
            </button>
            <button type="button" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {menu === "reference" && (
        <div className="cv-menu cv-menu-picker" role="dialog" aria-label="Reference a file">
          <label>
            Find a file in this desktop
            <input
              // biome-ignore lint/a11y/noAutofocus: the picker opens from an explicit menu choice.
              autoFocus
              value={query}
              placeholder="Search by name or folder…"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div className="cv-picker-list">
            {files.slice(0, 60).map((entry) => (
              <button
                type="button"
                key={entry.id}
                onClick={() => {
                  onAddReference(entry);
                  close();
                }}
              >
                <Icon name={kindIcon(entry.fileType === "coach" ? "note" : entry.fileType)} />
                <span>
                  <strong>{workspaceEntryTitle(entry)}</strong>
                  <small>{entry.relativePath}</small>
                </span>
              </button>
            ))}
            {!files.length && <small>No matching files in the index.</small>}
          </div>
          <small>Referenced files stay where they are; nothing is copied.</small>
        </div>
      )}
    </div>
  );
}

function NumberField({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(Math.round(value)));
  useEffect(() => setDraft(String(Math.round(value))), [value]);
  const commit = () => {
    const next = Number(draft);
    if (Number.isFinite(next) && Math.round(next) !== Math.round(value)) onCommit(Math.round(next));
    else setDraft(String(Math.round(value)));
  };
  return (
    <label className="cv-field">
      <span>{label}</span>
      <input
        value={draft}
        inputMode="numeric"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          }
        }}
      />
    </label>
  );
}

export function CanvasInspector({
  document,
  nodes,
  edge,
  naturalSizes,
  onUpdateNode,
  onUpdateMeta,
  onUpdateEdge,
  onColor,
  onAlign,
  onOrder,
  onLayer,
  onResetSize,
  onDelete,
  onDuplicate,
  onCapture,
  onOpenUrl,
  onFit,
}: {
  document: CoachCanvas;
  nodes: CoachCanvasNode[];
  edge: CoachCanvasEdge | null;
  naturalSizes: Record<string, { width: number; height: number }>;
  onUpdateNode: (id: string, patch: Record<string, unknown>) => void;
  onUpdateMeta: (patch: Partial<CoachCanvasNodeMeta>) => void;
  onUpdateEdge: (id: string, patch: Partial<CoachCanvasEdge>) => void;
  onColor: (color: string | undefined) => void;
  onAlign: (command: AlignCommand) => void;
  onOrder: (command: ZOrderCommand) => void;
  onLayer: (layerId: string) => void;
  onResetSize: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onCapture: (id: string, url: string) => void;
  onOpenUrl: (url: string) => void;
  onFit: () => void;
}) {
  const single = nodes.length === 1 ? nodes[0] : null;
  const kind = single ? canvasNodeKind(single) : null;
  const currentColor = single?.color ?? edge?.color;
  const locked = nodes.length > 0 && nodes.every((node) => node.coach?.locked);
  const canReset = nodes.some((node) => node.coach?.natural || naturalSizes[node.id]);
  const opacity = single?.coach?.opacity ?? 1;
  const [custom, setCustom] = useState("");
  return (
    <section className="cv-panel cv-inspector" aria-label="Selection details">
      <header>
        <strong>
          {edge && !nodes.length
            ? "Connection"
            : single
              ? canvasNodeTitle(single)
              : `${nodes.length} items`}
        </strong>
        {single && <small>{kind}</small>}
      </header>
      {edge && !nodes.length && (
        <div className="cv-panel-body">
          <label className="cv-field cv-field-wide">
            <span>Label</span>
            <input
              value={edge.label ?? ""}
              maxLength={200}
              onChange={(event) => onUpdateEdge(edge.id, { label: event.target.value })}
            />
          </label>
          <div className="cv-row">
            <label className="cv-field">
              <span>Arrow</span>
              <select
                value={`${edge.fromEnd ?? "none"}-${edge.toEnd ?? "arrow"}`}
                onChange={(event) => {
                  const [fromEnd, toEnd] = event.target.value.split("-") as [
                    "none" | "arrow",
                    "none" | "arrow",
                  ];
                  onUpdateEdge(edge.id, { fromEnd, toEnd });
                }}
              >
                <option value="none-arrow">To end</option>
                <option value="arrow-none">From start</option>
                <option value="arrow-arrow">Both ends</option>
                <option value="none-none">No arrow</option>
              </select>
            </label>
          </div>
        </div>
      )}
      {single && (
        <div className="cv-panel-body">
          {single.type === "link" && (
            <>
              <label className="cv-field cv-field-wide">
                <span>Title</span>
                <input
                  value={single.coach?.title ?? ""}
                  maxLength={300}
                  onChange={(event) => onUpdateMeta({ title: event.target.value })}
                />
              </label>
              <label className="cv-field cv-field-wide">
                <span>Address</span>
                <input
                  value={single.url}
                  maxLength={2048}
                  onChange={(event) => onUpdateNode(single.id, { url: event.target.value })}
                />
              </label>
              <div className="cv-row">
                <button type="button" onClick={() => onOpenUrl(single.url)}>
                  <Icon name="globe" /> Open
                </button>
                <button type="button" onClick={() => onCapture(single.id, single.url)}>
                  <Icon name="camera" /> Capture preview
                </button>
              </div>
            </>
          )}
          {single.type === "group" && (
            <label className="cv-field cv-field-wide">
              <span>Label</span>
              <input
                value={single.label ?? ""}
                maxLength={300}
                onChange={(event) => onUpdateNode(single.id, { label: event.target.value })}
              />
            </label>
          )}
          {single.type === "file" && (
            <p className="cv-path" title={single.file}>
              {single.file}
            </p>
          )}
          <div className="cv-row cv-row-4">
            <NumberField
              label="X"
              value={single.x}
              onCommit={(x) => onUpdateNode(single.id, { x })}
            />
            <NumberField
              label="Y"
              value={single.y}
              onCommit={(y) => onUpdateNode(single.id, { y })}
            />
            <NumberField
              label="W"
              value={single.width}
              onCommit={(width) => onUpdateNode(single.id, { width: Math.max(24, width) })}
            />
            <NumberField
              label="H"
              value={single.height}
              onCommit={(height) => onUpdateNode(single.id, { height: Math.max(24, height) })}
            />
          </div>
          {kind === "pdf" && (
            <NumberField
              label="Page"
              value={single.coach?.page ?? 1}
              onCommit={(page) => onUpdateMeta({ page: Math.max(1, page) })}
            />
          )}
        </div>
      )}
      {nodes.length > 0 && (
        <div className="cv-panel-body">
          <label className="cv-field cv-field-wide">
            <span>Opacity {Math.round(opacity * 100)}%</span>
            <input
              type="range"
              min={10}
              max={100}
              value={Math.round(opacity * 100)}
              onChange={(event) => onUpdateMeta({ opacity: Number(event.target.value) / 100 })}
            />
          </label>
          <label className="cv-field cv-field-wide">
            <span>Layer</span>
            <select
              value={single?.coach?.layer ?? nodes[0]?.coach?.layer ?? ""}
              onChange={(event) => onLayer(event.target.value)}
            >
              {document.coach.layers.map((layer) => (
                <option key={layer.id} value={layer.id}>
                  {layer.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="cv-panel-body">
        <span className="cv-field-label">Color</span>
        <fieldset className="cv-swatches">
          <legend className="sr-only">Color</legend>
          <button
            type="button"
            className="cv-swatch cv-swatch-none"
            aria-label="No color"
            aria-pressed={!currentColor}
            onClick={() => onColor(undefined)}
          />
          {CANVAS_COLOR_PRESETS.map((preset) => (
            <button
              type="button"
              key={preset.value}
              className="cv-swatch"
              aria-label={preset.label}
              aria-pressed={currentColor === preset.value}
              style={{ background: preset.hex }}
              onClick={() => onColor(preset.value)}
            />
          ))}
          <input
            className="cv-swatch-custom"
            aria-label="Custom color"
            placeholder="#hex"
            value={
              custom ||
              (currentColor &&
              colorValue(currentColor) &&
              !CANVAS_COLOR_PRESETS.some((preset) => preset.value === currentColor)
                ? currentColor
                : "")
            }
            maxLength={9}
            onChange={(event) => setCustom(event.target.value)}
            onBlur={() => {
              if (custom && colorValue(custom)) onColor(custom);
              setCustom("");
            }}
          />
        </fieldset>
      </div>
      {nodes.length > 1 && (
        <div className="cv-panel-body">
          <span className="cv-field-label">Align</span>
          <div className="cv-row cv-align">
            {(
              [
                ["left", "Left"],
                ["center", "Center"],
                ["right", "Right"],
                ["top", "Top"],
                ["middle", "Middle"],
                ["bottom", "Bottom"],
              ] as [AlignCommand, string][]
            ).map(([command, label]) => (
              <button type="button" key={command} onClick={() => onAlign(command)}>
                {label}
              </button>
            ))}
            {nodes.length > 2 && (
              <>
                <button type="button" onClick={() => onAlign("distribute-horizontal")}>
                  Spread ↔
                </button>
                <button type="button" onClick={() => onAlign("distribute-vertical")}>
                  Spread ↕
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {nodes.length > 0 && (
        <div className="cv-panel-body cv-actions">
          <div className="cv-row">
            <button type="button" title="Bring forward (Ctrl+])" onClick={() => onOrder("forward")}>
              <Icon name="arrow-up" /> Forward
            </button>
            <button
              type="button"
              title="Send backward (Ctrl+[)"
              onClick={() => onOrder("backward")}
            >
              <Icon name="arrow-down" /> Backward
            </button>
            <button type="button" title="Bring to front" onClick={() => onOrder("front")}>
              Front
            </button>
            <button type="button" title="Send to back" onClick={() => onOrder("back")}>
              Back
            </button>
          </div>
          <div className="cv-row">
            <button type="button" onClick={() => onUpdateMeta({ locked: !locked })}>
              <Icon name={locked ? "unlock" : "lock"} /> {locked ? "Unlock" : "Lock"}
            </button>
            <button type="button" onClick={onDuplicate}>
              <Icon name="papers" /> Duplicate
            </button>
            {canReset && (
              <button type="button" onClick={onResetSize}>
                <Icon name="fit" /> Natural size
              </button>
            )}
            <button type="button" onClick={onFit}>
              <Icon name="search" /> Zoom to
            </button>
            <button type="button" className="cv-danger" onClick={onDelete}>
              <Icon name="trash" /> Remove
            </button>
          </div>
        </div>
      )}
      {edge && !nodes.length && (
        <div className="cv-panel-body cv-actions">
          <button type="button" className="cv-danger" onClick={onDelete}>
            <Icon name="trash" /> Remove connection
          </button>
        </div>
      )}
    </section>
  );
}

export function CanvasLayersPanel({
  document,
  activeLayerId,
  selection,
  onActiveLayer,
  onSelectNode,
  onAddLayer,
  onRenameLayer,
  onToggleVisible,
  onToggleLocked,
  onMoveLayer,
  onRemoveLayer,
  onClose,
}: {
  document: CoachCanvas;
  activeLayerId: string;
  selection: Set<string>;
  onActiveLayer: (id: string) => void;
  onSelectNode: (id: string, additive: boolean) => void;
  onAddLayer: () => void;
  onRenameLayer: (id: string, name: string) => void;
  onToggleVisible: (id: string) => void;
  onToggleLocked: (id: string) => void;
  onMoveLayer: (id: string, direction: "up" | "down") => void;
  onRemoveLayer: (id: string) => void;
  onClose: () => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const summary = canvasLayerSummary(document).reverse();
  return (
    <section className="cv-panel cv-layers" aria-label="Layers">
      <header>
        <strong>
          <Icon name="layers" /> Layers
        </strong>
        <span className="cv-row">
          <button type="button" aria-label="Add layer" title="Add layer" onClick={onAddLayer}>
            <Icon name="plus" />
          </button>
          <button type="button" aria-label="Close panels" title="Close panels" onClick={onClose}>
            <Icon name="close" />
          </button>
        </span>
      </header>
      <ul className="cv-layer-list">
        {summary.map(({ layer, nodes }, index) => {
          const active = layer.id === activeLayerId;
          const open = !collapsed.has(layer.id);
          return (
            <li
              key={layer.id}
              className="cv-layer"
              data-active={active ? "true" : undefined}
              data-hidden={layer.visible ? undefined : "true"}
            >
              <div className="cv-layer-row">
                <button
                  type="button"
                  className="cv-layer-toggle"
                  aria-label={open ? "Collapse layer" : "Expand layer"}
                  aria-expanded={open}
                  onClick={() =>
                    setCollapsed((current) => {
                      const next = new Set(current);
                      if (next.has(layer.id)) next.delete(layer.id);
                      else next.add(layer.id);
                      return next;
                    })
                  }
                >
                  <Icon name={open ? "chevron-down" : "arrow-right"} />
                </button>
                {renaming === layer.id ? (
                  <form
                    className="cv-layer-rename"
                    onSubmit={(event) => {
                      event.preventDefault();
                      onRenameLayer(layer.id, name);
                      setRenaming(null);
                    }}
                  >
                    <input
                      // biome-ignore lint/a11y/noAutofocus: renaming starts from an explicit double-click.
                      autoFocus
                      value={name}
                      maxLength={80}
                      aria-label="Layer name"
                      onChange={(event) => setName(event.target.value)}
                      onBlur={() => {
                        onRenameLayer(layer.id, name);
                        setRenaming(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setRenaming(null);
                      }}
                    />
                  </form>
                ) : (
                  <button
                    type="button"
                    className="cv-layer-name"
                    aria-current={active ? "true" : undefined}
                    title="Click to make this the layer new items join; double-click to rename"
                    onClick={() => onActiveLayer(layer.id)}
                    onDoubleClick={() => {
                      setName(layer.name);
                      setRenaming(layer.id);
                    }}
                  >
                    {layer.name}
                    <small>{nodes.length}</small>
                  </button>
                )}
                <button
                  type="button"
                  aria-label={layer.visible ? "Hide layer" : "Show layer"}
                  aria-pressed={!layer.visible}
                  title={layer.visible ? "Hide layer" : "Show layer"}
                  onClick={() => onToggleVisible(layer.id)}
                >
                  <Icon name={layer.visible ? "eye" : "eye-off"} />
                </button>
                <button
                  type="button"
                  aria-label={layer.locked ? "Unlock layer" : "Lock layer"}
                  aria-pressed={layer.locked}
                  title={layer.locked ? "Unlock layer" : "Lock layer"}
                  onClick={() => onToggleLocked(layer.id)}
                >
                  <Icon name={layer.locked ? "lock" : "unlock"} />
                </button>
                <button
                  type="button"
                  aria-label="Move layer up"
                  title="Move layer up"
                  disabled={index === 0}
                  onClick={() => onMoveLayer(layer.id, "up")}
                >
                  <Icon name="arrow-up" />
                </button>
                <button
                  type="button"
                  aria-label="Move layer down"
                  title="Move layer down"
                  disabled={index === summary.length - 1}
                  onClick={() => onMoveLayer(layer.id, "down")}
                >
                  <Icon name="arrow-down" />
                </button>
                <button
                  type="button"
                  aria-label="Remove layer"
                  title={
                    summary.length > 1
                      ? "Remove layer (its items move to the layer below)"
                      : "The last layer stays"
                  }
                  disabled={summary.length <= 1}
                  onClick={() => onRemoveLayer(layer.id)}
                >
                  <Icon name="trash" />
                </button>
              </div>
              {open && nodes.length > 0 && (
                <ul className="cv-layer-nodes">
                  {[...nodes].reverse().map((node) => (
                    <li key={node.id}>
                      <button
                        type="button"
                        aria-pressed={selection.has(node.id)}
                        data-locked={isNodeLocked(document, node) ? "true" : undefined}
                        onClick={(event) => onSelectNode(node.id, event.shiftKey)}
                      >
                        <Icon name={kindIcon(canvasNodeKind(node))} />
                        <span>{canvasNodeTitle(node)}</span>
                        {node.coach?.locked && <Icon name="lock" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {open && !nodes.length && <small className="cv-layer-empty">Empty</small>}
            </li>
          );
        })}
      </ul>
      <footer>
        <small>New items join the highlighted layer. Hidden layers stay in the file.</small>
      </footer>
    </section>
  );
}
