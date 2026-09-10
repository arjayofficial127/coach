import {
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isCoachBoard, parseCoachObject, writeCoachObject } from "../shared/coach-board";
import type {
  BrowserSourceCapture,
  BrowserState,
  PasteWorkspacePlanItem,
  PasteWorkspaceSource,
  WorkspaceDirectoryEntry,
  WorkspaceEditableFileType,
} from "../shared/contracts";
import { sourceMarkdown } from "../shared/source-capture";
import { Icon, type IconName } from "./icon";
import {
  acceptSavedDocument,
  loadWorkspaceIndex,
  noteReferences,
  parseWorkspaceOpenTabsState,
  renamedWorkspacePath,
  renameWorkspaceTabs,
  reorderWorkspaceFolderEntries,
  resolveNoteReference,
  sortWorkspaceFolderEntries,
  type WorkspaceFolderSortMode,
  type WorkspaceIndex,
  type WorkspaceTab,
  workspaceDisplayName,
  workspaceDocumentTitle,
  workspaceEntryTitle,
  workspaceErrorMessage,
  workspaceFolderCounts,
  workspaceTitle,
} from "./local-workspace-model";
import {
  type ClipboardMode,
  pasteDestination,
  planClipboardPaste,
  type WorkspaceClipboard,
} from "./workspace-clipboard-model";
import { type CanvasDocumentContext, WorkspaceDocument } from "./workspace-document";
import { WorkspaceFileRows, WorkspaceHome } from "./workspace-home";
import { WorkspacePortal } from "./workspace-portal";
import { WorkspaceSource } from "./workspace-source";
import "./workspace-studio.css";
import "./workspace-vision.css";
import "./workspace-calm.css";

type NewEntryKind = "folder" | "board" | "planner" | WorkspaceEditableFileType;
type View = "home" | "files" | "recent";
type InlineEditorSurface = "tree" | "content";
const NEW_ENTRY_OPTIONS: readonly (readonly [NewEntryKind, string])[] = [
  ["folder", "Folder"],
  ["markdown", "Markdown note"],
  ["canvas", "Canvas board"],
  ["text", "Text file"],
  ["coach", "Coach document"],
  ["board", "Coach board"],
  ["planner", "Planner"],
];
const entryIcon = (entry: Pick<WorkspaceDirectoryEntry, "kind" | "fileType">): IconName =>
  entry.kind === "folder"
    ? "folder"
    : entry.fileType === "coach"
      ? "grid"
      : entry.fileType === "canvas"
        ? "canvas"
        : entry.fileType === "image"
          ? "image"
          : entry.fileType === "pdf"
            ? "papers"
            : "file";
const newEntryIcon = (kind: NewEntryKind): IconName =>
  kind === "folder"
    ? "folder"
    : kind === "markdown" || kind === "text"
      ? "file"
      : kind === "canvas"
        ? "canvas"
        : "grid";
// Session-only copies partitioned by website profile, vault identity, and desktop.
const sessions = new Map<string, WorkspaceTab[]>();
interface WorkspaceUiSession {
  view: View;
  folder: string;
  expanded: string[];
  activePath: string | null;
  besidePath: string | null;
  chooseBeside: boolean;
  query: string;
  treeQuery: string;
  treeSearchOpen: boolean;
  connectionsOpen: boolean;
  researchOpen: boolean;
  openTools: string[];
  capture: string;
}
const uiSessions = new Map<string, WorkspaceUiSession>();
const sessionListeners = new Set<() => void>();
const pendingSaves = new Map<string, Set<string>>();
const pendingRenames = new Set<string>();
const FILES_TREE_WIDTH_STORAGE_KEY = "coach.files-tree-width.v1";
const OPEN_FILE_TABS_STORAGE_KEY = "coach.open-file-tabs.v1";
const FOLDER_ORDER_STORAGE_KEY = "coach.folder-order.v1";
const DEFAULT_FILES_TREE_WIDTH = 248;
const MIN_FILES_TREE_WIDTH = 188;
const MAX_FILES_TREE_WIDTH = 420;
const WORKSPACE_ENTRY_DRAG_TYPE = "application/x-coach-workspace-entry";
interface FolderOrderPreference {
  mode: WorkspaceFolderSortMode;
  manualOrder: string[];
}
const protectSessionDrafts = (event: BeforeUnloadEvent) => {
  if (
    [...sessions.values()].some((tabs) => tabs.some((tab) => tab.draft !== tab.document.content))
  ) {
    event.preventDefault();
    event.returnValue = "";
  }
};
if (typeof window !== "undefined") window.addEventListener("beforeunload", protectSessionDrafts);
if (import.meta.hot)
  import.meta.hot.dispose(() => window.removeEventListener("beforeunload", protectSessionDrafts));
interface Props {
  tabsTarget?: HTMLElement | null;
  tabStripOrder?: Record<string, number>;
  onTabStripItemsChange?: (ids: string[]) => void;
  onTabStripDragStart?: (id: string, event: ReactDragEvent<HTMLElement>) => void;
  onTabStripDragOver?: (id: string, event: ReactDragEvent<HTMLElement>) => void;
  onTabStripDrop?: (id: string, event: ReactDragEvent<HTMLElement>) => void;
  onTabStripDragEnd?: () => void;
  browserTabs?: BrowserState[];
  sourceTab?: BrowserState | null;
  onSourceTab?: (id: string) => Promise<void>;
  onResearchUrl?: (url: string) => Promise<void>;
  onSourceViewport?: (node: HTMLDivElement | null) => void;
  onFocus?: () => void;
  onOpenApp?: (id: "pomodoro") => void;
  desktopId: string;
  desktopName: string;
  workspaceName: string;
  sessionKey: string;
  connected: boolean;
  busy: boolean;
  onConnect: () => void;
  onRefresh: () => void;
  onReveal: () => void;
  onSettings: () => void;
  onOpenUrl: (url: string) => void;
}
export function WorkspaceStudio(props: Props) {
  return <WorkspaceSession key={`${props.sessionKey}:${props.desktopId}`} {...props} />;
}

function WorkspaceSession({
  desktopId,
  desktopName,
  sessionKey,
  connected,
  onConnect,
  onRefresh,
  onReveal,
  onSettings,
  onOpenUrl,
  tabsTarget = null,
  tabStripOrder,
  onTabStripItemsChange,
  onTabStripDragStart,
  onTabStripDragOver,
  onTabStripDrop,
  onTabStripDragEnd,
  browserTabs = [],
  sourceTab = null,
  onSourceTab,
  onResearchUrl,
  onSourceViewport,
  onOpenApp,
}: Props) {
  const cacheKey = `${sessionKey}:${desktopId}`;
  const cachedUi = uiSessions.get(cacheKey);
  const cachedTabs = sessions.get(cacheKey) ?? [];
  const openTabsStorageKey = `${OPEN_FILE_TABS_STORAGE_KEY}:${cacheKey}`;
  const folderOrderStorageKey = `${FOLDER_ORDER_STORAGE_KEY}:${cacheKey}`;
  const [index, setIndex] = useState<WorkspaceIndex | null>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [view, setView] = useState<View>(cachedUi?.view ?? (cachedTabs.length ? "files" : "home"));
  const [connectionsOpen, setConnectionsOpen] = useState(cachedUi?.connectionsOpen ?? false);
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [openTools, setOpenTools] = useState<Set<string>>(() => new Set(cachedUi?.openTools ?? []));
  const handleToolsOpen = useCallback((path: string, open: boolean) => {
    setOpenTools((current) => {
      if (current.has(path) === open) return current;
      const next = new Set(current);
      if (open) next.add(path);
      else next.delete(path);
      return next;
    });
  }, []);
  const [researchOpen, setResearchOpen] = useState(cachedUi?.researchOpen ?? false);
  const [folder, setFolder] = useState(cachedUi?.folder ?? "");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(cachedUi?.expanded ?? [""]));
  const [query, setQuery] = useState(cachedUi?.query ?? "");
  const [treeQuery, setTreeQuery] = useState(cachedUi?.treeQuery ?? "");
  const [treeSearchOpen, setTreeSearchOpen] = useState(cachedUi?.treeSearchOpen ?? false);
  const [treeHeaderMenu, setTreeHeaderMenu] = useState(false);
  const [lastIndexedAt, setLastIndexedAt] = useState(() => Date.now());
  const [newMenu, setNewMenu] = useState(false);
  const [folderMenuPath, setFolderMenuPath] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<WorkspaceClipboard | null>(null);
  const [selected, setSelected] = useState<WorkspaceDirectoryEntry | null>(null);
  const [pastePlan, setPastePlan] = useState<{
    sources: PasteWorkspaceSource[];
    plan: PasteWorkspacePlanItem[];
    conflicts: number;
    destination: string;
    operation: ClipboardMode;
  } | null>(null);
  const [pasting, setPasting] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [folderDetailsPath, setFolderDetailsPath] = useState<string | null>(null);
  const [folderOrdering, setFolderOrdering] = useState<Record<string, FolderOrderPreference>>(
    () => {
      try {
        const parsed = JSON.parse(localStorage.getItem(folderOrderStorageKey) ?? "{}") as Record<
          string,
          Partial<FolderOrderPreference>
        >;
        const modes: WorkspaceFolderSortMode[] = [
          "name-asc",
          "name-desc",
          "type",
          "modified-desc",
          "modified-asc",
          "manual",
        ];
        return Object.fromEntries(
          Object.entries(parsed)
            .filter(([, preference]) => modes.includes(preference.mode as WorkspaceFolderSortMode))
            .map(([path, preference]) => [
              path,
              {
                mode: preference.mode as WorkspaceFolderSortMode,
                manualOrder: Array.isArray(preference.manualOrder)
                  ? preference.manualOrder.filter(
                      (entry): entry is string => typeof entry === "string",
                    )
                  : [],
              },
            ]),
        );
      } catch {
        return {};
      }
    },
  );
  const [draggedFolderPath, setDraggedFolderPath] = useState<string | null>(null);
  const [draggedEntryPath, setDraggedEntryPath] = useState<string | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [filesTreeWidth, setFilesTreeWidth] = useState(() => {
    try {
      const stored = Number(localStorage.getItem(`${FILES_TREE_WIDTH_STORAGE_KEY}:${desktopId}`));
      return Number.isFinite(stored)
        ? Math.min(MAX_FILES_TREE_WIDTH, Math.max(MIN_FILES_TREE_WIDTH, stored))
        : DEFAULT_FILES_TREE_WIDTH;
    } catch {
      return DEFAULT_FILES_TREE_WIDTH;
    }
  });
  const [newKind, setNewKind] = useState<NewEntryKind | null>(null);
  const [newName, setNewName] = useState("");
  const [newParentPath, setNewParentPath] = useState<string | null>(null);
  const [newSurface, setNewSurface] = useState<InlineEditorSurface>("content");
  const [tabs, setTabs] = useState<WorkspaceTab[]>(cachedTabs);
  const tabsRestored = useRef(sessions.has(cacheKey));
  useEffect(() => {
    onTabStripItemsChange?.(tabs.map((tab) => `file:${tab.document.relativePath}`));
  }, [onTabStripItemsChange, tabs]);
  const tabsRef = useRef(tabs);
  const [activePath, setActivePath] = useState<string | null>(
    cachedUi?.activePath && tabs.some((tab) => tab.document.relativePath === cachedUi.activePath)
      ? cachedUi.activePath
      : (tabs[0]?.document.relativePath ?? null),
  );
  const [besidePath, setBesidePath] = useState<string | null>(cachedUi?.besidePath ?? null);
  const [chooseBeside, setChooseBeside] = useState(cachedUi?.chooseBeside ?? false);
  const [savingPaths, setSavingPaths] = useState<Set<string>>(
    pendingSaves.get(cacheKey) ?? new Set(),
  );
  const savingRef = useRef(pendingSaves.get(cacheKey) ?? new Set<string>());
  pendingSaves.set(cacheKey, savingRef.current);
  const openingRef = useRef(new Set<string>());
  const mounted = useRef(true);
  const indexing = useRef<AbortController | null>(null);
  const [creating, setCreating] = useState(false);
  const [capture, setCapture] = useState(cachedUi?.capture ?? "");
  const [captureBusy, setCaptureBusy] = useState(false);
  const [reloadPath, setReloadPath] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<WorkspaceDirectoryEntry | null>(null);
  const [renameSurface, setRenameSurface] = useState<InlineEditorSurface>("content");
  const [renameTitle, setRenameTitle] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renaming, setRenaming] = useState(pendingRenames.has(cacheKey));
  const createInput = useRef<HTMLInputElement>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    uiSessions.set(cacheKey, {
      view,
      folder,
      expanded: [...expanded],
      activePath,
      besidePath,
      chooseBeside,
      query,
      treeQuery,
      treeSearchOpen,
      connectionsOpen,
      researchOpen,
      openTools: [...openTools],
      capture,
    });
  }, [
    activePath,
    besidePath,
    cacheKey,
    chooseBeside,
    connectionsOpen,
    capture,
    expanded,
    folder,
    openTools,
    query,
    researchOpen,
    treeQuery,
    treeSearchOpen,
    view,
  ]);
  useEffect(() => {
    try {
      localStorage.setItem(`${FILES_TREE_WIDTH_STORAGE_KEY}:${desktopId}`, String(filesTreeWidth));
    } catch {
      // The current Files-pane width remains usable when storage is unavailable.
    }
  }, [desktopId, filesTreeWidth]);
  useEffect(() => {
    try {
      localStorage.setItem(folderOrderStorageKey, JSON.stringify(folderOrdering));
    } catch {
      // Folder ordering remains usable for the current session when storage is unavailable.
    }
  }, [folderOrderStorageKey, folderOrdering]);
  const startFilesTreeResize = (event: ReactPointerEvent<HTMLHRElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = filesTreeWidth;
    const resize = (moveEvent: PointerEvent) => {
      const next = Math.min(
        MAX_FILES_TREE_WIDTH,
        Math.max(MIN_FILES_TREE_WIDTH, startWidth + moveEvent.clientX - startX),
      );
      setFilesTreeWidth(next);
    };
    const finish = () => {
      window.removeEventListener("pointermove", resize);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", resize);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };
  useEffect(() => {
    if (newKind) {
      createInput.current?.focus();
      createInput.current?.select();
      createInput.current?.scrollIntoView({ block: "nearest" });
    }
  }, [newKind]);
  useEffect(() => {
    if (renameTarget) {
      renameInput.current?.focus();
      renameInput.current?.select();
      renameInput.current?.scrollIntoView({ block: "nearest" });
    }
  }, [renameTarget]);
  useEffect(() => {
    const closeFolderPopovers = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setFolderMenuPath(null);
      setFolderDetailsPath(null);
    };
    window.addEventListener("keydown", closeFolderPopovers);
    return () => window.removeEventListener("keydown", closeFolderPopovers);
  }, []);

  const updateTabs = useCallback(
    (update: (current: WorkspaceTab[]) => WorkspaceTab[]) => {
      const next = update(sessions.get(cacheKey) ?? tabsRef.current);
      tabsRef.current = next;
      sessions.set(cacheKey, next);
      for (const listener of sessionListeners) listener();
      if (mounted.current) setTabs(next);
    },
    [cacheKey],
  );
  useEffect(() => {
    if (!tabsRestored.current) return;
    try {
      localStorage.setItem(
        openTabsStorageKey,
        JSON.stringify({
          paths: tabs.map((tab) => tab.document.relativePath),
          activePath,
        }),
      );
    } catch {
      // Open tabs remain available for the current session when storage is unavailable.
    }
  }, [activePath, openTabsStorageKey, tabs]);
  const refresh = useCallback(async () => {
    if (!connected) return;
    indexing.current?.abort();
    const controller = new AbortController();
    indexing.current = controller;
    setLoading(true);
    try {
      const result = await loadWorkspaceIndex(
        window.lattice.localWorkspace,
        desktopId,
        controller.signal,
      );
      if (!controller.signal.aborted && mounted.current) {
        setIndex(result);
        setLastIndexedAt(Date.now());
        if (!tabsRestored.current) {
          let stored = parseWorkspaceOpenTabsState(null);
          try {
            stored = parseWorkspaceOpenTabsState(localStorage.getItem(openTabsStorageKey));
          } catch {
            // Storage is optional; start with an empty tab list if it cannot be read.
          }
          const restored = (
            await Promise.all(
              stored.paths.map(async (relativePath): Promise<WorkspaceTab | null> => {
                try {
                  const document = await window.lattice.localWorkspace.readFile({
                    desktopId,
                    relativePath,
                  });
                  return { document, draft: document.content, history: [] };
                } catch {
                  return null;
                }
              }),
            )
          ).filter((tab): tab is WorkspaceTab => tab !== null);
          if (!controller.signal.aborted && mounted.current) {
            tabsRestored.current = true;
            tabsRef.current = restored;
            sessions.set(cacheKey, restored);
            setTabs(restored);
            const activePath = restored.some(
              (tab) => tab.document.relativePath === stored.activePath,
            )
              ? stored.activePath
              : (restored[0]?.document.relativePath ?? null);
            setActivePath(activePath);
            if (activePath) setView("files");
          }
        }
      }
    } catch (error) {
      if (!controller.signal.aborted && mounted.current)
        setMessage(
          workspaceErrorMessage(
            error,
            "Unable to read the workspace. Check the local folder connection in Settings.",
          ),
        );
    } finally {
      if (!controller.signal.aborted && mounted.current) setLoading(false);
    }
  }, [cacheKey, connected, desktopId, openTabsStorageKey]);
  useEffect(() => {
    mounted.current = true;
    const synchronize = () => {
      const current = sessions.get(cacheKey);
      if (current) {
        tabsRef.current = current;
        setTabs(current);
      }
      setSavingPaths(new Set(savingRef.current));
      setRenaming(pendingRenames.has(cacheKey));
    };
    sessionListeners.add(synchronize);
    void refresh();
    const protectDrafts = (event: BeforeUnloadEvent) => {
      if (tabsRef.current.some((tab) => tab.draft !== tab.document.content)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", protectDrafts);
    return () => {
      sessionListeners.delete(synchronize);
      mounted.current = false;
      indexing.current?.abort();
      window.removeEventListener("beforeunload", protectDrafts);
    };
  }, [refresh, cacheKey]);
  useEffect(() => {
    if (!renaming) void refresh();
  }, [renaming, refresh]);

  const entries = index?.entries ?? [];
  const rootFolderRoles = index?.directories[""]?.areaFolders;
  const preferredRootFolders = (["Files", "Inbox", "Notes", "Planner"] as const)
    .map((role) => rootFolderRoles?.[role])
    .filter((name): name is string => Boolean(name));
  const rootFolderRank = (entry: WorkspaceDirectoryEntry) => {
    const rank = preferredRootFolders.indexOf(entry.name);
    return rank < 0 ? preferredRootFolders.length : rank;
  };
  const rootFolders = [...(index?.directories[""]?.entries ?? [])]
    .filter((entry) => entry.kind === "folder")
    .sort((a, b) => rootFolderRank(a) - rootFolderRank(b));
  const directoryEntries = (relativePath: string) => {
    const current = index?.directories[relativePath]?.entries ?? [];
    const ordered = relativePath
      ? current
      : [...current].sort((a, b) => rootFolderRank(a) - rootFolderRank(b));
    const normalizedQuery = treeQuery.trim().toLowerCase();
    if (!normalizedQuery) return ordered;
    return ordered.filter(
      (entry) =>
        workspaceEntryTitle(entry).toLowerCase().includes(normalizedQuery) ||
        (entry.kind === "folder" &&
          entries.some(
            (candidate) =>
              candidate.relativePath.startsWith(`${entry.relativePath}/`) &&
              workspaceEntryTitle(candidate).toLowerCase().includes(normalizedQuery),
          )),
    );
  };
  const inboxFolder = index?.directories[""]?.areaFolders?.Inbox ?? "Inbox";
  const files = entries
    .filter((entry) => entry.kind === "file")
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const activeTab = tabs.find((tab) => tab.document.relativePath === activePath) ?? null;
  const besideTab = tabs.find((tab) => tab.document.relativePath === besidePath) ?? null;
  const calmNote = view === "files" && Boolean(activeTab);
  const currentFolder = calmNote ? (activePath?.split("/").slice(0, -1).join("/") ?? "") : folder;
  const folderEntries = index?.directories[folder]?.entries ?? [];
  const currentFolderEntry = folder
    ? entries.find((entry) => entry.kind === "folder" && entry.relativePath === folder)
    : null;
  const folderOrder = folderOrdering[folder] ?? { mode: "name-asc", manualOrder: [] };
  const sortedFolderEntries = useMemo(
    () => sortWorkspaceFolderEntries(folderEntries, folderOrder.mode, folderOrder.manualOrder),
    [folderEntries, folderOrder.manualOrder, folderOrder.mode],
  );
  const changeFolderSort = (mode: WorkspaceFolderSortMode) => {
    setFolderOrdering((current) => {
      const existing = current[folder];
      const manualOrder =
        mode === "manual" && !existing?.manualOrder.length
          ? sortedFolderEntries.map((entry) => entry.relativePath)
          : (existing?.manualOrder ?? []);
      return { ...current, [folder]: { mode, manualOrder } };
    });
  };
  const moveFolderEntry = (targetPath: string, event: ReactDragEvent<HTMLElement>) => {
    if (folderOrder.mode !== "manual" || !draggedFolderPath || draggedFolderPath === targetPath)
      return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    const placement = event.clientY >= bounds.top + bounds.height / 2 ? "after" : "before";
    setFolderOrdering((current) => ({
      ...current,
      [folder]: {
        mode: "manual",
        manualOrder: reorderWorkspaceFolderEntries(
          current[folder]?.manualOrder ?? [],
          sortedFolderEntries.map((entry) => entry.relativePath),
          draggedFolderPath,
          targetPath,
          placement,
        ),
      },
    }));
  };
  const documents = useMemo(
    () => ({
      ...index?.documents,
      ...Object.fromEntries(
        tabs.map((tab) => [tab.document.relativePath, { ...tab.document, content: tab.draft }]),
      ),
    }),
    [index, tabs],
  );

  const openFilesDashboard = () => {
    setView("home");
    setFolder("");
    setActivePath(null);
    setQuery("");
    setFolderMenuPath(null);
    setFolderDetailsPath(null);
    setTreeHeaderMenu(false);
  };

  const openFolder = async (relativePath: string, navigate = true) => {
    if (navigate) {
      setFolder(relativePath);
      setActivePath(null);
      setView("files");
    }
    setExpanded((current) => new Set([...current, relativePath]));
    if (index?.directories[relativePath]) return;
    try {
      const listing = await window.lattice.localWorkspace.listDirectory({
        desktopId,
        relativePath,
      });
      if (!mounted.current) return;
      setIndex((current) =>
        current
          ? {
              ...current,
              directories: { ...current.directories, [relativePath]: listing },
              entries: [
                ...current.entries.filter(
                  (entry) =>
                    !listing.entries.some((item) => item.relativePath === entry.relativePath),
                ),
                ...listing.entries,
              ],
            }
          : {
              directories: { [relativePath]: listing },
              entries: listing.entries,
              documents: {},
              partial: true,
            },
      );
    } catch {
      if (mounted.current)
        setMessage("This folder could not be opened. Refresh to check for external changes.");
    }
  };
  const openEntry = async (entry: WorkspaceDirectoryEntry, beside = false) => {
    if (entry.kind === "folder") {
      await openFolder(entry.relativePath);
      return;
    }
    if (entry.fileType === "other") {
      setMessage(
        "Coach opens notes, boards, images, and PDFs here. This file stays in your folder; use Explorer for other formats, or place it on a canvas board.",
      );
      return;
    }
    if (openingRef.current.has(entry.relativePath)) return;
    setMessage("");
    try {
      if (!tabsRef.current.some((tab) => tab.document.relativePath === entry.relativePath)) {
        if (tabsRef.current.length + openingRef.current.size >= 12) {
          setMessage("Close a saved tab before opening more than 12 files.");
          return;
        }
        openingRef.current.add(entry.relativePath);
        const document = await window.lattice.localWorkspace.readFile({
          desktopId,
          relativePath: entry.relativePath,
        });
        if (!mounted.current) return;
        updateTabs((current) =>
          current.some((tab) => tab.document.relativePath === entry.relativePath)
            ? current
            : [...current, { document, draft: document.content, history: [] }],
        );
      }
      if (beside && entry.relativePath !== activePath) setBesidePath(entry.relativePath);
      else {
        setActivePath(entry.relativePath);
        setConnectionsOpen(false);
        if (view !== "files") {
          setBesidePath(null);
          setResearchOpen(false);
        }
        if (entry.relativePath === besidePath) setBesidePath(null);
      }
      setChooseBeside(false);
      setView("files");
    } catch (error) {
      if (mounted.current)
        setMessage(
          workspaceErrorMessage(
            error,
            "Unable to open this file. Refresh to check whether it is still available.",
          ),
        );
    } finally {
      openingRef.current.delete(entry.relativePath);
    }
  };
  const openTreeEntry = async (entry: WorkspaceDirectoryEntry) => {
    if (entry.kind === "folder" && folder === entry.relativePath) {
      setExpanded(
        (current) => new Set([...current].filter((value) => value !== entry.relativePath)),
      );
      return;
    }
    await openEntry(entry);
  };
  const handleLink = (target: string, source: string) => {
    const resolved = resolveNoteReference(target, source, entries);
    if (resolved.kind === "file") void openEntry(resolved.entry);
    else if (resolved.kind === "url") {
      if (onResearchUrl) {
        setResearchOpen(true);
        void onResearchUrl(resolved.url).catch(() =>
          setMessage("This source could not be opened."),
        );
      } else onOpenUrl(resolved.url);
    } else
      setMessage(
        resolved.kind === "blocked"
          ? "Blocked reference: only desktop-relative files and HTTPS sources can be opened."
          : resolved.kind === "anchor"
            ? "This is an in-document heading reference. Find the heading in the note preview."
            : resolved.kind === "ambiguous"
              ? "More than one file matches. Edit the link to include its folder."
              : "Target not found in the indexed files. Refresh, then check the spelling and folder. Edit the source explicitly to repair it; Coach has changed nothing.",
      );
  };
  const save = useCallback(
    async (relativePath: string) => {
      const tab = tabsRef.current.find((item) => item.document.relativePath === relativePath);
      if (
        !tab ||
        tab.draft === tab.document.content ||
        savingRef.current.has(relativePath) ||
        pendingRenames.has(cacheKey)
      )
        return;
      savingRef.current.add(relativePath);
      for (const listener of sessionListeners) listener();
      setSavingPaths(new Set(savingRef.current));
      const submitted = tab.draft;
      try {
        const saved = await window.lattice.localWorkspace.saveFile({
          desktopId,
          relativePath,
          content: submitted,
          expectedUpdatedAt: tab.document.updatedAt,
        });
        updateTabs((current) =>
          current.map((item) =>
            item.document.relativePath === relativePath
              ? acceptSavedDocument(item, saved, submitted)
              : item,
          ),
        );
        if (mounted.current) {
          // The document toolbar already announces saved/dirty state. Keep notices
          // for actionable errors and explicit operations, not a second success banner.
          setMessage("");
          onRefresh();
          void refresh();
        }
      } catch (error) {
        if (mounted.current)
          setMessage(
            workspaceErrorMessage(
              error,
              "Save failed. Your draft is still open. Check the folder connection and file permissions before retrying.",
            ),
          );
      } finally {
        savingRef.current.delete(relativePath);
        for (const listener of sessionListeners) listener();
        if (mounted.current) setSavingPaths(new Set(savingRef.current));
      }
    },
    [desktopId, onRefresh, refresh, updateTabs, cacheKey],
  );
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && activePath) {
        event.preventDefault();
        const focusedFile =
          event.target instanceof Element
            ? event.target.closest("[data-workspace-file]")?.getAttribute("data-workspace-file")
            : null;
        void save(focusedFile ?? activePath);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [activePath, save]);
  useEffect(() => {
    if (renaming) return;
    const timers = tabs
      .filter(
        (tab) =>
          tab.draft !== tab.document.content && !savingRef.current.has(tab.document.relativePath),
      )
      .map((tab) => window.setTimeout(() => void save(tab.document.relativePath), 600));
    return () =>
      timers.forEach((timer) => {
        window.clearTimeout(timer);
      });
  }, [tabs, renaming, save]);
  const holdEntries = (entries: WorkspaceDirectoryEntry[], mode: ClipboardMode) => {
    if (!entries.length) return;
    setClipboard({
      mode,
      desktopId,
      items: entries.map((entry) => ({
        relativePath: entry.relativePath,
        name: entry.name,
        kind: entry.kind,
      })),
    });
    setFolderMenuPath(null);
    const what =
      entries.length === 1
        ? workspaceEntryTitle(entries[0] as WorkspaceDirectoryEntry)
        : `${entries.length} items`;
    setMessage(
      `${mode === "cut" ? "Cut" : "Copied"} ${what}. Select a folder to paste inside, or a file to paste beside it, then press Ctrl+V.`,
    );
  };

  const copyEntries = (entries: WorkspaceDirectoryEntry[]) => holdEntries(entries, "copy");
  const cutEntries = (entries: WorkspaceDirectoryEntry[]) => holdEntries(entries, "cut");

  const runPaste = async (
    sources: PasteWorkspaceSource[],
    mode: "scan" | "apply",
    destination: string,
    operation: ClipboardMode,
  ) =>
    window.lattice.localWorkspace.pasteEntries({
      desktopId,
      relativePath: destination,
      sources,
      mode,
      operation: operation === "cut" ? "move" : "copy",
    });

  const describePaste = (plan: PasteWorkspacePlanItem[], destination: string) => {
    const pasted = plan.filter((item) => item.pasted);
    const renamed = pasted.filter((item) => item.finalName !== item.name);
    const blocked = plan.filter((item) => item.blocked);
    const verb = pasted.some((item) => item.moved) ? "Moved" : "Pasted";
    const parts = [`${verb} ${pasted.length} of ${plan.length} into ${destination || desktopName}`];
    if (renamed.length) {
      parts.push(
        `kept as ${renamed.map((item) => `"${item.finalName}"`).join(", ")} so nothing was replaced`,
      );
    }
    if (blocked.length) parts.push(`${blocked.length} skipped`);
    return `${parts.join(" — ")}.`;
  };

  const commitPaste = async (
    sources: PasteWorkspaceSource[],
    destination: string,
    operation: ClipboardMode,
  ) => {
    setPasting(true);
    try {
      const result = await runPaste(sources, "apply", destination, operation);
      if (!mounted.current) return;
      setPastePlan(null);
      // A cut is spent once it lands, so the next Ctrl+V cannot move the same item twice.
      if (operation === "cut") setClipboard(null);
      onRefresh();
      await refresh();
      if (mounted.current) setMessage(describePaste(result.plan, destination));
    } catch (error) {
      if (mounted.current)
        setMessage(workspaceErrorMessage(error, "Those files could not be pasted."));
    } finally {
      if (mounted.current) setPasting(false);
    }
  };

  // Scan first: a paste that would rename or skip anything asks before it writes.
  const startPaste = async (
    sources: PasteWorkspaceSource[],
    destination: string,
    operation: ClipboardMode = "copy",
  ) => {
    if (!sources.length) {
      setMessage("Nothing to paste yet. Copy a file in Coach, or drag files onto this folder.");
      return;
    }
    setPasting(true);
    try {
      const scan = await runPaste(sources, "scan", destination, operation);
      if (!mounted.current) return;
      if (scan.conflicts > 0 || scan.blocked > 0) {
        setPastePlan({
          sources,
          plan: scan.plan,
          conflicts: scan.conflicts,
          destination,
          operation,
        });
        return;
      }
      await commitPaste(sources, destination, operation);
    } catch (error) {
      if (mounted.current)
        setMessage(workspaceErrorMessage(error, "Those files could not be pasted."));
    } finally {
      if (mounted.current) setPasting(false);
    }
  };

  /** Paste follows the selection: inside a chosen folder, or beside a chosen file. */
  const pasteInto = async (target: WorkspaceDirectoryEntry | null = selected) => {
    const destination = pasteDestination(target, currentFolder);
    if (clipboard) {
      const intent = planClipboardPaste(clipboard, destination);
      if (!intent.moving.length) {
        setMessage(intent.rejected[0]?.reason ?? "Those items cannot move here.");
        return;
      }
      if (intent.rejected.length) {
        setMessage(
          `${intent.rejected.length} stayed put: ${intent.rejected[0]?.reason ?? ""}`.trim(),
        );
      }
      await startPaste(
        intent.moving.map((item) => ({ origin: "workspace" as const, path: item.relativePath })),
        destination,
        clipboard.mode,
      );
      return;
    }
    const fromSystem = await window.lattice.localWorkspace.clipboardFiles();
    await startPaste(
      fromSystem.map((path) => ({ origin: "external" as const, path })),
      destination,
      "copy",
    );
  };

  const isTextEditing = (target: EventTarget | null): boolean => {
    const element = target as HTMLElement | null;
    if (!element?.tagName) return false;
    return (
      element.isContentEditable ||
      element.tagName === "INPUT" ||
      element.tagName === "TEXTAREA" ||
      element.tagName === "SELECT"
    );
  };

  const handleClipboardShortcut = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (isTextEditing(event.target)) return;
    const key = event.key.toLowerCase();
    if (key !== "c" && key !== "x" && key !== "v") return;
    if ((key === "c" || key === "x") && !selected) return;
    if (key === "v" && pasting) return;
    event.preventDefault();
    if (key === "c" && selected) copyEntries([selected]);
    else if (key === "x" && selected) cutEntries([selected]);
    else if (key === "v") void pasteInto();
  };

  const dropFiles = async (files: FileList | null, target: WorkspaceDirectoryEntry | null) => {
    const paths = [...(files ?? [])]
      .map((file) => window.lattice.localWorkspace.pathForDroppedFile(file))
      .filter(Boolean);
    await startPaste(
      paths.map((path) => ({ origin: "external" as const, path })),
      pasteDestination(target, currentFolder),
      "copy",
    );
  };

  const createEntry = async (
    requestedKind: NewEntryKind | null = newKind,
    requestedName = newName,
    allocateAvailableName = false,
    requestedParentPath = newParentPath ?? folder,
  ) => {
    if (!requestedKind || !requestedName.trim() || creating || pendingRenames.has(cacheKey)) return;
    setCreating(true);
    const name = requestedName.trim();
    const kind = requestedKind;
    const existingIds = new Set(
      index?.directories[requestedParentPath]?.entries.map((entry) => entry.id) ?? [],
    );
    try {
      const result = await window.lattice.localWorkspace.createEntry({
        desktopId,
        parentPath: requestedParentPath,
        name,
        kind: kind === "folder" ? "folder" : "file",
        fileType:
          kind === "folder" ? undefined : kind === "board" || kind === "planner" ? "coach" : kind,
        coachKind: kind === "board" || kind === "planner" ? kind : undefined,
        allocateAvailableName,
      });
      if (!mounted.current) return;
      const extension =
        kind === "board" || kind === "planner" || kind === "coach"
          ? ".coach"
          : kind === "markdown"
            ? ".md"
            : kind === "canvas"
              ? ".canvas"
              : ".text";
      const exact =
        kind === "folder" || name.toLowerCase().endsWith(extension) ? name : name + extension;
      const created = allocateAvailableName
        ? result.entries.find((entry) => !existingIds.has(entry.id))
        : result.entries.find((entry) => entry.name.toLowerCase() === exact.toLowerCase());
      setNewKind(null);
      setNewName("");
      setNewParentPath(null);
      setNewSurface("content");
      onRefresh();
      await refresh();
      if (created && mounted.current) await openEntry(created);
    } catch (error) {
      if (mounted.current)
        setMessage(
          workspaceErrorMessage(
            error,
            "Could not create the item. Check the destination folder and file permissions.",
          ),
        );
    } finally {
      if (mounted.current) setCreating(false);
    }
  };
  const captureNote = async (fromBrowser = false) => {
    if (captureBusy || pendingRenames.has(cacheKey)) return;
    setCaptureBusy(true);
    try {
      let title = capture.trim().slice(0, 120);
      let content = capture.trim();
      if (fromBrowser) {
        const snapshot = await window.lattice.browser.snapshot();
        const tab = snapshot.tabs.find((item) => item.id === snapshot.activeTabId);
        if (!tab?.url.startsWith("https://"))
          throw new Error("Open an HTTPS website first, then capture its source here.");
        title = (tab.title || "Browser source").slice(0, 120);
        content = `[${title.replace(/[[\]]/g, "")}](${tab.url})\n\nCaptured from the active browser tab. Add your own notes here.`;
      }
      if (!content) return;
      await window.lattice.localWorkspace.captureInbox({ desktopId, title, content, kind: "note" });
      if (mounted.current) {
        setCapture("");
        setMessage("Captured in this desktop’s Inbox.");
        onRefresh();
        await refresh();
      }
    } catch (error) {
      if (mounted.current)
        setMessage(
          workspaceErrorMessage(
            error,
            "Capture failed. Check the local folder connection in Settings.",
          ),
        );
    } finally {
      if (mounted.current) setCaptureBusy(false);
    }
  };
  const closeTab = (relativePath: string) => {
    const tab = tabsRef.current.find((item) => item.document.relativePath === relativePath);
    if (tab && (tab.draft !== tab.document.content || savingRef.current.has(relativePath))) {
      if (tab.draft !== tab.document.content) void save(relativePath);
      setMessage(
        "Saving this note before it closes. Try closing it again when Saved locally appears.",
      );
      return;
    }
    updateTabs((current) => current.filter((item) => item.document.relativePath !== relativePath));
    if (activePath === relativePath)
      setActivePath(tabsRef.current[0]?.document.relativePath ?? null);
    if (besidePath === relativePath) setBesidePath(null);
  };
  const startRename = (
    entry: WorkspaceDirectoryEntry,
    surface: InlineEditorSurface = "content",
  ) => {
    setFolderMenuPath(null);
    setFolderDetailsPath(null);
    setRenameTarget(entry);
    setRenameSurface(surface);
    setRenameTitle(workspaceTitle(entry.name, entry.kind));
    setRenameError("");
    setNewMenu(false);
  };
  const renameEntryTo = async (
    source: WorkspaceDirectoryEntry,
    nextTitle: string,
    parentPath?: string,
  ): Promise<string | null> => {
    if (!nextTitle.trim() || pendingRenames.has(cacheKey)) return "Wait for the current rename.";
    const sessionSuffix = cacheKey.slice(cacheKey.indexOf(":"));
    const related = [...new Set([cacheKey, ...sessions.keys()])].filter((key) =>
      key.endsWith(sessionSuffix),
    );
    if (
      creating ||
      captureBusy ||
      openingRef.current.size ||
      related.some((key) => pendingSaves.get(key)?.size)
    ) {
      return "Wait for the current file operation to finish, then rename.";
    }
    const suffix =
      source.kind === "file" ? source.name.slice(workspaceTitle(source.name).length) : "";
    for (const key of related) pendingRenames.add(key);
    setRenaming(true);
    setRenameError("");
    try {
      const result = await window.lattice.localWorkspace.renameEntry({
        desktopId,
        relativePath: source.relativePath,
        kind: source.kind,
        newName: nextTitle.trim() + suffix,
        parentPath,
        expectedUpdatedAt:
          source.kind === "file"
            ? (tabsRef.current.find((tab) => tab.document.relativePath === source.relativePath)
                ?.document.updatedAt ?? source.updatedAt)
            : source.updatedAt,
      });
      for (const key of related)
        sessions.set(
          key,
          renameWorkspaceTabs(sessions.get(key) ?? [], result.fromPath, result.toPath),
        );
      updateTabs((current) => renameWorkspaceTabs(current, result.fromPath, result.toPath));
      if (mounted.current) {
        const remap = (value: string) =>
          renamedWorkspacePath(value, result.fromPath, result.toPath);
        setActivePath((value) => (value ? remap(value) : value));
        setBesidePath((value) => (value ? remap(value) : value));
        setFolder(remap);
        setExpanded((current) => new Set([...current].map(remap)));
        setRenameTarget(null);
        setReloadPath(null);
        setMessage("");
        onRefresh();
      }
      return null;
    } catch (error) {
      return workspaceErrorMessage(
        error,
        "Could not rename this item. Refresh and check the folder connection. Your draft is still retained.",
      );
    } finally {
      for (const key of related) pendingRenames.delete(key);
      for (const listener of sessionListeners) listener();
      if (mounted.current) setRenaming(false);
    }
  };
  const renameEntry = async () => {
    if (!renameTarget) return;
    setRenameError("");
    const error = await renameEntryTo(renameTarget, renameTitle);
    if (error && mounted.current) setRenameError(error);
  };
  const cancelRename = () => {
    if (renaming) return;
    setRenameTarget(null);
    setRenameError("");
  };
  const finishEntryDrag = () => {
    setDraggedEntryPath(null);
    setDraggedFolderPath(null);
    setDropTargetPath(null);
  };
  const startEntryDrag = (
    event: ReactDragEvent<HTMLElement>,
    entry: WorkspaceDirectoryEntry,
    allowManualOrder = false,
  ) => {
    setDraggedEntryPath(entry.relativePath);
    setDraggedFolderPath(allowManualOrder ? entry.relativePath : null);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData(WORKSPACE_ENTRY_DRAG_TYPE, entry.relativePath);
  };
  const moveEntryIntoFolder = async (sourcePath: string, parentPath: string) => {
    const source = entries.find((entry) => entry.relativePath === sourcePath);
    if (!source) {
      finishEntryDrag();
      return;
    }
    const currentParent = source.relativePath.split("/").slice(0, -1).join("/");
    if (currentParent === parentPath) {
      finishEntryDrag();
      return;
    }
    const error = await renameEntryTo(source, workspaceTitle(source.name, source.kind), parentPath);
    if (mounted.current) {
      if (error) setMessage(error);
      else {
        setExpanded((current) => new Set([...current, parentPath]));
        setMessage(`Moved ${workspaceEntryTitle(source)} into ${parentPath || desktopName}.`);
      }
    }
    finishEntryDrag();
  };
  const stageCreate = (kind: NewEntryKind, parentPath: string, surface: InlineEditorSurface) => {
    setNewKind(kind);
    setNewName("");
    setNewParentPath(parentPath);
    setNewSurface(surface);
    setNewMenu(false);
    if (surface === "tree" && parentPath) {
      setExpanded((current) => new Set([...current, parentPath]));
    } else if (surface === "content") {
      setFolder(parentPath);
      setActivePath(null);
      setView("files");
    }
  };
  const cancelCreate = () => {
    if (creating) return;
    setNewKind(null);
    setNewName("");
    setNewParentPath(null);
    setNewSurface("content");
  };
  const createEditor = (surface: InlineEditorSurface, parentPath: string): ReactNode => {
    if (!newKind || newSurface !== surface || newParentPath !== parentPath) return null;
    return (
      <form
        className={`ws-create-form ws-inline-entry-editor is-${surface}`}
        aria-label={`Create ${newKind} in ${parentPath || desktopName}`}
        onSubmit={(event) => {
          event.preventDefault();
          void createEntry();
        }}
      >
        <Icon name={newKind === "folder" ? "folder" : "file"} />
        <label>
          <span className="sr-only">New {newKind} name</span>
          <input
            aria-label="New item name"
            ref={createInput}
            value={newName}
            maxLength={120}
            placeholder={newKind === "board" ? "Launch board" : "Untitled"}
            onChange={(event) => setNewName(event.target.value)}
          />
        </label>
        <button type="submit" className="primary-action" disabled={!newName.trim() || creating}>
          {creating ? "Creating…" : "Create"}
        </button>
        <button type="button" disabled={creating} onClick={cancelCreate}>
          Cancel
        </button>
      </form>
    );
  };
  const renameEditor = (
    entry: WorkspaceDirectoryEntry,
    surface: InlineEditorSurface,
  ): ReactNode => {
    if (renameTarget?.relativePath !== entry.relativePath || renameSurface !== surface) return null;
    return (
      <form
        className={`ws-rename-form ws-inline-entry-editor is-${surface}`}
        aria-label={`Rename ${entry.kind}`}
        onSubmit={(event) => {
          event.preventDefault();
          void renameEntry();
        }}
      >
        <Icon name={entry.kind === "folder" ? "folder" : "file"} />
        <label>
          <span className="sr-only">New title</span>
          <span className="ws-rename-input">
            <input
              aria-label="New title"
              ref={renameInput}
              onKeyDown={(event) => {
                if (event.key === "Escape") cancelRename();
              }}
              value={renameTitle}
              maxLength={120}
              onChange={(event) => {
                setRenameTitle(event.target.value);
                setRenameError("");
              }}
            />
            {entry.kind === "file" && (
              <span>{entry.name.slice(workspaceTitle(entry.name).length)}</span>
            )}
          </span>
        </label>
        <button type="submit" className="primary-action" disabled={!renameTitle.trim() || renaming}>
          {renaming ? "Saving…" : "Save"}
        </button>
        <button type="button" disabled={renaming} onClick={cancelRename}>
          Cancel
        </button>
        {renameError && <small role="alert">{renameError}</small>}
      </form>
    );
  };
  const reload = async () => {
    if (!reloadPath) return;
    try {
      const document = await window.lattice.localWorkspace.readFile({
        desktopId,
        relativePath: reloadPath,
      });
      updateTabs((current) =>
        current.map((tab) =>
          tab.document.relativePath === reloadPath
            ? { ...tab, document, draft: document.content }
            : tab,
        ),
      );
      if (mounted.current) {
        setReloadPath(null);
        setMessage("Reloaded the saved file. The discarded draft was not written to disk.");
      }
    } catch {
      if (mounted.current) setMessage("Could not reload. Your draft is unchanged.");
    }
  };
  const handleTreeNavigation = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    entry: WorkspaceDirectoryEntry,
    canExpand: boolean,
  ) => {
    const visibleEntries = [
      ...document.querySelectorAll<HTMLButtonElement>(".ws-tree [data-workspace-entry]"),
    ].filter((button) => button.getClientRects().length > 0);
    const currentIndex = visibleEntries.indexOf(event.currentTarget);
    const focusAt = (index: number) => visibleEntries.at(index)?.focus();
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusAt(Math.min(visibleEntries.length - 1, currentIndex + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      focusAt(Math.max(0, currentIndex - 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      focusAt(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusAt(visibleEntries.length - 1);
    } else if (event.key === "ArrowRight" && entry.kind === "folder" && canExpand) {
      event.preventDefault();
      if (expanded.has(entry.relativePath)) focusAt(currentIndex + 1);
      else void openFolder(entry.relativePath, false);
    } else if (event.key === "ArrowLeft") {
      const isExpanded = entry.kind === "folder" && expanded.has(entry.relativePath);
      const parentPath = entry.relativePath.split("/").slice(0, -1).join("/");
      const parent = parentPath
        ? document.querySelector<HTMLButtonElement>(
            `.ws-tree [data-workspace-path="${CSS.escape(parentPath)}"]`,
          )
        : null;
      if (!isExpanded && !parent) return;
      event.preventDefault();
      if (isExpanded)
        setExpanded(
          (current) => new Set([...current].filter((value) => value !== entry.relativePath)),
        );
      else parent?.focus();
    }
  };
  const tree = (relativePath: string, depth = 0): ReactNode =>
    depth > 24 ? null : (
      <ul className="ws-tree-list">
        {directoryEntries(relativePath).map((entry) => {
          const counts =
            entry.kind === "folder" && index
              ? workspaceFolderCounts(index, entry.relativePath)
              : null;
          const displayCount = (value: number, complete: boolean) =>
            `${value}${complete ? "" : "+"}`;
          const summaryCount = (
            direct: number,
            total: number,
            directComplete: boolean,
            totalComplete: boolean,
            noun: "file" | "folder",
          ) => {
            if (direct === 0 && total === 0) return "";
            const differs = direct !== total || directComplete !== totalComplete;
            const value = differs
              ? `${displayCount(direct, directComplete)}/${displayCount(total, totalComplete)}`
              : displayCount(direct, directComplete);
            const countForGrammar = differs ? total : direct;
            return `${value} ${countForGrammar === 1 ? noun : `${noun}s`}`;
          };
          const compactCount = (
            direct: number,
            total: number,
            directComplete: boolean,
            totalComplete: boolean,
          ) => {
            if (direct === 0 && total === 0) return "";
            return direct !== total || directComplete !== totalComplete
              ? `${displayCount(direct, directComplete)}/${displayCount(total, totalComplete)}`
              : displayCount(direct, directComplete);
          };
          const hasKnownChildren = Boolean(counts && counts.directFiles + counts.directFolders > 0);
          const canExpand = Boolean(counts && (!counts.directComplete || hasKnownChildren));
          const compactFileCount = counts
            ? compactCount(
                counts.directFiles,
                counts.totalFiles,
                counts.directComplete,
                counts.totalComplete,
              )
            : "";
          const compactFolderCount = counts
            ? compactCount(
                counts.directFolders,
                counts.totalFolders,
                counts.directComplete,
                counts.totalComplete,
              )
            : "";
          const summary = counts
            ? [
                summaryCount(
                  counts.directFiles,
                  counts.totalFiles,
                  counts.directComplete,
                  counts.totalComplete,
                  "file",
                ),
                summaryCount(
                  counts.directFolders,
                  counts.totalFolders,
                  counts.directComplete,
                  counts.totalComplete,
                  "folder",
                ),
              ]
                .filter(Boolean)
                .join(" · ")
            : "";
          return (
            <li
              key={entry.id}
              className="ws-tree-item"
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                  setFolderMenuPath(null);
                  setFolderDetailsPath(null);
                }
              }}
              onMouseLeave={() => setFolderDetailsPath(null)}
            >
              {renameTarget?.relativePath === entry.relativePath && renameSurface === "tree" ? (
                renameEditor(entry, "tree")
              ) : (
                // biome-ignore lint/a11y/noStaticElementInteractions: The row delegates native file-move drop events while its controls retain their own semantics.
                <div
                  className={`ws-tree-row ${activePath === entry.relativePath ? "is-active" : ""} ${folder === entry.relativePath ? "is-folder" : ""}`}
                  data-cut={
                    clipboard?.mode === "cut" &&
                    clipboard.items.some((item) => item.relativePath === entry.relativePath)
                      ? "true"
                      : undefined
                  }
                  data-selected={selected?.relativePath === entry.relativePath ? "true" : undefined}
                  data-dragging={draggedEntryPath === entry.relativePath ? "true" : undefined}
                  data-drop-target={dropTargetPath === entry.relativePath ? "true" : undefined}
                  onDragOver={(event) => {
                    if (
                      entry.kind !== "folder" ||
                      !event.dataTransfer.types.includes(WORKSPACE_ENTRY_DRAG_TYPE)
                    )
                      return;
                    event.preventDefault();
                    event.stopPropagation();
                    event.dataTransfer.dropEffect = "move";
                    setDropTargetPath(entry.relativePath);
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                      setDropTargetPath((current) =>
                        current === entry.relativePath ? null : current,
                      );
                  }}
                  onDrop={(event) => {
                    if (entry.kind !== "folder") return;
                    const sourcePath =
                      event.dataTransfer.getData(WORKSPACE_ENTRY_DRAG_TYPE) || draggedEntryPath;
                    if (!sourcePath) return;
                    event.preventDefault();
                    event.stopPropagation();
                    void moveEntryIntoFolder(sourcePath, entry.relativePath);
                  }}
                >
                  <button
                    type="button"
                    className="ws-entry-drag-handle"
                    draggable
                    aria-label={`Drag ${workspaceEntryTitle(entry)}`}
                    title={`Drag ${workspaceEntryTitle(entry)}`}
                    onDragStart={(event) => startEntryDrag(event, entry)}
                    onDragEnd={finishEntryDrag}
                  >
                    <Icon name="move" />
                  </button>
                  {entry.kind === "folder" ? (
                    <button
                      type="button"
                      className="ws-tree-toggle"
                      tabIndex={-1}
                      aria-label={`${expanded.has(entry.relativePath) ? "Collapse" : "Expand"} ${entry.name}`}
                      aria-expanded={expanded.has(entry.relativePath)}
                      onClick={() => {
                        if (expanded.has(entry.relativePath))
                          setExpanded(
                            (current) =>
                              new Set([...current].filter((value) => value !== entry.relativePath)),
                          );
                        else void openFolder(entry.relativePath, false);
                      }}
                    >
                      <Icon
                        name={expanded.has(entry.relativePath) ? "chevron-down" : "arrow-right"}
                      />
                    </button>
                  ) : (
                    <span className="ws-tree-spacer" />
                  )}
                  <span className="ws-tree-entry-block">
                    <button
                      type="button"
                      data-workspace-entry={entry.kind}
                      data-workspace-path={entry.relativePath}
                      onClick={() => {
                        setSelected(entry);
                        void openTreeEntry(entry);
                      }}
                      onFocus={() => setSelected(entry)}
                      onKeyDown={(event) => handleTreeNavigation(event, entry, canExpand)}
                      aria-label={`${entry.kind === "folder" && folder === entry.relativePath ? "Collapse" : "Open"} ${workspaceEntryTitle(entry)}`}
                      aria-expanded={
                        entry.kind === "folder" && canExpand
                          ? expanded.has(entry.relativePath)
                          : undefined
                      }
                      title={entry.name}
                    >
                      {entry.kind === "file" && (
                        <span className="ws-tree-file-dot" aria-hidden="true" />
                      )}
                      <Icon name={entryIcon(entry)} />
                      <span className="ws-tree-entry-title">{workspaceEntryTitle(entry)}</span>
                    </button>
                  </span>
                  {counts && summary && (
                    <button
                      type="button"
                      className="ws-tree-summary"
                      aria-label={`Contents for ${workspaceEntryTitle(entry)}: ${summary} directly inside`}
                      aria-expanded={folderDetailsPath === entry.relativePath}
                      data-action-popover="none"
                      onFocus={() => {
                        setFolderMenuPath(null);
                        setFolderDetailsPath(entry.relativePath);
                      }}
                      onMouseEnter={() => {
                        setFolderMenuPath(null);
                        setFolderDetailsPath(entry.relativePath);
                      }}
                      onClick={() => {
                        setFolderMenuPath(null);
                        setFolderDetailsPath(null);
                        void openTreeEntry(entry);
                      }}
                    >
                      {compactFileCount && (
                        <span>
                          <Icon name="file" />
                          {compactFileCount}
                        </span>
                      )}
                      {compactFileCount && compactFolderCount && (
                        <span className="ws-tree-summary-separator" aria-hidden="true">
                          ·
                        </span>
                      )}
                      {compactFolderCount && (
                        <span>
                          <Icon name="folder" />
                          {compactFolderCount}
                        </span>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    className="ws-folder-more"
                    aria-label={`More actions for ${workspaceDisplayName(entry.name, entry.kind)}`}
                    aria-expanded={folderMenuPath === entry.relativePath}
                    onClick={() => {
                      setFolderDetailsPath(null);
                      setFolderMenuPath(
                        folderMenuPath === entry.relativePath ? null : entry.relativePath,
                      );
                    }}
                  >
                    <Icon name="more" />
                  </button>
                </div>
              )}
              {folderMenuPath === entry.relativePath && (
                <fieldset
                  className={`ws-folder-menu${entry.kind === "folder" ? " has-create-options" : ""}`}
                >
                  <legend className="sr-only">Actions for {entry.name}</legend>
                  <button type="button" onClick={() => void openEntry(entry)}>
                    <Icon name="arrow-right" /> Open
                  </button>
                  <button type="button" onClick={() => startRename(entry, "tree")}>
                    <Icon name="edit" /> Rename
                  </button>
                  <button type="button" onClick={() => copyEntries([entry])}>
                    <Icon name="grid" /> Copy
                  </button>
                  <button type="button" onClick={() => cutEntries([entry])}>
                    <Icon name="close" /> Cut
                  </button>
                  <button
                    type="button"
                    disabled={pasting || !clipboard}
                    onClick={() => {
                      setFolderMenuPath(null);
                      setSelected(entry);
                      void pasteInto(entry);
                    }}
                  >
                    <Icon name="papers" />{" "}
                    {clipboard?.mode === "cut"
                      ? entry.kind === "folder"
                        ? "Move inside"
                        : "Move beside"
                      : entry.kind === "folder"
                        ? "Paste inside"
                        : "Paste beside"}
                  </button>
                  {entry.kind === "folder" && (
                    <div className="ws-folder-new-options">
                      <small>New inside</small>
                      <div>
                        {NEW_ENTRY_OPTIONS.map(([kind, label]) => (
                          <button
                            type="button"
                            key={kind}
                            title={`${label} inside ${workspaceEntryTitle(entry)}`}
                            aria-label={`New ${label.toLowerCase()} inside ${workspaceEntryTitle(entry)}`}
                            onClick={() => {
                              setFolderMenuPath(null);
                              setFolderDetailsPath(null);
                              if (kind === "markdown") {
                                void createEntry("markdown", "Untitled", true, entry.relativePath);
                                return;
                              }
                              stageCreate(kind, entry.relativePath, "tree");
                            }}
                          >
                            <Icon name={newEntryIcon(kind)} />
                            <span>
                              {kind === "markdown"
                                ? "Markdown"
                                : kind === "text"
                                  ? "Text"
                                  : kind === "canvas"
                                    ? "Canvas"
                                    : label.replace("Coach ", "")}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </fieldset>
              )}
              {entry.kind === "folder" && counts && folderDetailsPath === entry.relativePath && (
                <section
                  className="ws-folder-details"
                  aria-label={`${workspaceEntryTitle(entry)} contents`}
                  data-action-popover="none"
                >
                  {counts.totalComplete && counts.totalFiles + counts.totalFolders === 0 ? (
                    <p>Empty</p>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th>Location</th>
                          <th>Files</th>
                          <th>Folders</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td>Directly inside</td>
                          <td>{displayCount(counts.directFiles, counts.directComplete)}</td>
                          <td>{displayCount(counts.directFolders, counts.directComplete)}</td>
                        </tr>
                        <tr>
                          <td>Deeper in subfolders</td>
                          <td>
                            {displayCount(
                              Math.max(0, counts.totalFiles - counts.directFiles),
                              counts.totalComplete,
                            )}
                          </td>
                          <td>
                            {displayCount(
                              Math.max(0, counts.totalFolders - counts.directFolders),
                              counts.totalComplete,
                            )}
                          </td>
                        </tr>
                        <tr>
                          <td>
                            <strong>Total</strong>
                          </td>
                          <td>
                            <strong>{displayCount(counts.totalFiles, counts.totalComplete)}</strong>
                          </td>
                          <td>
                            <strong>
                              {displayCount(counts.totalFolders, counts.totalComplete)}
                            </strong>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  )}
                </section>
              )}
              {entry.kind === "folder" &&
                canExpand &&
                (expanded.has(entry.relativePath) || Boolean(treeQuery.trim())) &&
                tree(entry.relativePath, depth + 1)}
            </li>
          );
        })}
        {newKind && newSurface === "tree" && newParentPath === relativePath && (
          <li className="ws-tree-item ws-inline-staged-entry">
            {createEditor("tree", relativePath)}
          </li>
        )}
      </ul>
    );
  const contentReferences = (content: string, fileType: string) => {
    if (fileType !== "coach") return noteReferences(content);
    const object = parseCoachObject(content);
    return [
      ...noteReferences(String(object?.content ?? "")),
      ...(isCoachBoard(object)
        ? object.cards
            .filter((card) => card.note)
            .map((card) => ({ target: card.note ?? "", label: card.title }))
        : []),
    ];
  };
  const references = activeTab
    ? contentReferences(activeTab.draft, activeTab.document.fileType)
    : [];
  const incoming = activePath
    ? Object.values(documents).filter(
        (document) =>
          document.relativePath !== activePath &&
          contentReferences(document.content, document.fileType).some((reference) => {
            const resolved = resolveNoteReference(reference.target, document.relativePath, entries);
            return resolved.kind === "file" && resolved.entry.relativePath === activePath;
          }),
      )
    : [];
  const renderEmbed = (target: string, source: string) => {
    const resolved = resolveNoteReference(target, source, entries);
    const object =
      resolved.kind === "file"
        ? parseCoachObject(documents[resolved.entry.relativePath]?.content ?? "")
        : null;
    if (resolved.kind !== "file" || !isCoachBoard(object))
      return (
        <p className="ws-embed-missing">
          Board preview unavailable.{" "}
          <button type="button" onClick={() => handleLink(target, source)}>
            Review reference
          </button>
        </p>
      );
    return (
      <section className="ws-board-embed" aria-label={`Embedded board ${object.title}`}>
        <header>
          <strong>
            <Icon name="grid" /> {object.title}
          </strong>
          <button type="button" onClick={() => void openEntry(resolved.entry, true)}>
            Edit board beside <Icon name="arrow-right" />
          </button>
        </header>
        <div className="ws-mini-board">
          {object.columns.slice(0, 3).map((column) => (
            <div key={column.id}>
              <b>{column.title}</b>
              {object.cards
                .filter((card) => card.columnId === column.id)
                .slice(0, 3)
                .map((card) => (
                  <span key={card.id}>{card.title}</span>
                ))}
            </div>
          ))}
        </div>
        <small>Linked local file · edits are saved in its own editor</small>
      </section>
    );
  };
  const canvasContext: CanvasDocumentContext = {
    folderName: index?.directories[""]?.folderName ?? "",
    entries,
    documents,
    onOpenEntry: (entry) => void openEntry(entry),
    onOpenUrl: (url) => {
      if (onResearchUrl) {
        setResearchOpen(true);
        void onResearchUrl(url).catch(() => setMessage("This source could not be opened."));
      } else onOpenUrl(url);
    },
    onMessage: setMessage,
  };
  const documentPane = (tab: WorkspaceTab) => (
    <WorkspaceDocument
      key={tab.document.relativePath}
      tab={tab}
      canvasContext={canvasContext}
      saving={savingPaths.has(tab.document.relativePath)}
      toolbarTarget={tab.document.relativePath === activePath ? toolbarTarget : null}
      disabled={renaming}
      onToolsOpen={handleToolsOpen}
      onRefresh={() => {
        onRefresh();
        void refresh();
      }}
      onReveal={onReveal}
      onConnections={
        tab.document.relativePath === activePath
          ? () => setConnectionsOpen((current) => !current)
          : undefined
      }
      onEmbed={(target) => renderEmbed(target, tab.document.relativePath)}
      onResearch={() => setResearchOpen((current) => !current)}
      onChange={(draft) =>
        updateTabs((current) =>
          current.map((item) =>
            item.document.relativePath === tab.document.relativePath ? { ...item, draft } : item,
          ),
        )
      }
      onLink={(target) => handleLink(target, tab.document.relativePath)}
      onSplit={() => setChooseBeside(true)}
      onReload={() => setReloadPath(tab.document.relativePath)}
      onRenameTitle={(title) =>
        renameEntryTo(
          {
            ...tab.document,
            id: tab.document.relativePath,
            kind: "file",
            size: tab.draft.length,
          },
          title,
        )
      }
    />
  );

  const canInsertSource = Boolean(
    activeTab &&
      (activeTab.document.fileType === "markdown" ||
        activeTab.document.fileType === "text" ||
        (parseCoachObject(activeTab.draft)?.kind === "document" &&
          typeof parseCoachObject(activeTab.draft)?.content === "string")),
  );
  const insertSource = (source: BrowserSourceCapture) => {
    if (!activeTab || !canInsertSource || pendingRenames.has(cacheKey)) return;
    const selectedPath = activeTab.document.relativePath;
    updateTabs((current) =>
      current.map((tab) => {
        if (tab.document.relativePath !== selectedPath) return tab;
        const object = parseCoachObject(tab.draft);
        const snippet = sourceMarkdown(source);
        const draft =
          tab.document.fileType === "coach" && object?.kind === "document"
            ? writeCoachObject({ ...object, content: `${object.content}\n\n${snippet}` })
            : `${tab.draft}\n\n${tab.document.fileType === "text" ? `${source.text}\nSource: ${source.url}\n` : snippet}`;
        return { ...tab, draft };
      }),
    );
    setMessage("Source added to your draft with its URL. Choose Save to keep it on disk.");
  };
  const fileTabs = (
    <nav className="ws-tabs" aria-label="Open workspace files">
      {tabs.map((tab) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: The grouped tab wrapper is the native drag target for its two buttons.
        <div
          className={view === "files" && activePath === tab.document.relativePath ? "active" : ""}
          key={tab.document.relativePath}
          draggable={Boolean(tabsTarget && onTabStripDragStart)}
          style={{ order: tabStripOrder?.[`file:${tab.document.relativePath}`] }}
          onDragStart={(event) => onTabStripDragStart?.(`file:${tab.document.relativePath}`, event)}
          onDragOver={(event) => onTabStripDragOver?.(`file:${tab.document.relativePath}`, event)}
          onDrop={(event) => onTabStripDrop?.(`file:${tab.document.relativePath}`, event)}
          onDragEnd={onTabStripDragEnd}
        >
          <button
            type="button"
            disabled={renaming}
            onClick={() => {
              setView("files");
              setActivePath(tab.document.relativePath);
              if (besidePath === tab.document.relativePath) setBesidePath(null);
            }}
          >
            <Icon name={entryIcon({ kind: "file", fileType: tab.document.fileType })} />
            {workspaceDocumentTitle(tab.document, tab.draft)}
            {tab.draft !== tab.document.content && <b title="Unsaved changes">•</b>}
          </button>
          <button
            type="button"
            aria-label={`Close ${workspaceDocumentTitle(tab.document, tab.draft)}`}
            disabled={renaming}
            onClick={() => closeTab(tab.document.relativePath)}
          >
            <Icon name="close" />
          </button>
        </div>
      ))}
    </nav>
  );
  const rootItemCount = index?.directories[""]?.entries.length ?? 0;
  const updatedMinutes = Math.max(0, Math.floor((Date.now() - lastIndexedAt) / 60_000));
  const updatedLabel = updatedMinutes < 1 ? "Updated just now" : `Updated ${updatedMinutes}m ago`;
  if (!connected)
    return (
      <div className="trusted-surface ws-disconnected">
        <Icon name="folder" />
        <h1>Give {desktopName} a local home</h1>
        <p>Your folders, notes, and Coach objects stay on your computer.</p>
        <button type="button" className="primary-action" onClick={onConnect}>
          Connect local folder
        </button>
        <small>Existing files are never moved or deleted.</small>
      </div>
    );
  return (
    <section
      aria-label={`Files and Inbox for ${desktopName}`}
      className="trusted-surface ws-studio ws-vision"
      style={{ "--coach-files-tree-width": `${filesTreeWidth}px` } as CSSProperties}
      data-workspace-browser
      onKeyDown={handleClipboardShortcut}
      data-desktop-id={desktopId}
      data-view={view}
      data-calm-note={calmNote}
      data-drop-active={dropActive ? "true" : undefined}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        if (!dropActive) setDropActive(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropActive(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        setDropActive(false);
        void dropFiles(event.dataTransfer.files, selected);
      }}
    >
      {tabsTarget && <WorkspacePortal target={tabsTarget}>{fileTabs}</WorkspacePortal>}
      <header className="ws-header">
        {calmNote ? (
          <nav className="ws-calm-location" aria-label="Current folder">
            <button type="button" onClick={() => setView("home")}>
              {desktopName}
            </button>
            {currentFolder
              .split("/")
              .filter(Boolean)
              .map((part, i, parts) => (
                <span key={parts.slice(0, i + 1).join("/")}>
                  {" "}
                  /{" "}
                  <button
                    type="button"
                    onClick={() => void openFolder(parts.slice(0, i + 1).join("/"))}
                  >
                    {part}
                  </button>
                </span>
              ))}
          </nav>
        ) : (
          <div>
            <h1>Files &amp; Inbox: {desktopName}</h1>
            <span className="ws-local-badge">
              <span />
              Local only
            </span>
          </div>
        )}
        <div className="ws-header-actions">
          {calmNote && <div className="ws-toolbar-slot" ref={setToolbarTarget} />}
          {!calmNote && (
            <>
              <button type="button" onClick={onReveal}>
                <Icon name="folder" />
                Open in Explorer
              </button>
              <label className="ws-search ws-header-search">
                <Icon name="search" />
                <input
                  aria-label="Find a file or folder"
                  value={query}
                  placeholder="Find a file or folder…"
                  onChange={(event) => {
                    setQuery(event.target.value);
                    if (event.target.value) setView("recent");
                  }}
                />
              </label>
              <button
                type="button"
                disabled={renaming || pasting}
                aria-label={`Paste into ${pasteDestination(selected, currentFolder) || desktopName}`}
                onClick={() => void pasteInto()}
              >
                <Icon name="papers" />
                {pasting
                  ? "Pasting…"
                  : clipboard
                    ? `${clipboard.mode === "cut" ? "Move" : "Paste"} ${clipboard.items.length}`
                    : "Paste"}
              </button>
              <button
                type="button"
                className="primary-action"
                aria-expanded={newMenu}
                disabled={renaming}
                onClick={() => setNewMenu(!newMenu)}
              >
                <Icon name="plus" />
                New
                <Icon name="chevron-down" />
              </button>
            </>
          )}
        </div>
      </header>
      {newMenu && (
        <div className="ws-new-menu">
          <small>Create in {folder || desktopName}</small>
          {NEW_ENTRY_OPTIONS.map(([kind, label]) => (
            <button
              type="button"
              key={kind}
              onClick={() => {
                if (kind === "markdown") {
                  setNewMenu(false);
                  void createEntry("markdown", "Untitled", true, folder);
                  return;
                }
                stageCreate(kind, folder, "content");
              }}
            >
              <Icon name={newEntryIcon(kind)} />
              {label}
            </button>
          ))}
        </div>
      )}
      {pastePlan && (
        <section className="ws-paste-plan" aria-label="Confirm paste">
          <header>
            <strong>
              {pastePlan.conflicts > 0
                ? `${pastePlan.conflicts} of these already exist in ${pastePlan.destination || desktopName}`
                : `Some items cannot be ${pastePlan.operation === "cut" ? "moved" : "pasted"} into ${pastePlan.destination || desktopName}`}
            </strong>
            <small>Nothing here is replaced. Continue to paste, or cancel and rename first.</small>
          </header>
          <ul>
            {pastePlan.plan.map((item) => (
              <li key={item.sourcePath} data-blocked={item.blocked ? "true" : undefined}>
                <Icon name={item.kind === "folder" ? "folder" : "file"} />
                <span>{item.name}</span>
                {item.blocked ? (
                  <em>{item.blocked}</em>
                ) : item.conflict ? (
                  <em>pastes as {item.finalName}</em>
                ) : (
                  <em>pastes as is</em>
                )}
              </li>
            ))}
          </ul>
          <div className="ws-paste-actions">
            <button
              type="button"
              className="primary-action"
              disabled={pasting}
              onClick={() =>
                void commitPaste(pastePlan.sources, pastePlan.destination, pastePlan.operation)
              }
            >
              {pasting ? "Pasting…" : "Continue"}
            </button>
            <button type="button" disabled={pasting} onClick={() => setPastePlan(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}
      {message && (
        <div className="ws-notice" role="status">
          {message}
          <button type="button" aria-label="Dismiss message" onClick={() => setMessage("")}>
            <Icon name="close" />
          </button>
        </div>
      )}
      {reloadPath && !renaming && (
        <div className="ws-notice" role="alert">
          <span>Reloading discards this open draft. The saved file is not changed.</span>
          <button type="button" onClick={() => void reload()}>
            Discard draft and reload
          </button>
          <button type="button" onClick={() => setReloadPath(null)}>
            Keep editing
          </button>
        </div>
      )}
      <fieldset className="ws-body" disabled={renaming}>
        <WorkspacePortal target={null}>
          <fieldset className="ws-sidebar-surface" disabled={renaming}>
            <aside className="ws-tree" aria-label="Files and folders">
              {/* biome-ignore lint/a11y/noStaticElementInteractions: Delegated blur closes the controls menu only after focus leaves the header. */}
              <header
                className="ws-tree-header"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setTreeHeaderMenu(false);
                }}
              >
                <div className="ws-tree-identity">
                  <button
                    type="button"
                    className="ws-tree-workspace-icon"
                    aria-label="Open Files dashboard"
                    onClick={openFilesDashboard}
                  >
                    <Icon name="folder" />
                  </button>
                  <div>
                    <button
                      type="button"
                      className="ws-tree-workspace-name"
                      data-drop-target={dropTargetPath === "" ? "true" : undefined}
                      onClick={openFilesDashboard}
                      onDragOver={(event) => {
                        if (!event.dataTransfer.types.includes(WORKSPACE_ENTRY_DRAG_TYPE)) return;
                        event.preventDefault();
                        event.stopPropagation();
                        event.dataTransfer.dropEffect = "move";
                        setDropTargetPath("");
                      }}
                      onDrop={(event) => {
                        const sourcePath =
                          event.dataTransfer.getData(WORKSPACE_ENTRY_DRAG_TYPE) || draggedEntryPath;
                        if (!sourcePath) return;
                        event.preventDefault();
                        event.stopPropagation();
                        void moveEntryIntoFolder(sourcePath, "");
                      }}
                    >
                      {desktopName}
                      <Icon name="chevron-down" />
                    </button>
                    <small className="ws-tree-local-status">
                      <span /> Desktop · Local only
                    </small>
                  </div>
                </div>
                <div className="ws-tree-header-actions">
                  <button
                    type="button"
                    aria-label="New folder in current location"
                    onClick={() => {
                      setFolder(currentFolder);
                      stageCreate("folder", currentFolder, "tree");
                    }}
                  >
                    <Icon name="plus" />
                  </button>
                  <button
                    type="button"
                    aria-label="More Files actions"
                    aria-expanded={treeHeaderMenu}
                    onClick={() => setTreeHeaderMenu(!treeHeaderMenu)}
                  >
                    <Icon name="more" />
                  </button>
                  <button
                    type="button"
                    aria-label="Search files"
                    aria-pressed={treeSearchOpen}
                    onClick={() => {
                      setTreeSearchOpen(!treeSearchOpen);
                      if (treeSearchOpen) setTreeQuery("");
                    }}
                  >
                    <Icon name="search" />
                  </button>
                </div>
                {treeHeaderMenu && (
                  <fieldset className="ws-tree-header-menu">
                    <legend className="sr-only">Files actions</legend>
                    <button
                      type="button"
                      disabled={pasting}
                      onClick={() => {
                        setTreeHeaderMenu(false);
                        void pasteInto(null);
                      }}
                    >
                      <Icon name="papers" />{" "}
                      {clipboard?.mode === "cut" ? "Move here" : "Paste here"}
                      {clipboard ? ` (${clipboard.items.length})` : ""}
                    </button>
                    <button type="button" onClick={() => void refresh()}>
                      <Icon name="reload" /> Refresh files
                    </button>
                    <button type="button" onClick={onReveal}>
                      <Icon name="folder" /> Open in Explorer
                    </button>
                    <button type="button" onClick={onSettings}>
                      <Icon name="settings" /> Files settings
                    </button>
                  </fieldset>
                )}
              </header>
              {treeSearchOpen && (
                <label className="ws-tree-search">
                  <Icon name="search" />
                  <input
                    aria-label="Search this file tree"
                    value={treeQuery}
                    placeholder="Search files and folders…"
                    onChange={(event) => setTreeQuery(event.target.value)}
                  />
                </label>
              )}
              <small className="ws-folder-location">
                Create in: {(currentFolder || "Desktop root").replaceAll("/", " / ")}
              </small>
              {tree("")}
              {loading && !index && <p className="ws-muted">Reading local files…</p>}
              <footer>
                <button
                  type="button"
                  className="ws-tree-new-folder"
                  onClick={() => {
                    setFolder(currentFolder);
                    stageCreate("folder", currentFolder, "tree");
                  }}
                >
                  <Icon name="plus" /> New Folder
                </button>
                <div className="ws-tree-meta">
                  <span>
                    <Icon name="papers" /> {rootItemCount} {rootItemCount === 1 ? "item" : "items"}
                  </span>
                  <button type="button" onClick={() => void refresh()}>
                    <Icon name="reload" /> {loading ? "Updating…" : updatedLabel}
                  </button>
                </div>
              </footer>
            </aside>
          </fieldset>
        </WorkspacePortal>
        <hr
          className="ws-tree-resizer"
          aria-label="Resize Files pane"
          aria-orientation="vertical"
          onPointerDown={startFilesTreeResize}
        />
        <div className="ws-main">
          {view === "home" && (
            <WorkspaceHome
              files={files}
              folders={rootFolders}
              onFolder={(entry) => void openEntry(entry)}
              onNewFolder={() => {
                setFolder("");
                stageCreate("folder", "", "content");
              }}
              onFocus={() => onOpenApp?.("pomodoro")}
              inboxFolder={inboxFolder}
              documents={documents}
              capture={capture}
              captureBusy={captureBusy}
              onCaptureChange={setCapture}
              onCapture={(browser) => void captureNote(browser)}
              onOpen={(entry) => void openEntry(entry)}
              onInbox={() => void openFolder(inboxFolder)}
              onNew={(kind) => {
                setFolder("");
                stageCreate(kind, "", "content");
              }}
              onRecent={() => setView("recent")}
            />
          )}
          {view === "recent" && (
            <section className="ws-recent">
              <h2>{query ? "Find your files" : "Recent files"}</h2>
              <p className="ws-muted">Sorted by when the local file was last edited.</p>
              <WorkspaceFileRows
                entries={files.filter((entry) =>
                  entry.relativePath.toLowerCase().includes(query.toLowerCase()),
                )}
                onOpen={(entry) => void openEntry(entry)}
              />
              {!files.some((entry) =>
                entry.relativePath.toLowerCase().includes(query.toLowerCase()),
              ) && <p className="ws-empty-copy">No matching files in this index.</p>}
            </section>
          )}
          {view === "files" && (
            <div className="ws-editing">
              {!calmNote && (
                <nav className="ws-breadcrumbs" aria-label="Current folder">
                  <button type="button" onClick={() => void openFolder("")}>
                    {desktopName}
                  </button>
                  {folder
                    .split("/")
                    .filter(Boolean)
                    .map((part, i, parts) => (
                      <span key={parts.slice(0, i + 1).join("/")}>
                        {" "}
                        /{" "}
                        <button
                          type="button"
                          onClick={() => void openFolder(parts.slice(0, i + 1).join("/"))}
                        >
                          {part}
                        </button>
                      </span>
                    ))}
                </nav>
              )}
              {!tabsTarget && (!calmNote || tabs.length > 1) && fileTabs}
              {chooseBeside && (
                <div className="ws-split-picker">
                  <strong>Open a file beside this one</strong>
                  <button type="button" onClick={() => setChooseBeside(false)}>
                    Cancel
                  </button>
                  {files
                    .filter(
                      (entry) => entry.fileType !== "other" && entry.relativePath !== activePath,
                    )
                    .map((entry) => (
                      <button
                        type="button"
                        key={entry.id}
                        onClick={() => void openEntry(entry, true)}
                      >
                        {entry.relativePath}
                      </button>
                    ))}
                  {files.filter(
                    (entry) => entry.fileType !== "other" && entry.relativePath !== activePath,
                  ).length === 0 && <p>Create another note or board first.</p>}
                </div>
              )}
              {activeTab ? (
                <>
                  <div className={researchOpen ? "ws-desk-with-source" : "ws-desk"}>
                    <div
                      className={`ws-panes ${besideTab && besidePath !== activePath ? "is-split" : ""}`}
                    >
                      {documentPane(activeTab)}
                      {besideTab && besidePath !== activePath && (
                        <div className="ws-beside">
                          <button
                            type="button"
                            className="ws-close-split"
                            onClick={() => setBesidePath(null)}
                          >
                            Close split
                            <Icon name="close" />
                          </button>
                          {documentPane(besideTab)}
                        </div>
                      )}
                    </div>
                    {researchOpen && onSourceTab && onResearchUrl && onSourceViewport && (
                      <WorkspaceSource
                        key={activeTab?.document.relativePath ?? "no-document"}
                        destination={
                          activeTab ? workspaceDisplayName(activeTab.document.name) : null
                        }
                        tabs={browserTabs}
                        active={sourceTab}
                        suspended={
                          renaming ||
                          openTools.size > 0 ||
                          newMenu ||
                          Boolean(newKind || renameTarget || reloadPath || chooseBeside)
                        }
                        canInsert={canInsertSource && !renaming}
                        onSelect={onSourceTab}
                        onNavigate={onResearchUrl}
                        onViewport={onSourceViewport}
                        onInsert={insertSource}
                        onClose={() => setResearchOpen(false)}
                      />
                    )}
                  </div>
                  {connectionsOpen && (
                    <section className="ws-link-context" aria-label="Connections">
                      <header>
                        <h3>
                          Connections · {incoming.length} incoming · {references.length} outgoing
                        </h3>
                        <button type="button" onClick={() => setConnectionsOpen(false)}>
                          Close connections
                        </button>
                      </header>
                      <p className="ws-muted">
                        From indexed notes and boards in this desktop. Refresh after outside edits.
                        Repair links by editing the source; no files are automatically changed.
                      </p>
                      <div className="ws-context-columns">
                        <section>
                          <h3>Backlinks</h3>
                          {incoming.map((document) => (
                            <button
                              type="button"
                              key={document.relativePath}
                              onClick={() => {
                                const entry = entries.find(
                                  (item) => item.relativePath === document.relativePath,
                                );
                                if (entry) void openEntry(entry);
                              }}
                            >
                              {workspaceDocumentTitle(document)}
                            </button>
                          ))}
                          {!incoming.length && (
                            <small>No incoming links found in the indexed files.</small>
                          )}
                        </section>
                        <section>
                          <h3>Outgoing references</h3>
                          {[
                            ...new Map(
                              references.map((reference) => [reference.target, reference]),
                            ).values(),
                          ].map((reference) => {
                            const resolved = resolveNoteReference(
                              reference.target,
                              activePath ?? "",
                              entries,
                            );
                            return (
                              <button
                                type="button"
                                key={reference.target}
                                onClick={() => handleLink(reference.target, activePath ?? "")}
                              >
                                <span>
                                  {resolved.kind === "blocked"
                                    ? "Blocked private or unsafe reference"
                                    : reference.label}
                                </span>
                                <small>
                                  {resolved.kind === "missing"
                                    ? "Not found · review"
                                    : resolved.kind === "ambiguous"
                                      ? "Ambiguous · review"
                                      : resolved.kind === "url"
                                        ? "HTTPS source · not fetched"
                                        : resolved.kind}
                                </small>
                              </button>
                            );
                          })}
                          {!references.length && (
                            <small>Add [[Note name]] to connect this file.</small>
                          )}
                        </section>
                      </div>
                    </section>
                  )}
                </>
              ) : (
                <div className="ws-folder-home">
                  <header className="ws-folder-heading">
                    {currentFolderEntry &&
                    renameTarget?.relativePath === currentFolderEntry.relativePath &&
                    renameSurface === "content" ? (
                      renameEditor(currentFolderEntry, "content")
                    ) : (
                      <div>
                        <h2>
                          {currentFolderEntry ? (
                            <button
                              type="button"
                              className="ws-title-button"
                              aria-label="Rename current folder"
                              onClick={() => startRename(currentFolderEntry, "content")}
                            >
                              {folder.split("/").pop()} <Icon name="edit" />
                            </button>
                          ) : (
                            desktopName
                          )}
                        </h2>
                        <p>
                          {index?.directories[folder]?.entries.length ?? 0} items in this location
                        </p>
                      </div>
                    )}
                    <div className="ws-folder-heading-actions">
                      <select
                        aria-label="Sort folder contents"
                        value={folderOrder.mode}
                        onChange={(event) =>
                          changeFolderSort(event.target.value as WorkspaceFolderSortMode)
                        }
                      >
                        <option value="name-asc">Name A–Z</option>
                        <option value="name-desc">Name Z–A</option>
                        <option value="type">Type</option>
                        <option value="modified-desc">Recently modified</option>
                        <option value="modified-asc">Oldest modified</option>
                        <option value="manual">Manual — drag rows</option>
                      </select>
                      <button
                        type="button"
                        className="primary-action"
                        onClick={() => setNewMenu(true)}
                      >
                        <Icon name="plus" />
                        New here
                      </button>
                    </div>
                  </header>
                  {/* biome-ignore lint/a11y/noStaticElementInteractions: The list background is a native drop target for the folder currently being viewed. */}
                  <div
                    className="ws-folder-list"
                    data-drop-target={dropTargetPath === folder ? "true" : undefined}
                    onDragOver={(event) => {
                      if (!event.dataTransfer.types.includes(WORKSPACE_ENTRY_DRAG_TYPE)) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      setDropTargetPath(folder);
                    }}
                    onDrop={(event) => {
                      const sourcePath =
                        event.dataTransfer.getData(WORKSPACE_ENTRY_DRAG_TYPE) || draggedEntryPath;
                      if (!sourcePath) return;
                      event.preventDefault();
                      void moveEntryIntoFolder(sourcePath, folder);
                    }}
                  >
                    <div className="ws-folder-list-head" aria-hidden="true">
                      <span>Name</span>
                      <span>Type</span>
                      <span>Modified</span>
                      <span />
                    </div>
                    {newKind &&
                      newSurface === "content" &&
                      newParentPath === folder &&
                      createEditor("content", folder)}
                    {sortedFolderEntries.map((entry) =>
                      renameTarget?.relativePath === entry.relativePath &&
                      renameSurface === "content" ? (
                        <div className="ws-folder-list-editor" key={entry.id}>
                          {renameEditor(entry, "content")}
                        </div>
                      ) : (
                        // biome-ignore lint/a11y/noStaticElementInteractions: The row delegates native reorder and folder-move drop events to its buttons.
                        <div
                          className="ws-folder-list-row"
                          key={entry.id}
                          data-manual-order={folderOrder.mode === "manual" ? "true" : undefined}
                          data-dragging={
                            draggedEntryPath === entry.relativePath ? "true" : undefined
                          }
                          data-drop-target={
                            dropTargetPath === entry.relativePath ? "true" : undefined
                          }
                          onDragOver={(event) => {
                            if (!event.dataTransfer.types.includes(WORKSPACE_ENTRY_DRAG_TYPE))
                              return;
                            if (entry.kind === "folder") {
                              event.preventDefault();
                              event.stopPropagation();
                              event.dataTransfer.dropEffect = "move";
                              setDropTargetPath(entry.relativePath);
                            } else {
                              moveFolderEntry(entry.relativePath, event);
                            }
                          }}
                          onDragLeave={(event) => {
                            if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                              setDropTargetPath((current) =>
                                current === entry.relativePath ? null : current,
                              );
                          }}
                          onDrop={(event) => {
                            const sourcePath =
                              event.dataTransfer.getData(WORKSPACE_ENTRY_DRAG_TYPE) ||
                              draggedEntryPath;
                            if (!sourcePath) return;
                            event.preventDefault();
                            event.stopPropagation();
                            if (entry.kind === "folder") {
                              void moveEntryIntoFolder(sourcePath, entry.relativePath);
                            } else {
                              finishEntryDrag();
                            }
                          }}
                        >
                          <button
                            type="button"
                            className="ws-entry-drag-handle"
                            draggable
                            aria-label={`Drag ${workspaceEntryTitle(entry)}`}
                            title={`Drag ${workspaceEntryTitle(entry)}`}
                            onDragStart={(event) =>
                              startEntryDrag(event, entry, folderOrder.mode === "manual")
                            }
                            onDragEnd={finishEntryDrag}
                          >
                            <Icon name="move" />
                          </button>
                          <button
                            type="button"
                            className="ws-folder-list-open"
                            onClick={() => void openEntry(entry)}
                          >
                            <Icon name={entryIcon(entry)} />
                            <strong>{workspaceEntryTitle(entry)}</strong>
                          </button>
                          <small>{entry.kind === "folder" ? "Folder" : entry.fileType}</small>
                          <time>
                            {new Date(entry.updatedAt).toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                            })}
                          </time>
                          <button
                            type="button"
                            className="ws-folder-list-edit"
                            aria-label={`Edit ${workspaceEntryTitle(entry)} name`}
                            onClick={() => startRename(entry, "content")}
                          >
                            <Icon name="edit" />
                          </button>
                        </div>
                      ),
                    )}
                    {!folderEntries.length && (
                      <div className="ws-folder-empty">
                        <Icon name="folder" />
                        <strong>This folder is ready.</strong>
                        <span>Create a note, board, or folder to begin.</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          {(!calmNote || index?.partial) && (
            <footer className="ws-bottom">
              <span>
                <Icon name="lock" />
                Your files stay on this computer. Notes are never deleted here.
              </span>
              <span>
                {loading
                  ? "Reading local files…"
                  : index?.partial
                    ? "Partial index · larger files and folders may be omitted"
                    : `${files.length} local files`}
              </span>
            </footer>
          )}
        </div>
      </fieldset>
    </section>
  );
}
