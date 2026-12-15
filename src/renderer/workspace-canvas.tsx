import {
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  addEdge,
  addLayer,
  addNodes,
  assignLayer,
  type CanvasBounds,
  type CanvasSide,
  type CoachCanvas,
  type CoachCanvasEdge,
  type CoachCanvasKind,
  type CoachCanvasNode,
  canvasKindForName,
  canvasNodeKind,
  canvasNodeTitle,
  colorValue,
  duplicateNodes,
  isNodeLocked,
  isNodeVisible,
  moveLayer,
  moveNodes,
  newCanvasId,
  newCoachCanvas,
  nodesCarriedByGroups,
  nodesInDrawOrder,
  parseCoachCanvas,
  removeEdges,
  removeLayer,
  removeNodes,
  reorderNodes,
  unionBounds,
  updateLayer,
  updateNode,
  updateNodeMeta,
  vaultPathForDesktopEntry,
  writeCoachCanvas,
  type ZOrderCommand,
} from "../shared/coach-canvas";
import type {
  CanvasAssetImportItem,
  CanvasAssetImportResult,
  WorkspaceDirectoryEntry,
  WorkspaceFileDocument,
} from "../shared/contracts";
import { Icon } from "./icon";
import { type WorkspaceTab, workspaceErrorMessage } from "./local-workspace-model";
import {
  dataUrlBase64,
  fileToBase64,
  forgetWorkspaceAsset,
  loadWorkspaceAsset,
  measureImage,
} from "./workspace-asset-cache";
import { FileNodeCard, hostOf, LinkNodeCard } from "./workspace-canvas-cards";
import {
  type AlignCommand,
  alignNodes,
  type CanvasHistory,
  type CanvasPoint,
  type CanvasSize,
  type CanvasViewport,
  classifyPastedText,
  DEFAULT_VIEWPORT,
  defaultNodeSize,
  EMPTY_HISTORY,
  edgeGeometry,
  fitViewport,
  formatZoom,
  handlePoint,
  MIN_NODE_SIZE,
  nodeAtPoint,
  nodesInRect,
  normalizeRect,
  panBy,
  parseStoredViewport,
  placeNewNodes,
  pushHistory,
  RESIZE_HANDLES,
  type ResizeHandle,
  redoHistory,
  resizeBounds,
  type SnapGuide,
  screenToWorld,
  snapBounds,
  undoHistory,
  viewportStorageKey,
  wheelIntent,
  worldToScreen,
  zoomAround,
  zoomStep,
} from "./workspace-canvas-model";
import { CanvasInspector, CanvasLayersPanel, CanvasToolbar } from "./workspace-canvas-panels";
import { WorkspaceMarkdown } from "./workspace-markdown";
import { type StudyLayout, WorkspaceStudyList } from "./workspace-study-list";
import { studyEmbed, studyLayout } from "./workspace-study-model";
import "./workspace-canvas.css";

export type CanvasTool = "select" | "hand" | "text" | "frame";

export interface WorkspaceCanvasProps {
  tab: WorkspaceTab;
  desktopId: string;
  /** Folder name of this desktop under `Desktops/`, needed to write vault-relative paths. */
  folderName: string;
  entries: readonly WorkspaceDirectoryEntry[];
  documents: Record<string, WorkspaceFileDocument>;
  onChange: (content: string) => void;
  onOpenEntry: (entry: WorkspaceDirectoryEntry) => void;
  onOpenUrl: (url: string) => void;
  onMessage: (message: string) => void;
  disabled?: boolean;
}

type Drag =
  | { kind: "pan"; startX: number; startY: number; origin: CanvasViewport }
  | {
      kind: "move";
      ids: Set<string>;
      start: CanvasPoint;
      before: CoachCanvas;
      moved: boolean;
      guides: SnapGuide[];
    }
  | {
      kind: "resize";
      id: string;
      handle: ResizeHandle;
      original: CanvasBounds;
      start: CanvasPoint;
      before: CoachCanvas;
      keepAspect: boolean;
    }
  | { kind: "marquee"; start: CanvasPoint; current: CanvasPoint; additive: boolean }
  | { kind: "frame"; start: CanvasPoint; current: CanvasPoint }
  | { kind: "connect"; fromId: string; fromSide: CanvasSide; current: CanvasPoint };

const CLIPBOARD_MARKER = '{"coachCanvasClipboard":';
const WORKSPACE_ENTRY_DRAG_TYPE = "application/x-coach-workspace-entry";
const LAYERS_OPEN_KEY = "coach.canvas.layers-open.v1";
let internalClipboard: { nodes: CoachCanvasNode[]; edges: CoachCanvasEdge[] } | null = null;

function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element?.tagName) return false;
  return (
    element.isContentEditable ||
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT"
  );
}

function stagePoint(stage: HTMLElement, clientX: number, clientY: number): CanvasPoint {
  const rect = stage.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

function readStoredViewport(key: string): CanvasViewport | null {
  try {
    return parseStoredViewport(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function storeViewport(key: string, viewport: CanvasViewport): void {
  try {
    localStorage.setItem(key, JSON.stringify(viewport));
  } catch {
    // The view still works for this session without persistence.
  }
}

function edgeStroke(edge: CoachCanvasEdge): string {
  return colorValue(edge.color) ?? "var(--cv-edge)";
}

export function WorkspaceCanvas({
  tab,
  desktopId,
  folderName,
  entries,
  documents,
  onChange,
  onOpenEntry,
  onOpenUrl,
  onMessage,
  disabled = false,
}: WorkspaceCanvasProps) {
  const relativePath = tab.document.relativePath;
  const study = tab.document.fileType === "study";
  const [studyInput, setStudyInput] = useState("");
  const [liveStudyLink, setLiveStudyLink] = useState<string | null>(null);
  const storageKey = viewportStorageKey(desktopId, relativePath);
  const [doc, setDocState] = useState<CoachCanvas>(
    () => parseCoachCanvas(tab.draft) ?? newCoachCanvas(),
  );
  const docRef = useRef(doc);
  const setDoc = useCallback((next: CoachCanvas) => {
    docRef.current = next;
    setDocState(next);
  }, []);
  const serializedRef = useRef(tab.draft);
  const layout = useMemo(() => studyLayout(doc.coach.study), [doc.coach.study]);
  const [history, setHistory] = useState<CanvasHistory>(EMPTY_HISTORY);
  const [viewport, setViewportState] = useState<CanvasViewport>(
    () => readStoredViewport(storageKey) ?? doc.coach.viewport ?? DEFAULT_VIEWPORT,
  );
  const viewportRef = useRef(viewport);
  const needsFit = useRef(!readStoredViewport(storageKey) && !doc.coach.viewport);
  const setViewport = useCallback(
    (next: CanvasViewport) => {
      viewportRef.current = next;
      setViewportState(next);
      storeViewport(storageKey, next);
    },
    [storageKey],
  );
  const [stageSize, setStageSize] = useState<CanvasSize>({ width: 0, height: 0 });
  const stageSizeRef = useRef(stageSize);
  const stageRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [tool, setTool] = useState<CanvasTool>("select");
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingBefore = useRef<CoachCanvas | null>(null);
  const [activeLayerId, setActiveLayerId] = useState(doc.coach.layers[0]?.id ?? "layer-1");
  const [layersOpen, setLayersOpen] = useState(() => {
    try {
      return localStorage.getItem(LAYERS_OPEN_KEY) !== "false";
    } catch {
      return true;
    }
  });
  const [busy, setBusy] = useState("");
  const [capturing, setCapturing] = useState<Set<string>>(() => new Set());
  const [naturalSizes, setNaturalSizes] = useState<Record<string, CanvasSize>>({});
  const pendingFit = useRef(new Set<string>());
  const [dropActive, setDropActive] = useState(false);

  // --- document plumbing -------------------------------------------------------------------

  const commit = useCallback(
    (next: CoachCanvas, before: CoachCanvas | null) => {
      if (before && before !== next) setHistory((current) => pushHistory(current, before));
      const withViewport: CoachCanvas = {
        ...next,
        coach: { ...next.coach, viewport: viewportRef.current },
      };
      setDoc(withViewport);
      const text = writeCoachCanvas(withViewport);
      serializedRef.current = text;
      onChange(text);
    },
    [onChange, setDoc],
  );

  const saveStudyLayout = (next: StudyLayout) => {
    const current = docRef.current;
    commit({ ...current, coach: { ...current.coach, study: next } }, null);
  };
  const setStudyPresentation = (
    nodeId: string,
    patch: { compact?: boolean; contentZoom?: number },
  ) => commit(updateNodeMeta(docRef.current, [nodeId], patch), docRef.current);
  const toggleStudyCompact = (node: CoachCanvasNode) => {
    const current = docRef.current;
    const compact = node.coach?.compact === true;
    const original = node.coach?.expandedHeight;
    const expanded =
      typeof original === "number" &&
      Number.isFinite(original) &&
      original >= 40 &&
      original <= 1_000_000
        ? original
        : 240;
    commit(
      updateNode(current, node.id, (item) => ({
        ...item,
        height: compact ? expanded : 40,
        coach: {
          ...item.coach,
          compact: !compact,
          expandedHeight: compact ? undefined : item.height,
        },
      })),
      current,
    );
  };
  const locateStudyItem = (id: string) => {
    const node = docRef.current.nodes.find((item) => item.id === id);
    if (!node) return;
    saveStudyLayout({ ...layout, mode: "freeboard" });
    select([id]);
    requestAnimationFrame(() => {
      const stage = stageRef.current;
      if (stage?.clientWidth && stage.clientHeight) {
        setViewport(fitViewport(node, { width: stage.clientWidth, height: stage.clientHeight }));
        stage.focus();
      }
    });
  };

  useEffect(() => {
    if (tab.draft === serializedRef.current) return;
    const parsed = parseCoachCanvas(tab.draft);
    if (!parsed) return;
    // A reload or a restored version arrived from outside the editor: keep it undoable.
    setHistory((current) => pushHistory(current, docRef.current));
    serializedRef.current = tab.draft;
    setDoc(parsed);
    setSelection(new Set());
    setEditingId(null);
  }, [tab.draft, setDoc]);

  useEffect(() => {
    if (!doc.coach.layers.some((layer) => layer.id === activeLayerId))
      setActiveLayerId(doc.coach.layers[0]?.id ?? "layer-1");
  }, [doc.coach.layers, activeLayerId]);

  // Items that vanish (removed, or on a layer that was just hidden) leave the selection too.
  useEffect(() => {
    setSelection((current) => {
      const next = new Set(
        [...current].filter((id) => {
          const node = doc.nodes.find((candidate) => candidate.id === id);
          return node && isNodeVisible(doc, node);
        }),
      );
      return next.size === current.size ? current : next;
    });
  }, [doc]);

  // The board fills whatever the scrolling workspace leaves below the title, so the page itself
  // never scrolls while panning; a fixed CSS height cannot know how tall the header wrapped.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let scroller: HTMLElement | null = root.parentElement;
    while (scroller && scroller !== document.body) {
      const overflow = getComputedStyle(scroller).overflowY;
      if (overflow === "auto" || overflow === "scroll") break;
      scroller = scroller.parentElement;
    }
    const container = scroller && scroller !== document.body ? scroller : null;
    const documentElement = root.closest<HTMLElement>(".ws-document");
    const apply = () => {
      const rootRect = root.getBoundingClientRect();
      const bottom = container ? container.getBoundingClientRect().bottom : window.innerHeight;
      const scrollTop = container ? container.scrollTop : 0;
      const after = documentElement
        ? Math.max(0, documentElement.getBoundingClientRect().bottom - rootRect.bottom)
        : 12;
      const height = Math.floor(bottom - (rootRect.top + scrollTop) - after);
      root.style.height = `${Math.max(320, height)}px`;
    };
    apply();
    const observer = new ResizeObserver(apply);
    if (container) observer.observe(container);
    if (documentElement) observer.observe(documentElement);
    window.addEventListener("resize", apply);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LAYERS_OPEN_KEY, String(layersOpen));
    } catch {
      // Panel state is a convenience only.
    }
  }, [layersOpen]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => {
      const rect = stage.getBoundingClientRect();
      const size = { width: rect.width, height: rect.height };
      stageSizeRef.current = size;
      setStageSize(size);
      if (needsFit.current && size.width > 0 && docRef.current.nodes.length) {
        needsFit.current = false;
        setViewport(fitViewport(unionBounds(docRef.current.nodes), size));
      } else if (needsFit.current && size.width > 0) {
        needsFit.current = false;
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [setViewport]);

  // Wheel must be a native non-passive listener: React's synthetic wheel handler cannot stop the
  // surrounding panel from scrolling.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const handler = (event: WheelEvent) => {
      if (isEditableTarget(event.target)) return;
      const item =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>(".cv-study-content-scroll")
          : null;
      if (
        study &&
        tool !== "hand" &&
        !spaceHeld &&
        !event.ctrlKey &&
        !event.metaKey &&
        item &&
        (item.scrollHeight > item.clientHeight || item.scrollWidth > item.clientWidth)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      const intent = wheelIntent(event);
      const current = viewportRef.current;
      if (intent.kind === "zoom") {
        const anchor = stagePoint(stage, event.clientX, event.clientY);
        setViewport(zoomAround(current, anchor, current.zoom * intent.factor));
      } else {
        setViewport(panBy(current, intent.dx, intent.dy));
      }
    };
    stage.addEventListener("wheel", handler, { passive: false });
    return () => stage.removeEventListener("wheel", handler);
  }, [setViewport, study, tool, spaceHeld]);

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.code === "Space" && !isEditableTarget(event.target) && stageRef.current) {
        if (stageRef.current.contains(document.activeElement)) {
          event.preventDefault();
          setSpaceHeld(true);
        }
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === "Space") setSpaceHeld(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  // --- derived data ------------------------------------------------------------------------

  const ordered = useMemo(() => nodesInDrawOrder(doc), [doc]);
  const visibleNodes = useMemo(
    () => ordered.filter((node) => isNodeVisible(doc, node)),
    [ordered, doc],
  );
  const nodeById = useMemo(() => new Map(doc.nodes.map((node) => [node.id, node])), [doc]);
  const selectedNodes = useMemo(
    () => doc.nodes.filter((node) => selection.has(node.id)),
    [doc, selection],
  );
  const selectionBounds = useMemo(() => unionBounds(selectedNodes), [selectedNodes]);
  const panning = tool === "hand" || spaceHeld;
  const zoom = viewport.zoom;

  const worldStyle: CSSProperties = {
    transform: `translate(${-viewport.x * zoom}px, ${-viewport.y * zoom}px) scale(${zoom})`,
  };
  const gridSize = 24 * zoom;
  const stageStyle: CSSProperties = {
    backgroundSize: `${gridSize}px ${gridSize}px`,
    backgroundPosition: `${-viewport.x * zoom}px ${-viewport.y * zoom}px`,
  };

  const toScreenRect = (bounds: CanvasBounds) => {
    const topLeft = worldToScreen(viewport, bounds);
    return {
      left: topLeft.x,
      top: topLeft.y,
      width: bounds.width * zoom,
      height: bounds.height * zoom,
    };
  };

  // --- selection & editing helpers ---------------------------------------------------------

  const select = (ids: Iterable<string>) => {
    setSelection(new Set(ids));
    setSelectedEdge(null);
  };

  const selectAll = () =>
    select(
      doc.nodes
        .filter((node) => isNodeVisible(doc, node) && !isNodeLocked(doc, node))
        .map((node) => node.id),
    );

  const deleteSelection = () => {
    if (selectedEdge) {
      commit(removeEdges(docRef.current, [selectedEdge]), docRef.current);
      setSelectedEdge(null);
      return;
    }
    if (!selection.size) return;
    commit(removeNodes(docRef.current, selection), docRef.current);
    setSelection(new Set());
  };

  const undo = () => {
    const result = undoHistory(history, docRef.current);
    if (!result) return;
    setHistory(result.history);
    const text = writeCoachCanvas(result.document);
    setDoc(result.document);
    serializedRef.current = text;
    onChange(text);
    setSelection((current) => new Set([...current].filter((id) => nodeById.has(id))));
  };

  const redo = () => {
    const result = redoHistory(history, docRef.current);
    if (!result) return;
    setHistory(result.history);
    const text = writeCoachCanvas(result.document);
    setDoc(result.document);
    serializedRef.current = text;
    onChange(text);
  };

  const beginTextEdit = (id: string) => {
    editingBefore.current = docRef.current;
    setEditingId(id);
    select([id]);
  };

  const finishTextEdit = () => {
    if (!editingId) return;
    const before = editingBefore.current;
    editingBefore.current = null;
    const node = docRef.current.nodes.find((candidate) => candidate.id === editingId);
    setEditingId(null);
    if (node?.type === "text" && !node.text.trim() && before) {
      // An abandoned empty text box is removed rather than left as an invisible item.
      commit(removeNodes(docRef.current, [editingId]), before);
      setSelection(new Set());
      return;
    }
    if (before && before !== docRef.current) commit(docRef.current, before);
  };

  /** New items never land on a hidden or locked layer; the topmost usable layer takes them. */
  const targetLayerId = () => {
    const layers = docRef.current.coach.layers;
    const active = layers.find((layer) => layer.id === activeLayerId);
    if (active?.visible && !active.locked) return active.id;
    const usable = [...layers].reverse().find((layer) => layer.visible && !layer.locked);
    const chosen = usable?.id ?? active?.id ?? layers[0]?.id ?? "layer-1";
    if (chosen !== activeLayerId) setActiveLayerId(chosen);
    return chosen;
  };

  const insertNodes = (
    built: readonly CoachCanvasNode[],
    anchor?: CanvasPoint,
    fitLater: string[] = [],
  ) => {
    if (!built.length) return;
    const layer = targetLayerId();
    const positions = placeNewNodes(
      docRef.current,
      viewportRef.current,
      stageSizeRef.current,
      built.map((node) => ({ width: node.width, height: node.height })),
      24,
      anchor,
    );
    const placed = built.map((node, index) => ({
      ...node,
      x: positions[index]?.x ?? node.x,
      y: positions[index]?.y ?? node.y,
      coach: { ...node.coach, layer },
    }));
    for (const id of fitLater) pendingFit.current.add(id);
    try {
      commit(addNodes(docRef.current, placed), docRef.current);
      select(placed.map((node) => node.id));
    } catch (error) {
      onMessage(error instanceof Error ? error.message : "Those items could not be added.");
    }
  };

  const fileNode = (
    vaultPath: string,
    kind: CoachCanvasKind,
    natural: CanvasSize | null,
    source?: CoachCanvasNode["coach"] extends infer T
      ? T extends { source?: infer S }
        ? S
        : never
      : never,
  ): CoachCanvasNode => ({
    id: newCanvasId(),
    type: "file",
    file: vaultPath,
    x: 0,
    y: 0,
    ...defaultNodeSize(kind, natural),
    coach: {
      kind: kind === "text" || kind === "link" || kind === "group" ? "file" : kind,
      ...(natural ? { natural } : {}),
      ...(source ? { source } : {}),
    },
  });

  const importAssets = async (items: CanvasAssetImportItem[]) =>
    window.lattice.localWorkspace.importCanvasAssets({
      desktopId,
      canvasPath: relativePath,
      items,
    });

  /** Builds nodes for freshly copied assets, measuring images so they land at natural aspect. */
  const nodesForImports = async (results: CanvasAssetImportResult[]) => {
    const built: CoachCanvasNode[] = [];
    const fitLater: string[] = [];
    const failures: string[] = [];
    for (const result of results) {
      if (!result.ok) {
        failures.push(`${result.name}: ${result.reason}`);
        continue;
      }
      const kind = canvasKindForName(result.name);
      let natural: CanvasSize | null = null;
      if (kind === "image") {
        try {
          const asset = await loadWorkspaceAsset({
            desktopId,
            path: result.vaultPath,
            scope: "vault",
          });
          natural = await measureImage(asset.dataUrl);
        } catch {
          natural = null;
        }
      }
      const node = fileNode(result.vaultPath, kind, natural, {
        name: result.name,
        addedAt: new Date().toISOString(),
        ...(result.origin ? { origin: result.origin } : {}),
        ...(result.url ? { url: result.url } : {}),
      });
      if (kind === "pdf") fitLater.push(node.id);
      built.push(node);
    }
    if (failures.length) onMessage(failures.slice(0, 3).join(" · "));
    return { built, fitLater };
  };

  const addImportItems = async (items: CanvasAssetImportItem[], anchor?: CanvasPoint) => {
    if (!items.length || disabled) return;
    setBusy("Adding to the board…");
    try {
      const result = await importAssets(items);
      const { built, fitLater } = await nodesForImports(result.items);
      insertNodes(built, anchor, fitLater);
    } catch (error) {
      onMessage(workspaceErrorMessage(error, "Those files could not be added to the board."));
    } finally {
      setBusy("");
    }
  };

  const addDroppedFiles = async (files: File[], anchor?: CanvasPoint) => {
    const items: CanvasAssetImportItem[] = [];
    for (const file of files.slice(0, 50)) {
      const path = window.lattice.localWorkspace.pathForDroppedFile(file);
      if (path) items.push({ kind: "path", path });
      else if (file.size)
        items.push({
          kind: "bytes",
          name: file.name && file.name !== "image.png" ? file.name : "",
          mime: file.type || "image/png",
          base64: await fileToBase64(file),
        });
    }
    await addImportItems(items, anchor);
  };

  const addTextNode = (text: string, anchor?: CanvasPoint, edit = false) => {
    const node: CoachCanvasNode = {
      id: newCanvasId(),
      type: "text",
      text,
      x: 0,
      y: 0,
      ...defaultNodeSize("text"),
    };
    insertNodes([node], anchor);
    if (edit) beginTextEdit(node.id);
  };

  const addLinkNode = (url: string, anchor?: CanvasPoint) => {
    const node: CoachCanvasNode = {
      id: newCanvasId(),
      type: "link",
      url,
      x: 0,
      y: 0,
      ...defaultNodeSize("link"),
      coach: { title: hostOf(url) },
    };
    insertNodes([node], anchor);
    if (!study) void captureLink(node.id, url);
  };

  const addReference = (entry: WorkspaceDirectoryEntry, anchor?: CanvasPoint) => {
    if (entry.kind !== "file") return;
    const vaultPath = vaultPathForDesktopEntry(folderName, entry.relativePath);
    const kind = canvasKindForName(entry.name);
    const node = fileNode(vaultPath, kind, null, { name: entry.name });
    insertNodes([node], anchor, kind === "image" || kind === "pdf" ? [node.id] : []);
  };

  const addFrame = (bounds: CanvasBounds) => {
    const node: CoachCanvasNode = {
      id: newCanvasId(),
      type: "group",
      label: "Frame",
      ...bounds,
      width: Math.max(bounds.width, MIN_NODE_SIZE * 4),
      height: Math.max(bounds.height, MIN_NODE_SIZE * 4),
    };
    const next = addNodes(docRef.current, [{ ...node, coach: { layer: targetLayerId() } }]);
    // Frames sit behind what they hold.
    commit(reorderNodes(next, [node.id], "back"), docRef.current);
    select([node.id]);
  };

  const addPastedText = (text: string, anchor?: CanvasPoint) => {
    const classified = classifyPastedText(text);
    if (!classified) return;
    if (classified.kind === "image-url")
      void addImportItems([{ kind: "url", url: classified.url }], anchor);
    else if (classified.kind === "url") addLinkNode(classified.url, anchor);
    else addTextNode(classified.text, anchor);
  };

  const captureLink = async (nodeId: string, url: string) => {
    if (!url.startsWith("https://")) {
      onMessage("Only HTTPS pages can be captured for a board.");
      return;
    }
    setCapturing((current) => new Set([...current, nodeId]));
    try {
      const dataUrl = await window.lattice.browser.captureUrlPreview(url);
      if (!dataUrl) throw new Error("The page did not produce a preview.");
      const result = await importAssets([
        {
          kind: "bytes",
          name: `${hostOf(url)} preview.png`,
          mime: "image/png",
          base64: dataUrlBase64(dataUrl),
        },
      ]);
      const item = result.items[0];
      if (!item?.ok) throw new Error(item?.reason ?? "The preview could not be saved.");
      const previous = docRef.current.nodes.find((node) => node.id === nodeId)?.coach?.snapshot;
      if (previous) forgetWorkspaceAsset({ desktopId, path: previous, scope: "vault" });
      if (docRef.current.nodes.some((node) => node.id === nodeId))
        commit(
          updateNodeMeta(docRef.current, [nodeId], {
            snapshot: item.vaultPath,
            snapshotAt: new Date().toISOString(),
          }),
          docRef.current,
        );
    } catch (error) {
      onMessage(
        workspaceErrorMessage(
          error,
          error instanceof Error && !/Error invoking/.test(error.message)
            ? error.message
            : "The website preview could not be captured.",
        ),
      );
    } finally {
      setCapturing((current) => {
        const next = new Set(current);
        next.delete(nodeId);
        return next;
      });
    }
  };

  const copySelection = () => {
    if (!selection.size) return;
    const nodes = docRef.current.nodes.filter((node) => selection.has(node.id));
    const edges = docRef.current.edges.filter(
      (edge) => selection.has(edge.fromNode) && selection.has(edge.toNode),
    );
    internalClipboard = { nodes, edges };
    void navigator.clipboard
      ?.writeText(`${CLIPBOARD_MARKER}${JSON.stringify({ nodes, edges })}}`)
      .catch(() => undefined);
  };

  const pasteInternal = (payload = internalClipboard) => {
    if (!payload?.nodes.length) return;
    const bounds = unionBounds(payload.nodes);
    const visible = screenToWorld(viewportRef.current, {
      x: stageSizeRef.current.width / 2,
      y: stageSizeRef.current.height / 2,
    });
    const dx = bounds ? Math.round(visible.x - bounds.width / 2 - bounds.x) : 0;
    const dy = bounds ? Math.round(visible.y - bounds.height / 2 - bounds.y) : 0;
    const mapping = new Map(payload.nodes.map((node) => [node.id, newCanvasId()]));
    const layer = targetLayerId();
    const nodes = payload.nodes.map((node) => ({
      ...structuredClone(node),
      id: mapping.get(node.id) ?? newCanvasId(),
      x: node.x + dx,
      y: node.y + dy,
      coach: { ...node.coach, layer },
    }));
    let next = addNodes(docRef.current, nodes);
    for (const edge of payload.edges) {
      const fromNode = mapping.get(edge.fromNode);
      const toNode = mapping.get(edge.toNode);
      if (fromNode && toNode) next = addEdge(next, { ...edge, fromNode, toNode });
    }
    commit(next, docRef.current);
    select(nodes.map((node) => node.id));
  };

  const relink = (nodeId: string, vaultPath: string) => {
    commit(
      updateNode(docRef.current, nodeId, (node) =>
        node.type === "file" ? { ...node, file: vaultPath } : node,
      ),
      docRef.current,
    );
  };

  const copyAgain = async (nodeId: string, origin: string) => {
    setBusy("Copying the original again…");
    try {
      const result = await importAssets([{ kind: "path", path: origin }]);
      const item = result.items[0];
      if (!item?.ok) throw new Error(item?.reason ?? "The original could not be copied.");
      relink(nodeId, item.vaultPath);
    } catch (error) {
      onMessage(error instanceof Error ? error.message : "The original could not be copied.");
    } finally {
      setBusy("");
    }
  };

  const chooseFile = async (nodeId: string | null, accept: "image" | "pdf" | "any" = "any") => {
    setBusy("Choosing files…");
    try {
      const result = await window.lattice.localWorkspace.pickCanvasAssets({
        desktopId,
        canvasPath: relativePath,
        accept,
      });
      if (!result) return;
      if (nodeId) {
        const item = result.items.find((candidate) => candidate.ok);
        if (item?.ok) relink(nodeId, item.vaultPath);
        else onMessage(result.items[0]?.ok === false ? result.items[0].reason : "No file chosen.");
        return;
      }
      const { built, fitLater } = await nodesForImports(result.items);
      insertNodes(built, undefined, fitLater);
    } catch (error) {
      onMessage(workspaceErrorMessage(error, "Those files could not be added to the board."));
    } finally {
      setBusy("");
    }
  };

  const recordNatural = useCallback(
    (nodeId: string, size: CanvasSize) => {
      setNaturalSizes((current) =>
        current[nodeId]?.width === size.width && current[nodeId]?.height === size.height
          ? current
          : { ...current, [nodeId]: size },
      );
      if (!pendingFit.current.has(nodeId)) return;
      pendingFit.current.delete(nodeId);
      const node = docRef.current.nodes.find((candidate) => candidate.id === nodeId);
      if (!node) return;
      const fitted = defaultNodeSize(canvasNodeKind(node), size);
      commit(
        updateNode(docRef.current, nodeId, (current) => ({
          ...current,
          ...fitted,
          coach: { ...current.coach, natural: size },
        })),
        null,
      );
    },
    [commit],
  );

  const resetToNatural = () => {
    const before = docRef.current;
    let next = before;
    for (const id of selection) {
      const node = nodeById.get(id);
      const natural = node?.coach?.natural ?? naturalSizes[id];
      if (!node || !natural) continue;
      const size = defaultNodeSize(canvasNodeKind(node), natural, 100_000);
      next = updateNode(next, id, (current) => ({ ...current, ...size }));
    }
    if (next !== before) commit(next, before);
  };

  const setNodeColor = (color: string | undefined) => {
    if (!selection.size && !selectedEdge) return;
    const before = docRef.current;
    let next = before;
    for (const id of selection) {
      next = updateNode(next, id, (node) => {
        const { color: _previous, ...rest } = node;
        return color ? { ...rest, color } : (rest as CoachCanvasNode);
      });
    }
    if (selectedEdge)
      next = {
        ...next,
        edges: next.edges.map((edge) =>
          edge.id === selectedEdge
            ? { ...edge, ...(color ? { color } : { color: undefined }) }
            : edge,
        ),
      };
    commit(next, before);
  };

  const zoomTo = (next: CanvasViewport) => setViewport(next);
  const zoomIn = () =>
    zoomTo(zoomStep(viewportRef.current, { x: stageSize.width / 2, y: stageSize.height / 2 }, 1));
  const zoomOut = () =>
    zoomTo(zoomStep(viewportRef.current, { x: stageSize.width / 2, y: stageSize.height / 2 }, -1));
  const zoomReset = () =>
    zoomTo(zoomAround(viewportRef.current, { x: stageSize.width / 2, y: stageSize.height / 2 }, 1));
  const fitAll = () =>
    zoomTo(
      fitViewport(unionBounds(doc.nodes.filter((node) => isNodeVisible(doc, node))), stageSize),
    );
  const fitSelection = () => {
    if (selectionBounds) zoomTo(fitViewport(selectionBounds, stageSize, 96, 2));
  };

  // --- pointer interaction ------------------------------------------------------------------

  const startDrag = (next: Drag) => {
    dragRef.current = next;
    setDrag(next);
  };
  const updateDrag = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    const stage = stageRef.current;
    if (!stage) return;
    const target = event.target as HTMLElement;
    if (isEditableTarget(target) || target.closest("button, a, select")) return;
    stage.focus({ preventScroll: true });
    const point = stagePoint(stage, event.clientX, event.clientY);
    const world = screenToWorld(viewportRef.current, point);
    const middle = event.button === 1;
    if (event.button !== 0 && !middle) return;
    event.preventDefault();
    stage.setPointerCapture(event.pointerId);
    if (editingId && !target.closest(`[data-node-id="${CSS.escape(editingId)}"]`)) {
      finishTextEdit();
    }
    if (middle || panning) {
      startDrag({
        kind: "pan",
        startX: event.clientX,
        startY: event.clientY,
        origin: viewportRef.current,
      });
      return;
    }
    const handle = target.closest<HTMLElement>("[data-handle]")?.dataset.handle as
      | ResizeHandle
      | undefined;
    if (handle && selection.size === 1) {
      const id = [...selection][0] as string;
      const node = nodeById.get(id);
      if (!node) return;
      const kind = canvasNodeKind(node);
      startDrag({
        kind: "resize",
        id,
        handle,
        original: { x: node.x, y: node.y, width: node.width, height: node.height },
        start: world,
        before: docRef.current,
        keepAspect: (kind === "image" || kind === "pdf") !== event.shiftKey,
      });
      return;
    }
    const connector = target.closest<HTMLElement>("[data-connector]")?.dataset.connector as
      | CanvasSide
      | undefined;
    if (connector && selection.size === 1) {
      startDrag({
        kind: "connect",
        fromId: [...selection][0] as string,
        fromSide: connector,
        current: world,
      });
      return;
    }
    if (tool === "text") {
      addTextNode("", world, true);
      setTool("select");
      return;
    }
    if (tool === "frame") {
      startDrag({ kind: "frame", start: world, current: world });
      return;
    }
    const edgeElement = target.closest<HTMLElement>("[data-edge-id]");
    if (edgeElement?.dataset.edgeId) {
      setSelection(new Set());
      setSelectedEdge(edgeElement.dataset.edgeId);
      return;
    }
    const nodeElement = target.closest<HTMLElement>("[data-node-id]");
    const nodeId = nodeElement?.dataset.nodeId;
    const node = nodeId ? nodeById.get(nodeId) : undefined;
    if (node && !isNodeLocked(doc, node)) {
      let ids: Set<string>;
      if (event.shiftKey) {
        ids = new Set(selection);
        if (ids.has(node.id)) ids.delete(node.id);
        else ids.add(node.id);
      } else ids = selection.has(node.id) ? new Set(selection) : new Set([node.id]);
      setSelection(ids);
      setSelectedEdge(null);
      if (editingId === node.id) return;
      const moving = nodesCarriedByGroups(docRef.current, ids);
      for (const id of moving) {
        const candidate = nodeById.get(id);
        if (!candidate || isNodeLocked(doc, candidate)) moving.delete(id);
      }
      startDrag({
        kind: "move",
        ids: moving,
        start: world,
        before: docRef.current,
        moved: false,
        guides: [],
      });
      return;
    }
    startDrag({ kind: "marquee", start: world, current: world, additive: event.shiftKey });
    if (!event.shiftKey) {
      setSelection(new Set());
      setSelectedEdge(null);
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    const stage = stageRef.current;
    if (!current || !stage) return;
    const point = stagePoint(stage, event.clientX, event.clientY);
    const world = screenToWorld(viewportRef.current, point);
    if (current.kind === "pan") {
      setViewport(
        panBy(current.origin, event.clientX - current.startX, event.clientY - current.startY),
      );
      return;
    }
    if (current.kind === "move") {
      let dx = Math.round(world.x - current.start.x);
      let dy = Math.round(world.y - current.start.y);
      const moved = current.moved || Math.abs(dx) + Math.abs(dy) > 2 / viewportRef.current.zoom;
      let guides: SnapGuide[] = [];
      if (moved && !event.altKey) {
        const movingNodes = current.before.nodes.filter((node) => current.ids.has(node.id));
        const box = unionBounds(movingNodes);
        if (box) {
          const others = current.before.nodes
            .filter((node) => !current.ids.has(node.id) && isNodeVisible(current.before, node))
            .map((node) => ({ x: node.x, y: node.y, width: node.width, height: node.height }));
          const snapped = snapBounds(
            { ...box, x: box.x + dx, y: box.y + dy },
            others,
            viewportRef.current.zoom,
          );
          dx += snapped.dx;
          dy += snapped.dy;
          guides = snapped.guides;
        }
      }
      updateDrag({ ...current, moved, guides });
      if (moved) setDoc(moveNodes(current.before, current.ids, dx, dy));
      return;
    }
    if (current.kind === "resize") {
      const bounds = resizeBounds(
        current.original,
        current.handle,
        world.x - current.start.x,
        world.y - current.start.y,
        { keepAspect: current.keepAspect !== event.shiftKey, fromCenter: event.altKey },
      );
      setDoc(updateNode(current.before, current.id, (node) => ({ ...node, ...bounds })));
      return;
    }
    if (current.kind === "marquee" || current.kind === "frame" || current.kind === "connect") {
      updateDrag({ ...current, current: world });
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    const stage = stageRef.current;
    updateDrag(null);
    if (!current || !stage) return;
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
    if (current.kind === "move") {
      if (current.moved) commit(docRef.current, current.before);
      return;
    }
    if (current.kind === "resize") {
      if (docRef.current !== current.before) commit(docRef.current, current.before);
      return;
    }
    if (current.kind === "marquee") {
      const rect = normalizeRect(current.start, current.current);
      if (rect.width < 3 && rect.height < 3) return;
      const hits = nodesInRect(docRef.current, rect).filter(
        (node) => node.type !== "group" || rect.width * rect.height > node.width * node.height,
      );
      const ids = new Set(current.additive ? selection : []);
      for (const node of hits) ids.add(node.id);
      setSelection(ids);
      return;
    }
    if (current.kind === "frame") {
      const rect = normalizeRect(current.start, current.current);
      addFrame(
        rect.width < 8 && rect.height < 8
          ? { x: rect.x, y: rect.y, ...defaultNodeSize("group") }
          : rect,
      );
      setTool("select");
      return;
    }
    if (current.kind === "connect") {
      const point = stagePoint(stage, event.clientX, event.clientY);
      const world = screenToWorld(viewportRef.current, point);
      const targetElement = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-node-id]");
      const targetId = targetElement?.dataset.nodeId;
      const target = targetId ? nodeById.get(targetId) : undefined;
      void world;
      if (target && target.id !== current.fromId) {
        commit(
          addEdge(docRef.current, {
            fromNode: current.fromId,
            fromSide: current.fromSide,
            toNode: target.id,
            toEnd: "arrow",
          }),
          docRef.current,
        );
      }
    }
  };

  const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (disabled) return;
    const target = event.target as HTMLElement;
    if (isEditableTarget(target) || target.closest("button, a")) return;
    // Pointer capture during the first click retargets the click pair to the stage, so the
    // model is asked what sits under the pointer instead of trusting the event target.
    const stage = stageRef.current;
    if (!stage) return;
    const node = nodeAtPoint(
      docRef.current,
      screenToWorld(viewportRef.current, stagePoint(stage, event.clientX, event.clientY)),
      { includeLocked: true },
    );
    if (node?.type === "text" && !isNodeLocked(doc, node)) {
      beginTextEdit(node.id);
      return;
    }
    if (node?.type === "group") {
      const label = window.prompt("Frame label", node.label ?? "");
      if (label !== null)
        commit(
          updateNode(docRef.current, node.id, (current) =>
            current.type === "group" ? { ...current, label: label.trim().slice(0, 300) } : current,
          ),
          docRef.current,
        );
      return;
    }
    if (node?.type === "file") {
      const fileEntryPath = node.file.startsWith(`Desktops/${folderName}/`)
        ? node.file.slice(`Desktops/${folderName}/`.length)
        : null;
      const entry = entries.find((candidate) => candidate.relativePath === fileEntryPath);
      if (entry) onOpenEntry(entry);
      return;
    }
    if (node?.type === "link") onOpenUrl(node.url);
    if (!node && stageRef.current) {
      const world = screenToWorld(
        viewportRef.current,
        stagePoint(stageRef.current, event.clientX, event.clientY),
      );
      addTextNode("", world, true);
    }
  };

  // --- keyboard -------------------------------------------------------------------------------

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const meta = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (isEditableTarget(event.target)) {
      if (event.key === "Escape" && editingId) {
        event.stopPropagation();
        finishTextEdit();
        stageRef.current?.focus();
      }
      if (meta && key === "enter" && editingId) {
        event.preventDefault();
        finishTextEdit();
        stageRef.current?.focus();
      }
      return;
    }
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (meta && !event.altKey) {
      if (key === "z" && !event.shiftKey) return handled(), undo();
      if ((key === "z" && event.shiftKey) || key === "y") return handled(), redo();
      if (key === "a") return handled(), selectAll();
      if (key === "d") {
        handled();
        const result = duplicateNodes(docRef.current, selection);
        if (result.ids.length) {
          commit(result.document, docRef.current);
          select(result.ids);
        }
        return;
      }
      if (key === "c") return handled(), copySelection();
      if (key === "x") {
        handled();
        copySelection();
        deleteSelection();
        return;
      }
      if (key === "v") {
        // Let the paste event carry the payload; only keep the shell from pasting files too.
        event.stopPropagation();
        return;
      }
      if (key === "0") return handled(), zoomReset();
      if (key === "=" || key === "+") return handled(), zoomIn();
      if (key === "-") return handled(), zoomOut();
      if (key === "1") return handled(), fitAll();
      if (key === "2") return handled(), fitSelection();
      if (key === "l") {
        handled();
        const nodes = selectedNodes;
        if (!nodes.length) return;
        const lock = !nodes.every((node) => node.coach?.locked);
        commit(updateNodeMeta(docRef.current, selection, { locked: lock }), docRef.current);
        return;
      }
      if (key === "g") {
        handled();
        if (selectionBounds)
          addFrame({
            x: selectionBounds.x - 24,
            y: selectionBounds.y - 48,
            width: selectionBounds.width + 48,
            height: selectionBounds.height + 72,
          });
        return;
      }
      if (key === "[" || key === "]") {
        handled();
        const command: ZOrderCommand =
          key === "]"
            ? event.shiftKey
              ? "front"
              : "forward"
            : event.shiftKey
              ? "back"
              : "backward";
        commit(reorderNodes(docRef.current, selection, command), docRef.current);
        return;
      }
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") return handled(), deleteSelection();
    if (event.key === "Escape") {
      handled();
      if (dragRef.current) {
        if (dragRef.current.kind === "move" || dragRef.current.kind === "resize")
          setDoc(dragRef.current.before);
        updateDrag(null);
        return;
      }
      if (tool !== "select") setTool("select");
      else {
        setSelection(new Set());
        setSelectedEdge(null);
      }
      return;
    }
    if (event.key === "Enter" && selection.size === 1) {
      const node = nodeById.get([...selection][0] as string);
      if (node?.type === "text") return handled(), beginTextEdit(node.id);
    }
    if (event.key.startsWith("Arrow") && selection.size) {
      handled();
      const step = event.shiftKey ? 10 : 1;
      const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
      const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
      const movable = [...selection].filter((id) => {
        const node = nodeById.get(id);
        return node && !isNodeLocked(doc, node);
      });
      commit(moveNodes(docRef.current, movable, dx, dy), docRef.current);
      return;
    }
    if (!event.altKey && !event.shiftKey) {
      if (key === "v") return handled(), setTool("select");
      if (key === "h") return handled(), setTool("hand");
      if (key === "t") return handled(), setTool("text");
      if (key === "f") return handled(), setTool("frame");
    }
  };

  // --- paste & drop ---------------------------------------------------------------------------

  const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    if (disabled || isEditableTarget(event.target)) return;
    const data = event.clipboardData;
    event.preventDefault();
    event.stopPropagation();
    const files = [...data.files];
    if (files.length) {
      void addDroppedFiles(files);
      return;
    }
    const text = data.getData("text/plain");
    if (text.startsWith(CLIPBOARD_MARKER)) {
      try {
        const payload = JSON.parse(text.slice(CLIPBOARD_MARKER.length, -1)) as {
          nodes: CoachCanvasNode[];
          edges: CoachCanvasEdge[];
        };
        pasteInternal(payload);
      } catch {
        pasteInternal();
      }
      return;
    }
    if (text.trim()) {
      addPastedText(text);
      return;
    }
    void (async () => {
      const paths = await window.lattice.localWorkspace.clipboardFiles();
      if (paths.length) await addImportItems(paths.map((path) => ({ kind: "path", path })));
      else if (internalClipboard) pasteInternal();
      else onMessage("Nothing to paste. Copy an image, some text, a link, or files first.");
    })();
  };

  const handleDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (disabled) return;
    const types = event.dataTransfer.types;
    if (
      !types.includes("Files") &&
      !types.includes(WORKSPACE_ENTRY_DRAG_TYPE) &&
      !types.includes("text/uri-list") &&
      !types.includes("text/plain")
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = types.includes(WORKSPACE_ENTRY_DRAG_TYPE) ? "link" : "copy";
    if (!dropActive) setDropActive(true);
  };

  const handleDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    event.stopPropagation();
    setDropActive(false);
    const stage = stageRef.current;
    if (!stage) return;
    const anchor = screenToWorld(
      viewportRef.current,
      stagePoint(stage, event.clientX, event.clientY),
    );
    const entryPath = event.dataTransfer.getData(WORKSPACE_ENTRY_DRAG_TYPE);
    if (entryPath) {
      const entry = entries.find((candidate) => candidate.relativePath === entryPath);
      if (entry?.kind === "file") addReference(entry, anchor);
      else onMessage("Drop a file, not a folder, to reference it on the board.");
      return;
    }
    const files = [...event.dataTransfer.files];
    if (files.length) {
      void addDroppedFiles(files, anchor);
      return;
    }
    const uri = event.dataTransfer.getData("text/uri-list").split(/\r?\n/).find(Boolean);
    const text = uri || event.dataTransfer.getData("text/plain");
    if (text) addPastedText(text, anchor);
  };

  // --- render ---------------------------------------------------------------------------------

  const layerOf = (node: CoachCanvasNode) =>
    doc.coach.layers.find((layer) => layer.id === node.coach?.layer) ?? doc.coach.layers[0];

  // biome-ignore lint/correctness/useExhaustiveDependencies: callbacks read the latest document through refs.
  const cardContext = useMemo(
    () => ({
      desktopId,
      folderName,
      entries,
      documents,
      zoom,
      onOpenEntry,
      onOpenUrl,
      onNatural: recordNatural,
      onRelink: relink,
      onCopyAgain: (nodeId: string, origin: string) => void copyAgain(nodeId, origin),
      onChooseFile: (nodeId: string) => void chooseFile(nodeId),
      onPage: (nodeId: string, page: number) =>
        commit(updateNodeMeta(docRef.current, [nodeId], { page }), docRef.current),
    }),
    [desktopId, folderName, entries, documents, zoom, onOpenEntry, onOpenUrl, recordNatural],
  );

  const studyZoom = (node: CoachCanvasNode) =>
    typeof node.coach?.contentZoom === "number" && Number.isFinite(node.coach.contentZoom)
      ? Math.max(0.5, Math.min(2, node.coach.contentZoom))
      : 1;
  const studyContent = (node: CoachCanvasNode, content: React.ReactNode) => {
    const embed = node.type === "link" ? studyEmbed(node.url) : null;
    const live = Boolean(embed && liveStudyLink === node.id);
    return (
      <div className="cv-study-item-content">
        {node.type === "link" && (
          <div className="cv-study-link-bar">
            {embed && (
              <button
                type="button"
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => setLiveStudyLink(live ? null : node.id)}
              >
                {live ? "Close preview" : "Load preview"}
              </button>
            )}
            <button
              type="button"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => onOpenUrl(node.url)}
            >
              Open in browser
            </button>
          </div>
        )}
        <div className="cv-study-content-scroll">
          <div className="cv-study-scaled" style={{ zoom: studyZoom(node) }}>
            {live && embed ? (
              <iframe
                title={canvasNodeTitle(node)}
                src={embed}
                sandbox="allow-scripts"
                referrerPolicy="no-referrer"
                className="cv-study-frame"
              />
            ) : (
              content
            )}
          </div>
        </div>
      </div>
    );
  };
  const renderStudyListItem = (node: CoachCanvasNode) => {
    if (node.type === "text")
      return studyContent(node, <WorkspaceMarkdown content={node.text} onLink={onOpenUrl} />);
    if (node.type === "file")
      return studyContent(
        node,
        <FileNodeCard node={node} context={{ ...cardContext, selected: true, fullNote: true }} />,
      );
    if (node.type === "link") return studyContent(node, <p>{node.url}</p>);
    return null;
  };

  const renderNode = (node: CoachCanvasNode) => {
    const kind = canvasNodeKind(node);
    const selected = selection.has(node.id);
    const locked = isNodeLocked(doc, node);
    const color = colorValue(node.color);
    const presentation = study && node.type !== "group";
    const compact = presentation && node.coach?.compact === true;
    const style: CSSProperties = {
      left: node.x,
      top: node.y,
      width: node.width,
      height: node.height,
      opacity: node.coach?.opacity ?? 1,
      ...(color ? ({ "--cv-color": color } as CSSProperties) : {}),
    };
    let content: React.ReactNode;
    if (node.type === "text") {
      content =
        editingId === node.id ? (
          <textarea
            className="cv-text-editor"
            aria-label="Edit text"
            value={node.text}
            // biome-ignore lint/a11y/noAutofocus: the editor opens on an explicit double-click.
            autoFocus
            onChange={(event) =>
              setDoc(
                updateNode(docRef.current, node.id, (current) =>
                  current.type === "text" ? { ...current, text: event.target.value } : current,
                ),
              )
            }
            onBlur={finishTextEdit}
            onFocus={(event) => {
              const end = event.currentTarget.value.length;
              event.currentTarget.setSelectionRange(end, end);
            }}
            onPointerDown={(event) => event.stopPropagation()}
          />
        ) : (
          <div className="cv-card cv-card-text" data-kind="text">
            {node.text.trim() ? (
              <WorkspaceMarkdown content={node.text} onLink={(target) => onOpenUrl(target)} />
            ) : (
              <p className="cv-muted">Double-click to write</p>
            )}
          </div>
        );
    } else if (node.type === "group") {
      content = (
        <div className="cv-card cv-card-group" data-kind="group">
          <span className="cv-group-label">{node.label?.trim() || "Frame"}</span>
        </div>
      );
    } else if (node.type === "link" && study) {
      content = <p className="cv-study-url">{node.url}</p>;
    } else if (node.type === "link") {
      content = (
        <LinkNodeCard
          node={node}
          desktopId={desktopId}
          selected={selected}
          capturing={capturing.has(node.id)}
          onOpen={onOpenUrl}
          onCapture={(id) => void captureLink(id, node.url)}
        />
      );
    } else {
      content = (
        <FileNodeCard node={node} context={{ ...cardContext, selected, fullNote: study }} />
      );
    }
    return (
      <div
        key={node.id}
        className="cv-node"
        data-node-id={node.id}
        data-kind={kind}
        data-selected={selected ? "true" : undefined}
        data-locked={locked ? "true" : undefined}
        data-editing={editingId === node.id ? "true" : undefined}
        style={style}
      >
        {presentation ? (
          <div className="cv-study-item">
            <header className="cv-study-item-header">
              <strong title={canvasNodeTitle(node)}>{canvasNodeTitle(node)}</strong>
              {!compact && (
                <>
                  <button
                    type="button"
                    aria-label="Zoom item out"
                    disabled={disabled || locked || studyZoom(node) <= 0.5}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() =>
                      setStudyPresentation(node.id, {
                        contentZoom: Math.max(0.5, studyZoom(node) - 0.1),
                      })
                    }
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom item in"
                    disabled={disabled || locked || studyZoom(node) >= 2}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() =>
                      setStudyPresentation(node.id, {
                        contentZoom: Math.min(2, studyZoom(node) + 0.1),
                      })
                    }
                  >
                    +
                  </button>
                </>
              )}
              <button
                type="button"
                aria-label={compact ? "Expand item" : "Compact item"}
                disabled={disabled || locked || editingId === node.id}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => toggleStudyCompact(node)}
              >
                {compact ? "Expand" : "Compact"}
              </button>
            </header>
            {!compact && (editingId === node.id ? content : studyContent(node, content))}
          </div>
        ) : (
          content
        )}
      </div>
    );
  };

  const renderEdges = () => {
    const items = doc.edges
      .map((edge) => {
        const from = nodeById.get(edge.fromNode);
        const to = nodeById.get(edge.toNode);
        if (!from || !to || !isNodeVisible(doc, from) || !isNodeVisible(doc, to)) return null;
        const geometry = edgeGeometry(from, to, edge.fromSide, edge.toSide);
        return { edge, geometry };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
    const live = drag?.kind === "connect" ? nodeById.get(drag.fromId) : undefined;
    return (
      <svg className="cv-edges" aria-hidden="true">
        <title>Connections</title>
        {items.map(({ edge, geometry }) => {
          const stroke = edgeStroke(edge);
          const arrow = (angle: number, point: CanvasPoint) => {
            const size = 10;
            const left = {
              x: point.x - size * Math.cos(angle - Math.PI / 6),
              y: point.y - size * Math.sin(angle - Math.PI / 6),
            };
            const right = {
              x: point.x - size * Math.cos(angle + Math.PI / 6),
              y: point.y - size * Math.sin(angle + Math.PI / 6),
            };
            return `M ${left.x} ${left.y} L ${point.x} ${point.y} L ${right.x} ${right.y}`;
          };
          return (
            <g
              key={edge.id}
              className="cv-edge"
              data-edge-id={edge.id}
              data-selected={selectedEdge === edge.id ? "true" : undefined}
              style={{ color: stroke }}
            >
              <path className="cv-edge-hit" d={geometry.path} />
              <path className="cv-edge-line" d={geometry.path} />
              {(edge.toEnd ?? "arrow") === "arrow" && (
                <path className="cv-edge-arrow" d={arrow(geometry.endAngle, geometry.end)} />
              )}
              {edge.fromEnd === "arrow" && (
                <path className="cv-edge-arrow" d={arrow(geometry.startAngle, geometry.start)} />
              )}
              {edge.label && (
                <text x={geometry.middle.x} y={geometry.middle.y} className="cv-edge-label">
                  {edge.label}
                </text>
              )}
            </g>
          );
        })}
        {live && drag?.kind === "connect" && (
          <path
            className="cv-edge-live"
            d={`M ${handlePoint(live, drag.fromSide === "top" ? "n" : drag.fromSide === "bottom" ? "s" : drag.fromSide === "left" ? "w" : "e").x} ${handlePoint(live, drag.fromSide === "top" ? "n" : drag.fromSide === "bottom" ? "s" : drag.fromSide === "left" ? "w" : "e").y} L ${drag.current.x} ${drag.current.y}`}
          />
        )}
      </svg>
    );
  };

  const renderOverlay = () => {
    const single = selection.size === 1 ? selectedNodes[0] : undefined;
    const singleLocked = single ? isNodeLocked(doc, single) : false;
    return (
      <div className="cv-overlay" aria-hidden="true">
        {selectedNodes.map((node) => {
          const rect = toScreenRect(node);
          return (
            <div
              key={node.id}
              className="cv-selection-box"
              data-locked={isNodeLocked(doc, node) ? "true" : undefined}
              style={rect}
            />
          );
        })}
        {selection.size > 1 && selectionBounds && (
          <div className="cv-selection-union" style={toScreenRect(selectionBounds)} />
        )}
        {single && !singleLocked && editingId !== single.id && (
          <>
            {RESIZE_HANDLES.map((handle) => {
              const point = worldToScreen(viewport, handlePoint(single, handle));
              return (
                <div
                  key={handle}
                  className="cv-handle"
                  data-handle={handle}
                  style={{ left: point.x, top: point.y }}
                />
              );
            })}
            {(["top", "right", "bottom", "left"] as CanvasSide[]).map((side) => {
              const handle: ResizeHandle =
                side === "top" ? "n" : side === "bottom" ? "s" : side === "left" ? "w" : "e";
              const point = worldToScreen(viewport, handlePoint(single, handle));
              const offset = 18;
              const style = {
                left: point.x + (side === "left" ? -offset : side === "right" ? offset : 0),
                top: point.y + (side === "top" ? -offset : side === "bottom" ? offset : 0),
              };
              return (
                <div
                  key={side}
                  className="cv-connector"
                  data-connector={side}
                  title="Drag to connect"
                  style={style}
                />
              );
            })}
          </>
        )}
        {drag?.kind === "marquee" &&
          (() => {
            const rect = normalizeRect(drag.start, drag.current);
            return <div className="cv-marquee" style={toScreenRect(rect)} />;
          })()}
        {drag?.kind === "frame" &&
          (() => {
            const rect = normalizeRect(drag.start, drag.current);
            return <div className="cv-frame-preview" style={toScreenRect(rect)} />;
          })()}
        {drag?.kind === "move" &&
          drag.guides.map((guide) => {
            const from = worldToScreen(
              viewport,
              guide.axis === "x"
                ? { x: guide.position, y: guide.from }
                : { x: guide.from, y: guide.position },
            );
            const to = worldToScreen(
              viewport,
              guide.axis === "x"
                ? { x: guide.position, y: guide.to }
                : { x: guide.to, y: guide.position },
            );
            return (
              <div
                key={`${guide.axis}-${guide.position}`}
                className="cv-guide"
                data-axis={guide.axis}
                style={
                  guide.axis === "x"
                    ? { left: from.x, top: from.y, height: to.y - from.y }
                    : { left: from.x, top: from.y, width: to.x - from.x }
                }
              />
            );
          })}
      </div>
    );
  };

  const selectionSummary =
    selection.size === 0
      ? selectedEdge
        ? "Connection selected"
        : `${doc.nodes.length} ${doc.nodes.length === 1 ? "item" : "items"}`
      : selection.size === 1
        ? `${canvasNodeKind(selectedNodes[0] as CoachCanvasNode)} · ${Math.round(selectedNodes[0]?.width ?? 0)} × ${Math.round(selectedNodes[0]?.height ?? 0)}`
        : `${selection.size} selected`;

  const cursorClass =
    drag?.kind === "pan"
      ? "is-panning"
      : panning
        ? "is-hand"
        : tool === "text"
          ? "is-text"
          : tool === "frame"
            ? "is-frame"
            : "";

  return (
    <div
      className="cv-root"
      ref={rootRef}
      data-canvas-editor
      data-study-mode={study ? layout.mode : undefined}
      data-layers-open={layersOpen ? "true" : undefined}
    >
      {study && (
        <fieldset className="cv-study-controls" aria-label="Study Board view">
          <button
            type="button"
            aria-pressed={layout.mode === "list"}
            disabled={disabled}
            onClick={() => {
              setLiveStudyLink(null);
              saveStudyLayout({ ...layout, mode: "list" });
            }}
          >
            List
          </button>
          <button
            type="button"
            aria-pressed={layout.mode === "freeboard"}
            disabled={disabled}
            onClick={() => {
              setLiveStudyLink(null);
              saveStudyLayout({ ...layout, mode: "freeboard" });
            }}
          >
            Freeboard
          </button>
          {layout.mode === "list" && (
            <>
              <button type="button" disabled={disabled} onClick={() => void chooseFile(null)}>
                Add files
              </button>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!studyInput.trim()) return;
                  addPastedText(studyInput);
                  setStudyInput("");
                }}
              >
                <input
                  aria-label="Text or link"
                  placeholder="Text or link"
                  disabled={disabled}
                  value={studyInput}
                  onChange={(event) => setStudyInput(event.target.value)}
                />
                <button type="submit" disabled={disabled || !studyInput.trim()}>
                  Add
                </button>
              </form>
            </>
          )}
        </fieldset>
      )}
      {study && layout.mode === "list" && (
        <WorkspaceStudyList
          document={doc}
          layout={layout}
          onLayout={saveStudyLayout}
          onLocate={locateStudyItem}
          renderItem={renderStudyListItem}
          disabled={disabled}
        />
      )}
      <div className="cv-body">
        <CanvasToolbar
          tool={tool}
          onTool={setTool}
          zoom={zoom}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          onZoomReset={zoomReset}
          onFit={fitAll}
          canUndo={history.past.length > 0}
          canRedo={history.future.length > 0}
          onUndo={undo}
          onRedo={redo}
          layersOpen={layersOpen}
          onToggleLayers={() => setLayersOpen(!layersOpen)}
          onAddFiles={() => void chooseFile(null)}
          onAddText={() => addTextNode("", undefined, true)}
          onAddLink={(url) => addPastedText(url)}
          onAddReference={(entry) => addReference(entry)}
          onAddFrame={() => setTool("frame")}
          entries={entries}
          disabled={disabled}
        />
        <div
          ref={stageRef}
          role="application"
          className={`cv-stage ${cursorClass}`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the board takes focus so its keyboard shortcuts and paste work.
          tabIndex={0}
          aria-label={`Board ${tab.document.name}`}
          data-drop-active={dropActive ? "true" : undefined}
          style={stageStyle}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onDragOver={handleDragOver}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
              setDropActive(false);
          }}
          onDrop={handleDrop}
          onContextMenu={(event) => event.preventDefault()}
        >
          <div className="cv-world" style={worldStyle}>
            {(!study || layout.mode === "freeboard") && visibleNodes.map(renderNode)}
            {renderEdges()}
          </div>
          {renderOverlay()}
          {doc.nodes.length === 0 && !busy && (
            <div className="cv-empty">
              <Icon name="canvas" />
              <strong>An empty board</strong>
              <p>
                Paste an image or a link, drop files from Explorer or from the file tree, or press
                <kbd>T</kbd> and click to write.
              </p>
              <div>
                <button type="button" onClick={() => void chooseFile(null, "image")}>
                  <Icon name="image" /> Add images…
                </button>
                <button type="button" onClick={() => addTextNode("", undefined, true)}>
                  <Icon name="text" /> Write a note
                </button>
              </div>
            </div>
          )}
          <footer className="cv-status">
            <span>{busy || selectionSummary}</span>
            <span>
              {formatZoom(zoom)} · Layer:{" "}
              {layerOf({ coach: { layer: activeLayerId } } as CoachCanvasNode)?.name ?? "—"}
            </span>
            <span className="cv-status-hint">
              Scroll to pan · Ctrl+scroll to zoom · Space+drag to pan · Shift for free resize
            </span>
          </footer>
        </div>
        {layersOpen && (
          <aside className="cv-side" aria-label="Board panels">
            {(selection.size > 0 || selectedEdge) && (
              <CanvasInspector
                document={doc}
                nodes={selectedNodes}
                edge={doc.edges.find((edge) => edge.id === selectedEdge) ?? null}
                naturalSizes={naturalSizes}
                onUpdateNode={(id, patch) =>
                  commit(
                    updateNode(
                      docRef.current,
                      id,
                      (node) => ({ ...node, ...patch }) as CoachCanvasNode,
                    ),
                    docRef.current,
                  )
                }
                onUpdateMeta={(patch) =>
                  commit(updateNodeMeta(docRef.current, selection, patch), docRef.current)
                }
                onUpdateEdge={(id, patch) =>
                  commit(
                    {
                      ...docRef.current,
                      edges: docRef.current.edges.map((edge) =>
                        edge.id === id ? { ...edge, ...patch } : edge,
                      ),
                    },
                    docRef.current,
                  )
                }
                onColor={setNodeColor}
                onAlign={(command: AlignCommand) =>
                  commit(alignNodes(docRef.current, selection, command), docRef.current)
                }
                onOrder={(command) =>
                  commit(reorderNodes(docRef.current, selection, command), docRef.current)
                }
                onLayer={(layerId) =>
                  commit(assignLayer(docRef.current, selection, layerId), docRef.current)
                }
                onResetSize={resetToNatural}
                onDelete={deleteSelection}
                onDuplicate={() => {
                  const result = duplicateNodes(docRef.current, selection);
                  if (result.ids.length) {
                    commit(result.document, docRef.current);
                    select(result.ids);
                  }
                }}
                onCapture={(id, url) => void captureLink(id, url)}
                onOpenUrl={onOpenUrl}
                onFit={fitSelection}
              />
            )}
            <CanvasLayersPanel
              document={doc}
              activeLayerId={activeLayerId}
              selection={selection}
              onActiveLayer={setActiveLayerId}
              onSelectNode={(id, additive) => {
                const node = nodeById.get(id);
                if (!node) return;
                const ids = additive ? new Set(selection) : new Set<string>();
                if (additive && ids.has(id)) ids.delete(id);
                else ids.add(id);
                select(ids);
                if (!additive && stageSize.width) {
                  const visible = screenToWorld(viewport, { x: 0, y: 0 });
                  const size = { width: stageSize.width / zoom, height: stageSize.height / zoom };
                  const inside =
                    node.x >= visible.x &&
                    node.y >= visible.y &&
                    node.x + node.width <= visible.x + size.width &&
                    node.y + node.height <= visible.y + size.height;
                  if (!inside)
                    setViewport({
                      ...viewport,
                      x: node.x + node.width / 2 - size.width / 2,
                      y: node.y + node.height / 2 - size.height / 2,
                    });
                }
              }}
              onAddLayer={() => {
                const result = addLayer(docRef.current);
                commit(result.document, docRef.current);
                setActiveLayerId(result.id);
              }}
              onRenameLayer={(id, name) =>
                commit(updateLayer(docRef.current, id, { name }), docRef.current)
              }
              onToggleVisible={(id) => {
                const layer = docRef.current.coach.layers.find((candidate) => candidate.id === id);
                if (layer)
                  commit(
                    updateLayer(docRef.current, id, { visible: !layer.visible }),
                    docRef.current,
                  );
              }}
              onToggleLocked={(id) => {
                const layer = docRef.current.coach.layers.find((candidate) => candidate.id === id);
                if (layer)
                  commit(
                    updateLayer(docRef.current, id, { locked: !layer.locked }),
                    docRef.current,
                  );
              }}
              onMoveLayer={(id, direction) =>
                commit(moveLayer(docRef.current, id, direction), docRef.current)
              }
              onRemoveLayer={(id) => commit(removeLayer(docRef.current, id), docRef.current)}
              onClose={() => setLayersOpen(false)}
            />
          </aside>
        )}
      </div>
    </div>
  );
}
