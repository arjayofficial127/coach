/**
 * Coach canvas boards are JSON Canvas 1.0 files (https://jsoncanvas.org/spec/1.0/) with a `coach`
 * extension object at the top level and on each node. Obsidian and other JSON Canvas readers see
 * ordinary text, file, link and group nodes; Coach layers, locks, natural sizes and provenance live
 * only in the extension fields, so a board stays readable everywhere and richer inside Coach.
 */

export const COACH_CANVAS_VERSION = 1;
export const MAX_CANVAS_NODES = 2_000;
export const MAX_CANVAS_EDGES = 4_000;
export const MAX_CANVAS_LAYERS = 64;
export const MAX_CANVAS_TEXT_LENGTH = 100_000;
export const MAX_CANVAS_COORDINATE = 10_000_000;
export const MAX_CANVAS_SIZE = 1_000_000;
export const MIN_CANVAS_SIZE = 1;
export const CANVAS_ASSETS_SUFFIX = ".assets";

export type CanvasSide = "top" | "right" | "bottom" | "left";
export type CanvasEnd = "none" | "arrow";
export type CoachCanvasKind = "text" | "image" | "pdf" | "note" | "file" | "link" | "group";

export interface CoachCanvasSource {
  /** Basename the item had when it was added. */
  name?: string;
  /** Absolute location it was copied from, kept only to suggest a repair when the copy goes missing. */
  origin?: string;
  /** Web address it was fetched from. */
  url?: string;
  addedAt?: string;
  [key: string]: unknown;
}

export interface CoachCanvasNodeMeta {
  layer?: string;
  locked?: boolean;
  /** 0..1, default 1. */
  opacity?: number;
  /** Explicit kind for file and link nodes; derived from the extension when absent. */
  kind?: CoachCanvasKind;
  /** 1-based page shown for a PDF. */
  page?: number;
  /** Pixel size of the underlying image or first PDF page, kept so "reset size" works offline. */
  natural?: { width: number; height: number };
  source?: CoachCanvasSource;
  /** Display title for a link node. */
  title?: string;
  /** Vault-relative path of a saved website snapshot. */
  snapshot?: string;
  snapshotAt?: string;
  [key: string]: unknown;
}

interface CoachCanvasNodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  coach?: CoachCanvasNodeMeta;
  [key: string]: unknown;
}

export interface CoachCanvasTextNode extends CoachCanvasNodeBase {
  type: "text";
  text: string;
}

export interface CoachCanvasFileNode extends CoachCanvasNodeBase {
  type: "file";
  /** Vault-relative path, the way Obsidian stores it. */
  file: string;
  subpath?: string;
}

export interface CoachCanvasLinkNode extends CoachCanvasNodeBase {
  type: "link";
  url: string;
}

export interface CoachCanvasGroupNode extends CoachCanvasNodeBase {
  type: "group";
  label?: string;
  background?: string;
  backgroundStyle?: "cover" | "ratio" | "repeat";
}

export type CoachCanvasNode =
  | CoachCanvasTextNode
  | CoachCanvasFileNode
  | CoachCanvasLinkNode
  | CoachCanvasGroupNode;

export interface CoachCanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: CanvasSide;
  fromEnd?: CanvasEnd;
  toNode: string;
  toSide?: CanvasSide;
  toEnd?: CanvasEnd;
  color?: string;
  label?: string;
  [key: string]: unknown;
}

export interface CoachCanvasLayer {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
}

export interface CoachCanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CoachCanvasMeta {
  version: 1;
  kind: "canvas";
  layers: CoachCanvasLayer[];
  viewport?: CoachCanvasViewport;
  [key: string]: unknown;
}

export interface CoachCanvas {
  nodes: CoachCanvasNode[];
  edges: CoachCanvasEdge[];
  coach: CoachCanvasMeta;
  [key: string]: unknown;
}

export interface CanvasBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".bmp",
  ".svg",
  ".ico",
]);

export const CANVAS_COLOR_PRESETS: readonly { value: string; label: string; hex: string }[] = [
  { value: "1", label: "Red", hex: "#e0575b" },
  { value: "2", label: "Orange", hex: "#e9973f" },
  { value: "3", label: "Yellow", hex: "#e0c14b" },
  { value: "4", label: "Green", hex: "#4bb570" },
  { value: "5", label: "Cyan", hex: "#3fb6c9" },
  { value: "6", label: "Purple", hex: "#8b7cf6" },
];

const SIDES: readonly CanvasSide[] = ["top", "right", "bottom", "left"];
const ENDS: readonly CanvasEnd[] = ["none", "arrow"];
const KINDS: readonly CoachCanvasKind[] = ["text", "image", "pdf", "note", "file", "link", "group"];
const ID_PATTERN = /^[A-Za-z0-9_.:-]{1,80}$/;
const COLOR_PATTERN = /^(?:[1-6]|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|#[0-9a-fA-F]{3})$/;

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function finiteNumber(value: unknown, limit: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;
}

function optionalString(value: unknown, maxLength: number): value is string | undefined {
  return value === undefined || (typeof value === "string" && value.length <= maxLength);
}

export function newCanvasId(): string {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}

export function extensionOf(pathOrName: string): string {
  const name = pathOrName.split("/").pop() ?? pathOrName;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

export function isImageName(pathOrName: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(pathOrName));
}

export function isPdfName(pathOrName: string): boolean {
  return extensionOf(pathOrName) === ".pdf";
}

export function isNoteName(pathOrName: string): boolean {
  const extension = extensionOf(pathOrName);
  return extension === ".md" || extension === ".text" || extension === ".coach";
}

/** What a file dropped on a board becomes. */
export function canvasKindForName(pathOrName: string): "image" | "pdf" | "note" | "file" {
  if (isImageName(pathOrName)) return "image";
  if (isPdfName(pathOrName)) return "pdf";
  if (isNoteName(pathOrName)) return "note";
  return "file";
}

export function canvasNodeKind(node: CoachCanvasNode): CoachCanvasKind {
  if (node.type === "text") return "text";
  if (node.type === "group") return "group";
  if (node.type === "link") return "link";
  const declared = node.coach?.kind;
  if (declared === "image" || declared === "pdf" || declared === "note" || declared === "file")
    return declared;
  return canvasKindForName(node.file);
}

export function canvasNodeTitle(node: CoachCanvasNode): string {
  if (node.type === "text") {
    const line = node.text
      .split(/\r?\n/)
      .map((value) => value.replace(/^\s{0,3}#{1,6}\s+/, "").trim())
      .find(Boolean);
    return line ? line.slice(0, 80) : "Text";
  }
  if (node.type === "group") return node.label?.trim() || "Frame";
  if (node.type === "link") {
    if (node.coach?.title?.trim()) return node.coach.title.trim().slice(0, 80);
    try {
      return new URL(node.url).hostname || node.url.slice(0, 80);
    } catch {
      return node.url.slice(0, 80) || "Link";
    }
  }
  return node.file.split("/").pop() || node.file || "File";
}

export function defaultLayer(): CoachCanvasLayer {
  return { id: "layer-1", name: "Layer 1", visible: true, locked: false };
}

export function newCoachCanvas(): CoachCanvas {
  return {
    nodes: [],
    edges: [],
    coach: {
      version: COACH_CANVAS_VERSION,
      kind: "canvas",
      layers: [defaultLayer()],
    },
  };
}

function parseLayer(value: unknown): CoachCanvasLayer | null {
  if (!record(value)) return null;
  if (typeof value.id !== "string" || !ID_PATTERN.test(value.id)) return null;
  if (typeof value.name !== "string" || value.name.length > 80) return null;
  return {
    id: value.id,
    name: value.name,
    visible: value.visible !== false,
    locked: value.locked === true,
  };
}

function parseNodeMeta(value: unknown): CoachCanvasNodeMeta | undefined | null {
  if (value === undefined) return undefined;
  if (!record(value)) return null;
  const meta: CoachCanvasNodeMeta = { ...value };
  if (meta.layer !== undefined && (typeof meta.layer !== "string" || !ID_PATTERN.test(meta.layer)))
    return null;
  if (meta.locked !== undefined && typeof meta.locked !== "boolean") return null;
  if (meta.opacity !== undefined && !(finiteNumber(meta.opacity, 1) && meta.opacity >= 0))
    return null;
  if (meta.kind !== undefined && !KINDS.includes(meta.kind)) return null;
  if (
    meta.page !== undefined &&
    !(Number.isInteger(meta.page) && (meta.page as number) >= 1 && (meta.page as number) <= 10_000)
  )
    return null;
  if (meta.natural !== undefined) {
    if (
      !record(meta.natural) ||
      !finiteNumber(meta.natural.width, MAX_CANVAS_SIZE) ||
      !finiteNumber(meta.natural.height, MAX_CANVAS_SIZE) ||
      meta.natural.width <= 0 ||
      meta.natural.height <= 0
    )
      return null;
    meta.natural = { width: meta.natural.width, height: meta.natural.height };
  }
  if (meta.source !== undefined && !record(meta.source)) return null;
  if (!optionalString(meta.title, 300)) return null;
  if (!optionalString(meta.snapshot, 500)) return null;
  if (!optionalString(meta.snapshotAt, 40)) return null;
  return meta;
}

function parseNode(value: unknown): CoachCanvasNode | null {
  if (!record(value)) return null;
  if (typeof value.id !== "string" || !ID_PATTERN.test(value.id)) return null;
  if (
    !finiteNumber(value.x, MAX_CANVAS_COORDINATE) ||
    !finiteNumber(value.y, MAX_CANVAS_COORDINATE) ||
    !finiteNumber(value.width, MAX_CANVAS_SIZE) ||
    !finiteNumber(value.height, MAX_CANVAS_SIZE) ||
    value.width < MIN_CANVAS_SIZE ||
    value.height < MIN_CANVAS_SIZE
  )
    return null;
  if (value.color !== undefined && (typeof value.color !== "string" || value.color.length > 16))
    return null;
  const coach = parseNodeMeta(value.coach);
  if (coach === null) return null;
  const base = { ...value, coach } as CoachCanvasNodeBase;
  if (coach === undefined) delete base.coach;
  switch (value.type) {
    case "text":
      if (typeof value.text !== "string" || value.text.length > MAX_CANVAS_TEXT_LENGTH) return null;
      return { ...base, type: "text", text: value.text };
    case "file":
      if (
        typeof value.file !== "string" ||
        !value.file ||
        value.file.length > 500 ||
        value.file.includes("\0")
      )
        return null;
      if (!optionalString(value.subpath, 500)) return null;
      return {
        ...base,
        type: "file",
        file: value.file,
        ...(value.subpath !== undefined ? { subpath: value.subpath } : {}),
      };
    case "link":
      if (typeof value.url !== "string" || value.url.length > 2048) return null;
      return { ...base, type: "link", url: value.url };
    case "group": {
      if (!optionalString(value.label, 300)) return null;
      if (!optionalString(value.background, 500)) return null;
      if (
        value.backgroundStyle !== undefined &&
        !["cover", "ratio", "repeat"].includes(value.backgroundStyle as string)
      )
        return null;
      const node: CoachCanvasGroupNode = { ...base, type: "group" };
      if (value.label !== undefined) node.label = value.label;
      if (value.background !== undefined) node.background = value.background;
      if (value.backgroundStyle !== undefined)
        node.backgroundStyle = value.backgroundStyle as CoachCanvasGroupNode["backgroundStyle"];
      return node;
    }
    default:
      return null;
  }
}

function parseEdge(value: unknown, nodeIds: Set<string>): CoachCanvasEdge | null {
  if (!record(value)) return null;
  if (typeof value.id !== "string" || !ID_PATTERN.test(value.id)) return null;
  if (typeof value.fromNode !== "string" || !nodeIds.has(value.fromNode)) return null;
  if (typeof value.toNode !== "string" || !nodeIds.has(value.toNode)) return null;
  if (value.fromSide !== undefined && !SIDES.includes(value.fromSide as CanvasSide)) return null;
  if (value.toSide !== undefined && !SIDES.includes(value.toSide as CanvasSide)) return null;
  if (value.fromEnd !== undefined && !ENDS.includes(value.fromEnd as CanvasEnd)) return null;
  if (value.toEnd !== undefined && !ENDS.includes(value.toEnd as CanvasEnd)) return null;
  if (!optionalString(value.color, 16) || !optionalString(value.label, 500)) return null;
  return { ...value } as CoachCanvasEdge;
}

/**
 * Reads a JSON Canvas file. Missing Coach metadata is filled in so any Obsidian board opens; any
 * malformed node or edge makes the whole parse fail rather than silently dropping content that a
 * later save would then erase.
 */
export function parseCoachCanvas(content: string): CoachCanvas | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (!record(parsed)) return null;
  const rawNodes = parsed.nodes === undefined ? [] : parsed.nodes;
  const rawEdges = parsed.edges === undefined ? [] : parsed.edges;
  if (!Array.isArray(rawNodes) || !Array.isArray(rawEdges)) return null;
  if (rawNodes.length > MAX_CANVAS_NODES || rawEdges.length > MAX_CANVAS_EDGES) return null;
  const nodes: CoachCanvasNode[] = [];
  const ids = new Set<string>();
  for (const raw of rawNodes) {
    const node = parseNode(raw);
    if (!node || ids.has(node.id)) return null;
    ids.add(node.id);
    nodes.push(node);
  }
  const edges: CoachCanvasEdge[] = [];
  const edgeIds = new Set<string>();
  for (const raw of rawEdges) {
    const edge = parseEdge(raw, ids);
    if (!edge || edgeIds.has(edge.id)) return null;
    edgeIds.add(edge.id);
    edges.push(edge);
  }
  let layers: CoachCanvasLayer[] = [];
  let meta: Record<string, unknown> = {};
  if (parsed.coach !== undefined) {
    if (!record(parsed.coach)) return null;
    meta = { ...parsed.coach };
    if (meta.layers !== undefined) {
      if (!Array.isArray(meta.layers) || meta.layers.length > MAX_CANVAS_LAYERS) return null;
      const layerIds = new Set<string>();
      for (const raw of meta.layers) {
        const layer = parseLayer(raw);
        if (!layer || layerIds.has(layer.id)) return null;
        layerIds.add(layer.id);
        layers.push(layer);
      }
    }
    if (meta.viewport !== undefined) {
      const viewport = meta.viewport;
      if (
        !record(viewport) ||
        !finiteNumber(viewport.x, MAX_CANVAS_COORDINATE) ||
        !finiteNumber(viewport.y, MAX_CANVAS_COORDINATE) ||
        !finiteNumber(viewport.zoom, 64) ||
        viewport.zoom <= 0
      )
        return null;
      meta.viewport = { x: viewport.x, y: viewport.y, zoom: viewport.zoom };
    }
  }
  if (!layers.length) layers = [defaultLayer()];
  const layerIds = new Set(layers.map((layer) => layer.id));
  const fallbackLayer = layers[0]?.id ?? "layer-1";
  const { nodes: _nodes, edges: _edges, coach: _coach, ...rest } = parsed;
  const document: CoachCanvas = {
    ...rest,
    nodes: nodes.map((node) =>
      node.coach?.layer && layerIds.has(node.coach.layer)
        ? node
        : { ...node, coach: { ...node.coach, layer: fallbackLayer } },
    ),
    edges,
    coach: { ...meta, version: COACH_CANVAS_VERSION, kind: "canvas", layers },
  };
  return { ...document, nodes: nodesInDrawOrder(document) };
}

/** Why a file cannot be saved as a Coach canvas, or null when it can. */
export function coachCanvasProblem(content: string): string | null {
  return parseCoachCanvas(content)
    ? null
    : "This canvas does not match the JSON Canvas format Coach supports.";
}

function stripUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

/** Serializes with nodes in draw order so other JSON Canvas readers stack them like Coach does. */
export function writeCoachCanvas(document: CoachCanvas): string {
  const ordered: CoachCanvas = {
    ...document,
    nodes: nodesInDrawOrder(document).map((node) =>
      stripUndefined({
        ...node,
        ...(node.coach ? { coach: stripUndefined(node.coach) } : {}),
      }),
    ),
    edges: document.edges.map((edge) => stripUndefined(edge)),
    coach: stripUndefined({
      ...document.coach,
      version: COACH_CANVAS_VERSION,
      kind: "canvas",
    }),
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

export function layerIndex(document: CoachCanvas, layerId: string | undefined): number {
  const index = document.coach.layers.findIndex((layer) => layer.id === layerId);
  return index < 0 ? 0 : index;
}

export function nodeLayer(document: CoachCanvas, node: CoachCanvasNode): CoachCanvasLayer {
  return (
    document.coach.layers.find((layer) => layer.id === node.coach?.layer) ??
    document.coach.layers[0] ??
    defaultLayer()
  );
}

/** Bottom-most first. Layer order wins; within a layer the array order is kept. */
export function nodesInDrawOrder(document: CoachCanvas): CoachCanvasNode[] {
  return document.nodes
    .map((node, index) => ({ node, index, layer: layerIndex(document, node.coach?.layer) }))
    .sort((left, right) => left.layer - right.layer || left.index - right.index)
    .map(({ node }) => node);
}

export function isNodeVisible(document: CoachCanvas, node: CoachCanvasNode): boolean {
  return nodeLayer(document, node).visible;
}

export function isNodeLocked(document: CoachCanvas, node: CoachCanvasNode): boolean {
  return Boolean(node.coach?.locked) || nodeLayer(document, node).locked;
}

export function nodeBounds(node: CanvasBounds): CanvasBounds {
  return { x: node.x, y: node.y, width: node.width, height: node.height };
}

export function unionBounds(items: readonly CanvasBounds[]): CanvasBounds | null {
  if (!items.length) return null;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    left = Math.min(left, item.x);
    top = Math.min(top, item.y);
    right = Math.max(right, item.x + item.width);
    bottom = Math.max(bottom, item.y + item.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function boundsContain(outer: CanvasBounds, inner: CanvasBounds): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

export function boundsIntersect(left: CanvasBounds, right: CanvasBounds): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  );
}

function clampCoordinate(value: number): number {
  return Math.max(-MAX_CANVAS_COORDINATE, Math.min(MAX_CANVAS_COORDINATE, Math.round(value)));
}

function clampSize(value: number): number {
  return Math.max(MIN_CANVAS_SIZE, Math.min(MAX_CANVAS_SIZE, Math.round(value)));
}

export function normalizeNodeGeometry<T extends CoachCanvasNode>(node: T): T {
  return {
    ...node,
    x: clampCoordinate(node.x),
    y: clampCoordinate(node.y),
    width: clampSize(node.width),
    height: clampSize(node.height),
  };
}

export function addNodes(document: CoachCanvas, nodes: readonly CoachCanvasNode[]): CoachCanvas {
  if (!nodes.length) return document;
  if (document.nodes.length + nodes.length > MAX_CANVAS_NODES)
    throw new Error(`A canvas holds up to ${MAX_CANVAS_NODES} items.`);
  const existing = new Set(document.nodes.map((node) => node.id));
  const layer = document.coach.layers[0]?.id ?? "layer-1";
  const added = nodes.map((node) => {
    const id = existing.has(node.id) ? newCanvasId() : node.id;
    existing.add(id);
    const assigned = node.coach?.layer;
    return normalizeNodeGeometry({
      ...node,
      id,
      coach: {
        ...node.coach,
        layer:
          assigned && document.coach.layers.some((candidate) => candidate.id === assigned)
            ? assigned
            : layer,
      },
    });
  });
  return { ...document, nodes: [...document.nodes, ...added] };
}

export function updateNode(
  document: CoachCanvas,
  id: string,
  update: (node: CoachCanvasNode) => CoachCanvasNode,
): CoachCanvas {
  let changed = false;
  const nodes = document.nodes.map((node) => {
    if (node.id !== id) return node;
    const next = normalizeNodeGeometry(update(node));
    if (next !== node) changed = true;
    return next;
  });
  return changed ? { ...document, nodes } : document;
}

export function updateNodeMeta(
  document: CoachCanvas,
  ids: Iterable<string>,
  patch: Partial<CoachCanvasNodeMeta>,
): CoachCanvas {
  const targets = new Set(ids);
  return {
    ...document,
    nodes: document.nodes.map((node) =>
      targets.has(node.id) ? { ...node, coach: { ...node.coach, ...patch } } : node,
    ),
  };
}

export function removeNodes(document: CoachCanvas, ids: Iterable<string>): CoachCanvas {
  const targets = new Set(ids);
  if (!targets.size) return document;
  return {
    ...document,
    nodes: document.nodes.filter((node) => !targets.has(node.id)),
    edges: document.edges.filter(
      (edge) => !targets.has(edge.fromNode) && !targets.has(edge.toNode),
    ),
  };
}

export function moveNodes(
  document: CoachCanvas,
  ids: Iterable<string>,
  dx: number,
  dy: number,
): CoachCanvas {
  const targets = new Set(ids);
  if (!targets.size || (dx === 0 && dy === 0)) return document;
  return {
    ...document,
    nodes: document.nodes.map((node) =>
      targets.has(node.id)
        ? normalizeNodeGeometry({ ...node, x: node.x + dx, y: node.y + dy })
        : node,
    ),
  };
}

/**
 * A frame carries the items sitting fully inside it, the way Obsidian groups do. Locked items and
 * items already chosen are left to the caller.
 */
export function nodesCarriedByGroups(document: CoachCanvas, ids: Iterable<string>): Set<string> {
  const selected = new Set(ids);
  const carried = new Set(selected);
  for (const group of document.nodes) {
    if (group.type !== "group" || !selected.has(group.id)) continue;
    for (const node of document.nodes) {
      if (node.id === group.id || node.type === "group" || isNodeLocked(document, node)) continue;
      if (boundsContain(group, node)) carried.add(node.id);
    }
  }
  return carried;
}

export type ZOrderCommand = "front" | "back" | "forward" | "backward";

/** Reorders within the item's own layer; layers themselves are reordered separately. */
export function reorderNodes(
  document: CoachCanvas,
  ids: Iterable<string>,
  command: ZOrderCommand,
): CoachCanvas {
  const targets = new Set(ids);
  if (!targets.size) return document;
  const nodes = [...document.nodes];
  const byLayer = new Map<string, number[]>();
  nodes.forEach((node, index) => {
    const layer = node.coach?.layer ?? "";
    byLayer.set(layer, [...(byLayer.get(layer) ?? []), index]);
  });
  const result = [...nodes];
  for (const indexes of byLayer.values()) {
    const members = indexes.map((index) => nodes[index] as CoachCanvasNode);
    const chosen = members.filter((node) => targets.has(node.id));
    if (!chosen.length) continue;
    const others = members.filter((node) => !targets.has(node.id));
    let reordered: CoachCanvasNode[];
    if (command === "front") reordered = [...others, ...chosen];
    else if (command === "back") reordered = [...chosen, ...others];
    else {
      reordered = [...members];
      const step = command === "forward" ? 1 : -1;
      const positions = members
        .map((node, index) => (targets.has(node.id) ? index : -1))
        .filter((index) => index >= 0);
      const ordered = step > 0 ? [...positions].reverse() : positions;
      for (const position of ordered) {
        const swapWith = position + step;
        if (swapWith < 0 || swapWith >= reordered.length) continue;
        const neighbour = reordered[swapWith] as CoachCanvasNode;
        if (targets.has(neighbour.id)) continue;
        reordered[swapWith] = reordered[position] as CoachCanvasNode;
        reordered[position] = neighbour;
      }
    }
    indexes.forEach((index, position) => {
      result[index] = reordered[position] as CoachCanvasNode;
    });
  }
  return { ...document, nodes: result };
}

export function duplicateNodes(
  document: CoachCanvas,
  ids: Iterable<string>,
  offset = 24,
): { document: CoachCanvas; ids: string[] } {
  const targets = new Set(ids);
  const chosen = document.nodes.filter((node) => targets.has(node.id));
  if (!chosen.length) return { document, ids: [] };
  const mapping = new Map(chosen.map((node) => [node.id, newCanvasId()]));
  const copies = chosen.map((node) =>
    normalizeNodeGeometry({
      ...structuredClone(node),
      id: mapping.get(node.id) ?? newCanvasId(),
      x: node.x + offset,
      y: node.y + offset,
    }),
  );
  const edges = document.edges
    .filter((edge) => mapping.has(edge.fromNode) && mapping.has(edge.toNode))
    .map((edge) => ({
      ...structuredClone(edge),
      id: newCanvasId(),
      fromNode: mapping.get(edge.fromNode) ?? edge.fromNode,
      toNode: mapping.get(edge.toNode) ?? edge.toNode,
    }));
  const next = addNodes(document, copies);
  return {
    document: { ...next, edges: [...next.edges, ...edges] },
    ids: copies.map((node) => node.id),
  };
}

export interface CoachCanvasEdgeInput {
  fromNode: string;
  toNode: string;
  fromSide?: CanvasSide;
  toSide?: CanvasSide;
  fromEnd?: CanvasEnd;
  toEnd?: CanvasEnd;
  color?: string;
  label?: string;
}

export function addEdge(document: CoachCanvas, edge: CoachCanvasEdgeInput): CoachCanvas {
  if (document.edges.length >= MAX_CANVAS_EDGES)
    throw new Error(`A canvas holds up to ${MAX_CANVAS_EDGES} connections.`);
  const ids = new Set(document.nodes.map((node) => node.id));
  if (!ids.has(edge.fromNode) || !ids.has(edge.toNode) || edge.fromNode === edge.toNode)
    return document;
  return { ...document, edges: [...document.edges, { ...edge, id: newCanvasId() }] };
}

export function updateEdge(
  document: CoachCanvas,
  id: string,
  patch: Partial<CoachCanvasEdge>,
): CoachCanvas {
  return {
    ...document,
    edges: document.edges.map((edge) => (edge.id === id ? { ...edge, ...patch, id } : edge)),
  };
}

export function removeEdges(document: CoachCanvas, ids: Iterable<string>): CoachCanvas {
  const targets = new Set(ids);
  return { ...document, edges: document.edges.filter((edge) => !targets.has(edge.id)) };
}

export function addLayer(document: CoachCanvas, name = ""): { document: CoachCanvas; id: string } {
  if (document.coach.layers.length >= MAX_CANVAS_LAYERS)
    throw new Error(`A canvas holds up to ${MAX_CANVAS_LAYERS} layers.`);
  const taken = new Set(document.coach.layers.map((layer) => layer.id));
  let id = `layer-${document.coach.layers.length + 1}`;
  while (taken.has(id)) id = `layer-${newCanvasId().slice(0, 6)}`;
  const layer: CoachCanvasLayer = {
    id,
    name: name.trim() || `Layer ${document.coach.layers.length + 1}`,
    visible: true,
    locked: false,
  };
  return {
    document: {
      ...document,
      coach: { ...document.coach, layers: [...document.coach.layers, layer] },
    },
    id,
  };
}

export function updateLayer(
  document: CoachCanvas,
  id: string,
  patch: Partial<Omit<CoachCanvasLayer, "id">>,
): CoachCanvas {
  return {
    ...document,
    coach: {
      ...document.coach,
      layers: document.coach.layers.map((layer) =>
        layer.id === id
          ? {
              ...layer,
              ...patch,
              name: (patch.name ?? layer.name).trim().slice(0, 80) || layer.name,
            }
          : layer,
      ),
    },
  };
}

/** The last layer cannot go; a removed layer hands its items to the layer below it (or above). */
export function removeLayer(document: CoachCanvas, id: string): CoachCanvas {
  const index = document.coach.layers.findIndex((layer) => layer.id === id);
  if (index < 0 || document.coach.layers.length <= 1) return document;
  const heir = document.coach.layers[index - 1] ?? document.coach.layers[index + 1];
  if (!heir) return document;
  return {
    ...document,
    nodes: document.nodes.map((node) =>
      node.coach?.layer === id ? { ...node, coach: { ...node.coach, layer: heir.id } } : node,
    ),
    coach: { ...document.coach, layers: document.coach.layers.filter((layer) => layer.id !== id) },
  };
}

export function moveLayer(
  document: CoachCanvas,
  id: string,
  direction: "up" | "down",
): CoachCanvas {
  const layers = [...document.coach.layers];
  const index = layers.findIndex((layer) => layer.id === id);
  const target = direction === "up" ? index + 1 : index - 1;
  if (index < 0 || target < 0 || target >= layers.length) return document;
  const current = layers[index] as CoachCanvasLayer;
  layers[index] = layers[target] as CoachCanvasLayer;
  layers[target] = current;
  return { ...document, coach: { ...document.coach, layers } };
}

export function assignLayer(
  document: CoachCanvas,
  ids: Iterable<string>,
  layerId: string,
): CoachCanvas {
  if (!document.coach.layers.some((layer) => layer.id === layerId)) return document;
  return updateNodeMeta(document, ids, { layer: layerId });
}

export function canvasLayerSummary(
  document: CoachCanvas,
): { layer: CoachCanvasLayer; nodes: CoachCanvasNode[] }[] {
  return document.coach.layers.map((layer) => ({
    layer,
    nodes: document.nodes.filter((node) => node.coach?.layer === layer.id),
  }));
}

/** Desktop-relative path of the folder that holds a board's own copies, beside the board. */
export function canvasAssetsFolder(canvasRelativePath: string): string {
  const parts = canvasRelativePath.split("/");
  const name = parts.pop() ?? canvasRelativePath;
  const stem = name.toLowerCase().endsWith(".canvas") ? name.slice(0, -".canvas".length) : name;
  return [...parts, `${stem}${CANVAS_ASSETS_SUFFIX}`].join("/");
}

export function vaultPathForDesktopEntry(desktopFolderName: string, relativePath: string): string {
  return relativePath
    ? `Desktops/${desktopFolderName}/${relativePath}`
    : `Desktops/${desktopFolderName}`;
}

/** The desktop-relative path when a vault path points into this desktop, otherwise null. */
export function desktopRelativeVaultPath(
  desktopFolderName: string,
  vaultPath: string,
): string | null {
  const prefix = `Desktops/${desktopFolderName}/`;
  return vaultPath.startsWith(prefix) ? vaultPath.slice(prefix.length) : null;
}

export function colorValue(color: string | undefined): string | null {
  if (!color) return null;
  const preset = CANVAS_COLOR_PRESETS.find((entry) => entry.value === color);
  if (preset) return preset.hex;
  return COLOR_PATTERN.test(color) ? color : null;
}
