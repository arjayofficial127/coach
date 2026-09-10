import {
  boundsContain,
  boundsIntersect,
  type CanvasBounds,
  type CanvasSide,
  type CoachCanvas,
  type CoachCanvasKind,
  type CoachCanvasNode,
  isImageName,
  isNodeLocked,
  isNodeVisible,
  nodesInDrawOrder,
  unionBounds,
} from "../shared/coach-canvas";

export interface CanvasViewport {
  /** World coordinate shown at the stage's top-left corner. */
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasPoint {
  x: number;
  y: number;
}

export interface CanvasSize {
  width: number;
  height: number;
}

export const MIN_CANVAS_ZOOM = 0.05;
export const MAX_CANVAS_ZOOM = 8;
export const ZOOM_STEPS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];
export const MIN_NODE_SIZE = 24;
export const SNAP_THRESHOLD_PX = 6;
export const DEFAULT_VIEWPORT: CanvasViewport = { x: -80, y: -80, zoom: 1 };

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_CANVAS_ZOOM, Math.max(MIN_CANVAS_ZOOM, zoom));
}

export function screenToWorld(viewport: CanvasViewport, point: CanvasPoint): CanvasPoint {
  return { x: viewport.x + point.x / viewport.zoom, y: viewport.y + point.y / viewport.zoom };
}

export function worldToScreen(viewport: CanvasViewport, point: CanvasPoint): CanvasPoint {
  return { x: (point.x - viewport.x) * viewport.zoom, y: (point.y - viewport.y) * viewport.zoom };
}

/** Changes zoom while the world point under `anchor` (a stage pixel) stays put. */
export function zoomAround(
  viewport: CanvasViewport,
  anchor: CanvasPoint,
  nextZoom: number,
): CanvasViewport {
  const zoom = clampZoom(nextZoom);
  const world = screenToWorld(viewport, anchor);
  return { x: world.x - anchor.x / zoom, y: world.y - anchor.y / zoom, zoom };
}

export function zoomStep(viewport: CanvasViewport, anchor: CanvasPoint, direction: 1 | -1) {
  const current = viewport.zoom;
  const next =
    direction > 0
      ? (ZOOM_STEPS.find((step) => step > current + 0.001) ?? MAX_CANVAS_ZOOM)
      : ([...ZOOM_STEPS].reverse().find((step) => step < current - 0.001) ?? MIN_CANVAS_ZOOM);
  return zoomAround(viewport, anchor, next);
}

export function panBy(viewport: CanvasViewport, dx: number, dy: number): CanvasViewport {
  return { ...viewport, x: viewport.x - dx / viewport.zoom, y: viewport.y - dy / viewport.zoom };
}

/** Shows the whole of `bounds` centred in a stage of `size`, never zooming past `maxZoom`. */
export function fitViewport(
  bounds: CanvasBounds | null,
  size: CanvasSize,
  padding = 64,
  maxZoom = 1,
): CanvasViewport {
  if (!bounds || size.width <= 0 || size.height <= 0) return DEFAULT_VIEWPORT;
  const zoom = clampZoom(
    Math.min(
      maxZoom,
      (size.width - padding * 2) / Math.max(1, bounds.width),
      (size.height - padding * 2) / Math.max(1, bounds.height),
    ),
  );
  return {
    x: bounds.x + bounds.width / 2 - size.width / 2 / zoom,
    y: bounds.y + bounds.height / 2 - size.height / 2 / zoom,
    zoom,
  };
}

export function centerViewportOn(
  viewport: CanvasViewport,
  bounds: CanvasBounds,
  size: CanvasSize,
): CanvasViewport {
  return {
    ...viewport,
    x: bounds.x + bounds.width / 2 - size.width / 2 / viewport.zoom,
    y: bounds.y + bounds.height / 2 - size.height / 2 / viewport.zoom,
  };
}

export function visibleWorldRect(viewport: CanvasViewport, size: CanvasSize): CanvasBounds {
  return {
    x: viewport.x,
    y: viewport.y,
    width: size.width / viewport.zoom,
    height: size.height / viewport.zoom,
  };
}

export function viewportStorageKey(desktopId: string, relativePath: string): string {
  return `coach.canvas.viewport.v1:${desktopId}:${relativePath}`;
}

export function parseStoredViewport(value: string | null): CanvasViewport | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<CanvasViewport>;
    if (
      typeof parsed.x !== "number" ||
      typeof parsed.y !== "number" ||
      typeof parsed.zoom !== "number" ||
      !Number.isFinite(parsed.x) ||
      !Number.isFinite(parsed.y)
    )
      return null;
    return { x: parsed.x, y: parsed.y, zoom: clampZoom(parsed.zoom) };
  } catch {
    return null;
  }
}

export type ResizeHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const RESIZE_HANDLES: readonly ResizeHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function handlePoint(bounds: CanvasBounds, handle: ResizeHandle): CanvasPoint {
  const x = handle.includes("w")
    ? bounds.x
    : handle.includes("e")
      ? bounds.x + bounds.width
      : bounds.x + bounds.width / 2;
  const y = handle.includes("n")
    ? bounds.y
    : handle.includes("s")
      ? bounds.y + bounds.height
      : bounds.y + bounds.height / 2;
  return { x, y };
}

export interface ResizeOptions {
  keepAspect?: boolean;
  fromCenter?: boolean;
  minSize?: number;
}

/** Resizes by dragging one handle by a world-space delta. The opposite edge stays anchored. */
export function resizeBounds(
  original: CanvasBounds,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  options: ResizeOptions = {},
): CanvasBounds {
  const minSize = options.minSize ?? MIN_NODE_SIZE;
  let left = original.x;
  let top = original.y;
  let right = original.x + original.width;
  let bottom = original.y + original.height;
  const scaleX = options.fromCenter ? 2 : 1;
  const scaleY = options.fromCenter ? 2 : 1;
  if (handle.includes("w")) left += dx;
  if (handle.includes("e")) right += dx;
  if (handle.includes("n")) top += dy;
  if (handle.includes("s")) bottom += dy;
  let width = Math.max(minSize, right - left);
  let height = Math.max(minSize, bottom - top);
  if (options.keepAspect && original.width > 0 && original.height > 0) {
    const aspect = original.width / original.height;
    const horizontalOnly = handle === "e" || handle === "w";
    const verticalOnly = handle === "n" || handle === "s";
    if (horizontalOnly) height = width / aspect;
    else if (verticalOnly) width = height * aspect;
    else if (Math.abs(width - original.width) * aspect >= Math.abs(height - original.height))
      height = width / aspect;
    else width = height * aspect;
    width = Math.max(minSize, width);
    height = Math.max(minSize, height);
  }
  if (options.fromCenter) {
    const centerX = original.x + original.width / 2;
    const centerY = original.y + original.height / 2;
    const grownWidth = original.width + (width - original.width) * scaleX;
    const grownHeight = original.height + (height - original.height) * scaleY;
    return {
      x: centerX - grownWidth / 2,
      y: centerY - grownHeight / 2,
      width: Math.max(minSize, grownWidth),
      height: Math.max(minSize, grownHeight),
    };
  }
  const x = handle.includes("w") ? original.x + original.width - width : original.x;
  const y = handle.includes("n") ? original.y + original.height - height : original.y;
  return { x, y, width, height };
}

export interface HitOptions {
  includeLocked?: boolean;
  includeHidden?: boolean;
}

function pointInBounds(bounds: CanvasBounds, point: CanvasPoint): boolean {
  return (
    point.x >= bounds.x &&
    point.y >= bounds.y &&
    point.x <= bounds.x + bounds.width &&
    point.y <= bounds.y + bounds.height
  );
}

/** Topmost item under a world point. Frames only count when nothing sits on top of them. */
export function nodeAtPoint(
  document: CoachCanvas,
  point: CanvasPoint,
  options: HitOptions = {},
): CoachCanvasNode | null {
  const ordered = nodesInDrawOrder(document).reverse();
  const eligible = ordered.filter(
    (node) =>
      (options.includeHidden || isNodeVisible(document, node)) &&
      (options.includeLocked || !isNodeLocked(document, node)) &&
      pointInBounds(node, point),
  );
  return eligible.find((node) => node.type !== "group") ?? eligible[0] ?? null;
}

export function nodesInRect(
  document: CoachCanvas,
  rect: CanvasBounds,
  mode: "contain" | "intersect" = "intersect",
  options: HitOptions = {},
): CoachCanvasNode[] {
  return document.nodes.filter(
    (node) =>
      (options.includeHidden || isNodeVisible(document, node)) &&
      (options.includeLocked || !isNodeLocked(document, node)) &&
      (mode === "contain" ? boundsContain(rect, node) : boundsIntersect(rect, node)),
  );
}

export function normalizeRect(from: CanvasPoint, to: CanvasPoint): CanvasBounds {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  };
}

export interface SnapGuide {
  axis: "x" | "y";
  /** World coordinate of the guide line. */
  position: number;
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: SnapGuide[];
}

/**
 * Nudges a moving box so its edges or centre line up with nearby boxes. Threshold is given in
 * stage pixels, so snapping feels the same at any zoom.
 */
export function snapBounds(
  moving: CanvasBounds,
  others: readonly CanvasBounds[],
  zoom: number,
  thresholdPx = SNAP_THRESHOLD_PX,
): SnapResult {
  const threshold = thresholdPx / Math.max(zoom, 0.0001);
  const movingX = [moving.x, moving.x + moving.width / 2, moving.x + moving.width];
  const movingY = [moving.y, moving.y + moving.height / 2, moving.y + moving.height];
  let best: { dx: number; dy: number; guideX?: SnapGuide; guideY?: SnapGuide } = {
    dx: Number.POSITIVE_INFINITY,
    dy: Number.POSITIVE_INFINITY,
  };
  for (const other of others) {
    const otherX = [other.x, other.x + other.width / 2, other.x + other.width];
    const otherY = [other.y, other.y + other.height / 2, other.y + other.height];
    for (const candidate of otherX) {
      for (const own of movingX) {
        const delta = candidate - own;
        if (Math.abs(delta) <= threshold && Math.abs(delta) < Math.abs(best.dx)) {
          best = {
            ...best,
            dx: delta,
            guideX: {
              axis: "x",
              position: candidate,
              from: Math.min(moving.y, other.y),
              to: Math.max(moving.y + moving.height, other.y + other.height),
            },
          };
        }
      }
    }
    for (const candidate of otherY) {
      for (const own of movingY) {
        const delta = candidate - own;
        if (Math.abs(delta) <= threshold && Math.abs(delta) < Math.abs(best.dy)) {
          best = {
            ...best,
            dy: delta,
            guideY: {
              axis: "y",
              position: candidate,
              from: Math.min(moving.x, other.x),
              to: Math.max(moving.x + moving.width, other.x + other.width),
            },
          };
        }
      }
    }
  }
  const dx = Number.isFinite(best.dx) ? best.dx : 0;
  const dy = Number.isFinite(best.dy) ? best.dy : 0;
  const guides = [best.guideX, best.guideY].filter((guide): guide is SnapGuide => Boolean(guide));
  return { dx, dy, guides };
}

export type AlignCommand =
  | "left"
  | "center"
  | "right"
  | "top"
  | "middle"
  | "bottom"
  | "distribute-horizontal"
  | "distribute-vertical";

export function alignNodes(
  document: CoachCanvas,
  ids: Iterable<string>,
  command: AlignCommand,
): CoachCanvas {
  const targets = new Set(ids);
  const chosen = document.nodes.filter((node) => targets.has(node.id));
  if (chosen.length < 2) return document;
  const union = unionBounds(chosen);
  if (!union) return document;
  const positions = new Map<string, CanvasPoint>();
  if (command.startsWith("distribute")) {
    if (chosen.length < 3) return document;
    const horizontal = command === "distribute-horizontal";
    const sorted = [...chosen].sort((left, right) =>
      horizontal ? left.x - right.x : left.y - right.y,
    );
    const total = sorted.reduce((sum, node) => sum + (horizontal ? node.width : node.height), 0);
    const span = horizontal ? union.width : union.height;
    const gap = (span - total) / (sorted.length - 1);
    let cursor = horizontal ? union.x : union.y;
    for (const node of sorted) {
      positions.set(node.id, horizontal ? { x: cursor, y: node.y } : { x: node.x, y: cursor });
      cursor += (horizontal ? node.width : node.height) + gap;
    }
  } else {
    for (const node of chosen) {
      const x =
        command === "left"
          ? union.x
          : command === "center"
            ? union.x + union.width / 2 - node.width / 2
            : command === "right"
              ? union.x + union.width - node.width
              : node.x;
      const y =
        command === "top"
          ? union.y
          : command === "middle"
            ? union.y + union.height / 2 - node.height / 2
            : command === "bottom"
              ? union.y + union.height - node.height
              : node.y;
      positions.set(node.id, { x, y });
    }
  }
  return {
    ...document,
    nodes: document.nodes.map((node) => {
      const position = positions.get(node.id);
      return position ? { ...node, x: Math.round(position.x), y: Math.round(position.y) } : node;
    }),
  };
}

export interface CanvasHistory {
  past: CoachCanvas[];
  future: CoachCanvas[];
}

export const EMPTY_HISTORY: CanvasHistory = { past: [], future: [] };
export const HISTORY_LIMIT = 200;

export function pushHistory(
  history: CanvasHistory,
  previous: CoachCanvas,
  limit = HISTORY_LIMIT,
): CanvasHistory {
  return { past: [...history.past, previous].slice(-limit), future: [] };
}

export function undoHistory(
  history: CanvasHistory,
  current: CoachCanvas,
): { history: CanvasHistory; document: CoachCanvas } | null {
  const previous = history.past.at(-1);
  if (!previous) return null;
  return {
    history: { past: history.past.slice(0, -1), future: [current, ...history.future] },
    document: previous,
  };
}

export function redoHistory(
  history: CanvasHistory,
  current: CoachCanvas,
): { history: CanvasHistory; document: CoachCanvas } | null {
  const next = history.future[0];
  if (!next) return null;
  return {
    history: { past: [...history.past, current], future: history.future.slice(1) },
    document: next,
  };
}

export type PastedContent =
  | { kind: "image-url"; url: string }
  | { kind: "url"; url: string }
  | { kind: "text"; text: string };

/** A single https address becomes a card; an address ending in an image extension is fetched. */
export function classifyPastedText(raw: string): PastedContent | null {
  const text = raw.replace(/\r\n?/g, "\n");
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/\s/.test(trimmed) && /^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if ((url.protocol === "https:" || url.protocol === "http:") && !url.username) {
        return isImageName(url.pathname)
          ? { kind: "image-url", url: url.href }
          : { kind: "url", url: url.href };
      }
    } catch {
      // Fall through to plain text.
    }
  }
  return { kind: "text", text };
}

export function defaultNodeSize(
  kind: CoachCanvasKind,
  natural?: CanvasSize | null,
  maxEdge = 480,
): CanvasSize {
  if ((kind === "image" || kind === "pdf") && natural && natural.width > 0 && natural.height > 0) {
    const scale = Math.min(1, maxEdge / Math.max(natural.width, natural.height));
    return {
      width: Math.max(MIN_NODE_SIZE, Math.round(natural.width * scale)),
      height: Math.max(MIN_NODE_SIZE, Math.round(natural.height * scale)),
    };
  }
  switch (kind) {
    case "image":
      return { width: 320, height: 240 };
    case "pdf":
      return { width: 420, height: 560 };
    case "text":
      return { width: 300, height: 160 };
    case "link":
      return { width: 420, height: 300 };
    case "group":
      return { width: 640, height: 420 };
    default:
      return { width: 300, height: 120 };
  }
}

/**
 * Lays fresh items out in a row that wraps, centred on what the reader currently sees, stepping
 * aside from anything already there so a paste never lands hidden under an existing card.
 */
export function placeNewNodes(
  document: CoachCanvas,
  viewport: CanvasViewport,
  stage: CanvasSize,
  sizes: readonly CanvasSize[],
  gap = 24,
  anchor?: CanvasPoint,
): CanvasPoint[] {
  if (!sizes.length) return [];
  const visible = visibleWorldRect(viewport, stage);
  const rowWidth = Math.max(1, visible.width * 0.8);
  const rows: CanvasSize[][] = [[]];
  let rowUsed = 0;
  for (const size of sizes) {
    const row = rows[rows.length - 1] as CanvasSize[];
    if (row.length && rowUsed + gap + size.width > rowWidth) {
      rows.push([size]);
      rowUsed = size.width;
    } else {
      row.push(size);
      rowUsed += (row.length > 1 ? gap : 0) + size.width;
    }
  }
  const rowHeights = rows.map((row) => Math.max(...row.map((size) => size.height)));
  const totalHeight = rowHeights.reduce((sum, height) => sum + height, 0) + gap * (rows.length - 1);
  const centre = anchor ?? {
    x: visible.x + visible.width / 2,
    y: visible.y + visible.height / 2,
  };
  const positions: CanvasPoint[] = [];
  let y = centre.y - totalHeight / 2;
  rows.forEach((row, rowIndex) => {
    const width = row.reduce((sum, size) => sum + size.width, 0) + gap * (row.length - 1);
    let x = centre.x - width / 2;
    for (const size of row) {
      positions.push({ x, y });
      x += size.width + gap;
    }
    y += (rowHeights[rowIndex] ?? 0) + gap;
  });
  const occupied = document.nodes.filter((node) => node.type !== "group");
  let shift = 0;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const overlaps = positions.some((position, index) => {
      const size = sizes[index] as CanvasSize;
      const box = { x: position.x + shift, y: position.y + shift, ...size };
      return occupied.some((node) => boundsIntersect(box, node));
    });
    if (!overlaps) break;
    shift += 32;
  }
  return positions.map((position) => ({
    x: Math.round(position.x + shift),
    y: Math.round(position.y + shift),
  }));
}

export function sideAnchor(bounds: CanvasBounds, side: CanvasSide): CanvasPoint {
  switch (side) {
    case "top":
      return { x: bounds.x + bounds.width / 2, y: bounds.y };
    case "bottom":
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height };
    case "left":
      return { x: bounds.x, y: bounds.y + bounds.height / 2 };
    default:
      return { x: bounds.x + bounds.width, y: bounds.y + bounds.height / 2 };
  }
}

/** Picks the facing sides when an edge does not say which sides it leaves and enters. */
export function autoSides(from: CanvasBounds, to: CanvasBounds): [CanvasSide, CanvasSide] {
  const fromCentre = { x: from.x + from.width / 2, y: from.y + from.height / 2 };
  const toCentre = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  const dx = toCentre.x - fromCentre.x;
  const dy = toCentre.y - fromCentre.y;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? ["right", "left"] : ["left", "right"];
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

export interface EdgeGeometry {
  path: string;
  start: CanvasPoint;
  end: CanvasPoint;
  /** Direction of travel at the end, in radians, for the arrowhead. */
  endAngle: number;
  startAngle: number;
  middle: CanvasPoint;
}

export function edgeGeometry(
  from: CanvasBounds,
  to: CanvasBounds,
  fromSide?: CanvasSide,
  toSide?: CanvasSide,
): EdgeGeometry {
  const [autoFrom, autoTo] = autoSides(from, to);
  const startSide = fromSide ?? autoFrom;
  const endSide = toSide ?? autoTo;
  const start = sideAnchor(from, startSide);
  const end = sideAnchor(to, endSide);
  const reach = Math.max(40, Math.hypot(end.x - start.x, end.y - start.y) / 3);
  const control = (point: CanvasPoint, side: CanvasSide): CanvasPoint =>
    side === "top"
      ? { x: point.x, y: point.y - reach }
      : side === "bottom"
        ? { x: point.x, y: point.y + reach }
        : side === "left"
          ? { x: point.x - reach, y: point.y }
          : { x: point.x + reach, y: point.y };
  const c1 = control(start, startSide);
  const c2 = control(end, endSide);
  const middle = {
    x: (start.x + 3 * c1.x + 3 * c2.x + end.x) / 8,
    y: (start.y + 3 * c1.y + 3 * c2.y + end.y) / 8,
  };
  return {
    path: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`,
    start,
    end,
    endAngle: Math.atan2(end.y - c2.y, end.x - c2.x),
    startAngle: Math.atan2(start.y - c1.y, start.x - c1.x),
    middle,
  };
}

export function formatZoom(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}

/** Ctrl/Cmd+wheel and trackpad pinches zoom; everything else pans. */
export function wheelIntent(event: {
  ctrlKey: boolean;
  metaKey: boolean;
  deltaX: number;
  deltaY: number;
  deltaMode: number;
}): { kind: "zoom"; factor: number } | { kind: "pan"; dx: number; dy: number } {
  const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1;
  if (event.ctrlKey || event.metaKey) {
    const delta = Math.max(-40, Math.min(40, event.deltaY * scale));
    return { kind: "zoom", factor: Math.exp(-delta * 0.01) };
  }
  return { kind: "pan", dx: -event.deltaX * scale, dy: -event.deltaY * scale };
}
