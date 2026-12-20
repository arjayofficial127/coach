export const IPC = {
  shellTakeLaunchUrl: "shell:take-launch-url",
  shellTakeLaunchToday: "shell:take-launch-today",
  shellSetPendingWrites: "shell:set-pending-writes",
  shellSetAppearance: "shell:set-appearance",
  shellGetZoom: "shell:get-zoom",
  shellSetZoom: "shell:set-zoom",
  browserSetBounds: "browser:set-bounds",
  browserSetLivePreviews: "browser:set-live-previews",
  browserNavigate: "browser:navigate",
  browserBack: "browser:back",
  browserForward: "browser:forward",
  browserReload: "browser:reload",
  browserSnapshot: "browser:snapshot",
  browserCaptureSelection: "browser:capture-selection",
  browserCaptureTabPreview: "browser:capture-tab-preview",
  browserSearchTabContents: "browser:search-tab-contents",
  browserLoadSiteIcons: "browser:load-site-icons",
  browserCreateTab: "browser:create-tab",
  browserSwitchTab: "browser:switch-tab",
  browserCloseTab: "browser:close-tab",
  browserReorderTabs: "browser:reorder-tabs",
  browserSetVisible: "browser:set-visible",
  browserPrivacySummary: "browser:privacy-summary",
  browserClearWebsiteData: "browser:clear-website-data",
  browserState: "browser:state",
  browserLinkAction: "browser:link-action",
  profilesState: "profiles:state",
  profilesCreate: "profiles:create",
  profilesUpdate: "profiles:update",
  profilesChooseAvatar: "profiles:choose-avatar",
  profilesClearAvatar: "profiles:clear-avatar",
  profilesSwitch: "profiles:switch",
  profilesOpenWindow: "profiles:open-window",
  shellCommand: "shell:command",
  markdownOpen: "markdown:open",
  markdownOpenFolder: "markdown:open-folder",
  markdownOpenRelative: "markdown:open-relative",
  markdownTakePending: "markdown:take-pending",
  markdownRead: "markdown:read",
  markdownSave: "markdown:save",
  markdownSaveAs: "markdown:save-as",
  markdownReadImage: "markdown:read-image",
  markdownSetEditorActive: "markdown:set-editor-active",
  rootsList: "roots:list",
  rootsPerform: "roots:perform",
  vaultCreateDisposable: "vault:create-disposable",
  vaultChoose: "vault:choose",
  vaultCurrent: "vault:current",
  vaultSaveProbeNote: "vault:save-probe-note",
  vaultListSavedLinks: "vault:list-saved-links",
  vaultSetReadingStatus: "vault:set-reading-status",
  vaultUpdateSavedLinkMetadata: "vault:update-saved-link-metadata",
  vaultOpenSavedLinkInObsidian: "vault:open-saved-link-in-obsidian",
  vaultRevealSavedLink: "vault:reveal-saved-link",
  vaultListCanvasPages: "vault:list-canvas-pages",
  vaultCreateCanvasPage: "vault:create-canvas-page",
  vaultGetCanvasPage: "vault:get-canvas-page",
  vaultSaveCanvasPage: "vault:save-canvas-page",
  vaultTrashSavedLink: "vault:trash-saved-link",
  vaultTrashCanvasPage: "vault:trash-canvas-page",
  vaultRestoreTrash: "vault:restore-trash",
  vaultRevealCanvasReference: "vault:reveal-canvas-reference",
  vaultReferenceIndex: "vault:reference-index",
  vaultDisconnect: "vault:disconnect",
  workspaceSyncDesktops: "workspace:sync-desktops",
  workspaceCaptureInbox: "workspace:capture-inbox",
  workspaceRevealDesktop: "workspace:reveal-desktop",
  workspaceListDirectory: "workspace:list-directory",
  workspaceReadFile: "workspace:read-file",
  workspaceCreateEntry: "workspace:create-entry",
  workspaceSaveFile: "workspace:save-file",
  workspaceListFileRevisions: "workspace:list-file-revisions",
  workspaceReadFileRevision: "workspace:read-file-revision",
  workspaceRenameEntry: "workspace:rename-entry",
  workspacePasteEntries: "workspace:paste-entries",
  workspaceClipboardFiles: "workspace:clipboard-files",
  workspaceReadAsset: "workspace:read-asset",
  workspaceImportCanvasAssets: "workspace:import-canvas-assets",
  workspacePickCanvasAssets: "workspace:pick-canvas-assets",
  workspaceSnapshotFile: "workspace:snapshot-file",
  browserCaptureUrlPreview: "browser:capture-url-preview",
} as const;

export type ShellCommand =
  | "open-launch-url"
  | "open-markdown-files"
  | "focus-location"
  | "new-tab"
  | "close-tab"
  | "search"
  | "toggle-focus"
  | "show-focus"
  | "show-browser"
  | "show-files"
  | "show-today"
  | "show-pages"
  | "show-library"
  | "show-queue"
  | "show-apps"
  | "show-settings"
  | "zoom-in"
  | "zoom-out"
  | "zoom-reset"
  /** Main asks the shell to write pending task edits before the window closes. */
  | "flush-before-close";

export interface ShellAppearance {
  backgroundColor: string;
  symbolColor: string;
}

export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LiveTabPreviewBounds {
  tabId: string;
  bounds: BrowserBounds;
}

export interface BrowserState {
  id: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
  siteIconDataUrl?: string | null;
}

export interface BrowserSnapshot {
  activeTabId: string;
  tabs: BrowserState[];
}

export interface BrowserSourceCapture {
  url: string;
  title: string;
  text: string;
}

export type BrowserLinkActionKind =
  | "open"
  | "open-background"
  | "open-foreground"
  | "favorite"
  | "queue"
  | "save";

export interface BrowserLinkAction {
  action: BrowserLinkActionKind;
  url: string;
  title: string;
  sourceUrl: string;
}

export interface BrowserCreateTabInput {
  url?: string;
  activate?: boolean;
}

export interface BrowserPrivacySummary {
  cookieCount: number;
  cacheBytes: number;
}

export interface ProfileSummary {
  id: string;
  name: string;
  avatarDataUrl: string | null;
  primary: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProfileState {
  activeProfileId: string;
  profiles: ProfileSummary[];
}

export interface CreateProfileInput {
  name: string;
}

export interface UpdateProfileInput {
  id: string;
  name: string;
}

export interface ProfileSwitchResult {
  state: ProfileState;
  browser: BrowserSnapshot;
}

export interface VaultInfo {
  id: string;
  displayPath: string;
  disposable: boolean;
}

export interface ProbeNoteInput {
  title: string;
  url: string;
  description: string;
  folder?: string;
  desktopId?: string;
  readingStatus?: Extract<ReadingStatus, "saved" | "queued">;
}

export type ReadingStatus = "saved" | "queued" | "read";

export interface SaveNoteResult {
  id: string;
  title: string;
  url: string;
  description: string;
  savedAt: string;
  folder: string;
  desktopId: string;
  readingStatus: ReadingStatus;
  queuedAt: string;
  readAt: string;
  relativePath: string;
  absolutePath: string;
  bytesWritten: number;
}

export interface VaultTrashResult {
  token: string;
  kind: "saved-link" | "canvas-page";
  title: string;
}

export interface SavedLinkRecord {
  id: string;
  title: string;
  url: string;
  description: string;
  savedAt: string;
  folder: string;
  desktopId: string;
  readingStatus: ReadingStatus;
  queuedAt: string;
  readAt: string;
  relativePath: string;
}

export interface SetReadingStatusInput {
  id: string;
  status: ReadingStatus;
}

export interface UpdateSavedLinkMetadataInput {
  id: string;
  title: string;
  description: string;
}

export type CanvasLinkKind = "page" | "object" | "url" | "document" | "image" | "file";

export interface CanvasTypedLink {
  id: string;
  label: string;
  kind: CanvasLinkKind;
  target: string;
}

export interface CanvasNodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
}

export interface CanvasTextNode extends CanvasNodeBase {
  type: "text";
  text: string;
  latticeKind: "note" | "links";
  latticeTitle: string;
  latticeLinks?: CanvasTypedLink[];
}

export interface CanvasWebsiteNode extends CanvasNodeBase {
  type: "link";
  url: string;
  latticeKind: "iframe";
  latticeTitle: string;
  latticeDescription: string;
}

export interface CanvasFileNode extends CanvasNodeBase {
  type: "file";
  file: string;
  subpath?: string;
  latticeKind: "document" | "image" | "file";
  latticeTitle: string;
  latticeDescription: string;
}

export type CanvasPageNode = CanvasTextNode | CanvasWebsiteNode | CanvasFileNode;

export interface CanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: "top" | "right" | "bottom" | "left";
  fromEnd?: "none" | "arrow";
  toNode: string;
  toSide?: "top" | "right" | "bottom" | "left";
  toEnd?: "none" | "arrow";
  color?: string;
  label?: string;
}

export interface CanvasPageSummary {
  id: string;
  title: string;
  description: string;
  folder: string;
  createdAt: string;
  updatedAt: string;
  nodeCount: number;
}

export interface CanvasPageRecord extends CanvasPageSummary {
  version: 1;
  nodes: CanvasPageNode[];
  edges: CanvasEdge[];
}

export interface CreateCanvasPageInput {
  title: string;
  description: string;
  folder: string;
}

export interface SaveCanvasPageInput {
  id: string;
  title: string;
  description: string;
  nodes: CanvasPageNode[];
  edges: CanvasEdge[];
}

export interface RevealCanvasReferenceInput {
  pageId: string;
  nodeId: string;
  linkId?: string;
}

export type VaultReferenceStatus = "resolved" | "unresolved" | "external";

export interface VaultReferenceSource {
  kind: "page" | "saved-link";
  id: string;
  title: string;
  objectId?: string;
  objectTitle?: string;
}

export interface VaultReferenceEntry {
  id: string;
  kind: CanvasLinkKind;
  source: VaultReferenceSource;
  label: string;
  targetKey: string;
  targetLabel: string;
  status: VaultReferenceStatus;
  diagnostic: string;
  repairHint: string;
}

export interface VaultReferenceIndex {
  generatedAt: string;
  entries: VaultReferenceEntry[];
  unresolvedCount: number;
}

export interface DesktopFolderInput {
  id: string;
  name: string;
}

export type DesktopFolderArea = "Inbox" | "Notes" | "Files" | "Planner";

export interface DesktopFileItem {
  id: string;
  name: string;
  kind: "file" | "folder";
  area: DesktopFolderArea;
  size: number;
  updatedAt: string;
}

export interface DesktopFolderSummary {
  desktopId: string;
  desktopName: string;
  folderName: string;
  inboxCount: number;
  fileCount: number;
  items: DesktopFileItem[];
}

export interface LocalWorkspaceSnapshot {
  connected: boolean;
  rootName: string;
  desktops: DesktopFolderSummary[];
}

export interface CaptureDesktopInboxInput {
  desktopId: string;
  title: string;
  content: string;
  kind: "note" | "task" | "event";
}

export type WorkspaceEditableFileType = "markdown" | "text" | "coach" | "canvas" | "study";
/** Opened read-only in a viewer rather than an editor. */
export type WorkspaceViewableFileType = "image" | "pdf";
export type WorkspaceFileType = WorkspaceEditableFileType | WorkspaceViewableFileType | "other";

export interface WorkspacePathInput {
  desktopId: string;
  relativePath: string;
}

export interface WorkspaceDirectoryEntry {
  id: string;
  name: string;
  relativePath: string;
  kind: "file" | "folder";
  fileType: WorkspaceFileType;
  size: number;
  updatedAt: string;
  /** The file's own first line. Empty for folders, unreadable files, and empty notes. */
  title?: string;
}

export interface WorkspaceBreadcrumb {
  name: string;
  relativePath: string;
}

export interface WorkspaceDirectoryListing {
  desktopId: string;
  desktopName: string;
  folderName: string;
  relativePath: string;
  breadcrumbs: WorkspaceBreadcrumb[];
  entries: WorkspaceDirectoryEntry[];
  areaFolders?: Record<DesktopFolderArea, string>;
}

export interface WorkspaceFileDocument {
  desktopId: string;
  name: string;
  relativePath: string;
  fileType: WorkspaceEditableFileType | WorkspaceViewableFileType;
  /** Empty for viewable files; their bytes come through readAsset instead. */
  content: string;
  updatedAt: string;
  size?: number;
}

export interface WorkspaceFileRevision {
  id: string;
  savedAt: string;
  size: number;
  /** Present on snapshots the user named; those are never pruned automatically. */
  label?: string;
}

export interface WorkspaceFileRevisionDocument extends WorkspaceFileRevision {
  content: string;
}

export interface ReadWorkspaceFileRevisionInput extends WorkspacePathInput {
  revisionId: string;
}

export interface SnapshotWorkspaceFileInput extends WorkspacePathInput {
  label: string;
}

export interface ReadWorkspaceAssetInput {
  desktopId: string;
  /** Desktop-relative, or vault-relative (`Desktops/<folder>/...`) the way canvases store it. */
  path: string;
  scope: "desktop" | "vault";
}

export interface WorkspaceAsset {
  name: string;
  vaultPath: string;
  mime: string;
  size: number;
  updatedAt: string;
  dataUrl: string;
}

export interface NativeMarkdownDocument {
  id: string;
  name: string;
  path: string;
  content: string;
  revision: string;
}

export interface NativeMarkdownOpenResult {
  requested: boolean;
  documents: NativeMarkdownDocument[];
  errors: string[];
}

export interface NativeMarkdownSaveInput {
  id: string;
  revision: string;
  content: string;
}

export type NativeMarkdownSaveResult =
  | { status: "saved"; document: NativeMarkdownDocument }
  | { status: "conflict" };

export interface NativeMarkdownSaveAsInput {
  id?: string;
  content: string;
  suggestedName?: string;
}

export interface NativeMarkdownFilesApi {
  open(): Promise<NativeMarkdownOpenResult>;
  openFolder(): Promise<NativeMarkdownOpenResult>;
  openRelative(input: { id: string; relativePath: string }): Promise<NativeMarkdownOpenResult>;
  takePending(): Promise<NativeMarkdownOpenResult>;
  read(input: { id: string }): Promise<NativeMarkdownDocument>;
  save(input: NativeMarkdownSaveInput): Promise<NativeMarkdownSaveResult>;
  saveAs(input: NativeMarkdownSaveAsInput): Promise<NativeMarkdownDocument | null>;
  readImage(input: { id: string; relativePath: string }): Promise<WorkspaceAsset | null>;
  setEditorActive(active: boolean): Promise<void>;
}

export type CanvasAssetImportItem =
  /** A file on this computer, from a drop or the OS clipboard. */
  | { kind: "path"; path: string }
  /** Bytes already in the renderer, such as a screenshot pasted from the clipboard. */
  | { kind: "bytes"; name: string; mime: string; base64: string }
  /** An HTTPS image fetched by the main process. */
  | { kind: "url"; url: string };

export interface ImportCanvasAssetsInput {
  desktopId: string;
  /** Desktop-relative path of the board; copies land in a sibling `<name>.assets` folder. */
  canvasPath: string;
  items: CanvasAssetImportItem[];
}

export type CanvasAssetImportResult =
  | {
      ok: true;
      name: string;
      relativePath: string;
      vaultPath: string;
      size: number;
      mime: string;
      origin?: string;
      url?: string;
    }
  | { ok: false; name: string; reason: string };

export interface ImportCanvasAssetsResult {
  /** Desktop-relative path of the assets folder. */
  assetsFolder: string;
  items: CanvasAssetImportResult[];
}

export interface PickCanvasAssetsInput {
  desktopId: string;
  canvasPath: string;
  accept?: "image" | "pdf" | "any";
}

export interface PasteWorkspaceSource {
  /** "workspace" paths are resolved inside the connected folder; "external" ones come from the OS. */
  origin: "workspace" | "external";
  path: string;
}

export interface PasteWorkspacePlanItem {
  sourcePath: string;
  origin?: "workspace" | "external";
  name: string;
  /** The name this item would take, after numbering around anything already there. */
  finalName: string;
  kind: "file" | "folder";
  conflict: boolean;
  pasted?: boolean;
  /** True when the item was relocated rather than duplicated. */
  moved?: boolean;
  blocked?: string;
}

export interface PasteWorkspaceEntriesInput {
  desktopId: string;
  /** Destination folder, relative to the desktop root. */
  relativePath: string;
  sources: PasteWorkspaceSource[];
  /** Clipboard images have bytes without a path. They go through the same copy operation. */
  images?: { mime: string; base64: string }[];
  filesOnly?: boolean;
  /** "scan" reports what would happen and writes nothing; "apply" performs the work. */
  mode: "scan" | "apply";
  /**
   * "copy" duplicates; "move" relocates a workspace item and leaves nothing behind. Files from
   * outside the workspace are always copied, because the file manager does not tell Coach whether
   * the user cut or copied them.
   */
  operation?: "copy" | "move";
}

export interface PasteWorkspaceResult {
  mode: "scan" | "apply";
  operation: "copy" | "move";
  plan: PasteWorkspacePlanItem[];
  conflicts: number;
  pasted: number;
  blocked: number;
  listing: WorkspaceDirectoryListing | null;
}

export interface CreateWorkspaceEntryInput {
  desktopId: string;
  parentPath: string;
  name: string;
  kind: "folder" | "file";
  fileType?: WorkspaceEditableFileType;
  coachKind?: "document" | "board" | "planner";
  allocateAvailableName?: boolean;
}

export interface CreateWorkspaceEntryResult extends WorkspaceDirectoryListing {
  created: WorkspaceDirectoryEntry;
}

export interface SaveWorkspaceFileInput extends WorkspacePathInput {
  content: string;
  expectedUpdatedAt: string;
}

export interface RenameWorkspaceEntryInput extends WorkspacePathInput {
  newName: string;
  /** Optional destination folder. Omit it to rename in place. */
  parentPath?: string;
  kind: "file" | "folder";
  expectedUpdatedAt: string;
}

export interface RenameWorkspaceEntryResult {
  fromPath: string;
  toPath: string;
  name: string;
  kind: "file" | "folder";
}

export interface CoachRootsState {
  activeId: string | null;
  roots: Array<{ id: string; name: string; location: string; available: boolean }>;
}

export type CoachRootAction = "choose" | "open" | "import" | "export" | "reveal";

export interface LatticeApi {
  markdownFiles: NativeMarkdownFilesApi;
  shell: {
    takeLaunchUrl(): Promise<string | null>;
    /** True once after Coach was opened (or focused) with `--open-today`. */
    takeLaunchToday?(): Promise<boolean>;
    /** Tell main the shell holds edits not yet on disk, so closing waits for them. */
    setPendingWrites?(pending: boolean): Promise<void>;
    onCommand(listener: (command: ShellCommand) => void): () => void;
    setAppearance(input: ShellAppearance): Promise<ShellAppearance>;
    getZoom(): Promise<number>;
    setZoom(percent: number): Promise<number>;
  };
  browser: {
    setBounds(bounds: BrowserBounds): Promise<void>;
    setLivePreviews(previews: LiveTabPreviewBounds[]): Promise<void>;
    navigate(input: string): Promise<void>;
    back(): Promise<void>;
    forward(): Promise<void>;
    reload(): Promise<void>;
    snapshot(): Promise<BrowserSnapshot>;
    captureTabPreview(tabId: string): Promise<string | null>;
    /** Loads an HTTPS page in a hidden isolated view and returns a PNG data URL of it. */
    captureUrlPreview(url: string): Promise<string | null>;
    searchTabContents(tabIds: string[], query: string): Promise<string[]>;
    loadSiteIcons(urls: string[]): Promise<Record<string, string>>;
    captureSelection(tabId: string): Promise<BrowserSourceCapture>;
    createTab(input?: string | BrowserCreateTabInput): Promise<BrowserSnapshot>;
    switchTab(tabId: string): Promise<BrowserSnapshot>;
    closeTab(tabId: string): Promise<BrowserSnapshot>;
    reorderTabs(tabIds: readonly string[]): Promise<BrowserSnapshot>;
    setVisible(visible: boolean): Promise<void>;
    privacySummary(): Promise<BrowserPrivacySummary>;
    clearWebsiteData(): Promise<BrowserPrivacySummary>;
    onState(listener: (state: BrowserState) => void): () => void;
    onLinkAction(listener: (action: BrowserLinkAction) => void): () => void;
  };
  profiles: {
    state(): Promise<ProfileState>;
    create(input: CreateProfileInput): Promise<ProfileSwitchResult>;
    update(input: UpdateProfileInput): Promise<ProfileState>;
    chooseAvatar(profileId: string): Promise<ProfileState>;
    clearAvatar(profileId: string): Promise<ProfileState>;
    switch(profileId: string): Promise<ProfileSwitchResult>;
    openWindow(profileId: string): Promise<void>;
  };
  roots: {
    list(): Promise<CoachRootsState | null>;
    perform(action: CoachRootAction, id?: string): Promise<boolean>;
  };
  vault: {
    createDisposable(): Promise<VaultInfo>;
    choose(): Promise<VaultInfo | null>;
    current(): Promise<VaultInfo | null>;
    saveProbeNote(input: ProbeNoteInput): Promise<SaveNoteResult>;
    listSavedLinks(): Promise<SavedLinkRecord[]>;
    setReadingStatus(input: SetReadingStatusInput): Promise<SavedLinkRecord>;
    updateSavedLinkMetadata(input: UpdateSavedLinkMetadataInput): Promise<SavedLinkRecord>;
    openSavedLinkInObsidian(id: string): Promise<void>;
    revealSavedLink(id: string): Promise<void>;
    listCanvasPages(): Promise<CanvasPageSummary[]>;
    createCanvasPage(input: CreateCanvasPageInput): Promise<CanvasPageRecord>;
    getCanvasPage(id: string): Promise<CanvasPageRecord>;
    saveCanvasPage(input: SaveCanvasPageInput): Promise<CanvasPageRecord>;
    trashSavedLink(id: string): Promise<VaultTrashResult>;
    trashCanvasPage(id: string): Promise<VaultTrashResult>;
    restoreTrash(token: string): Promise<void>;
    revealCanvasReference(input: RevealCanvasReferenceInput): Promise<void>;
    referenceIndex(): Promise<VaultReferenceIndex>;
    disconnect(): Promise<void>;
  };
  localWorkspace: {
    syncDesktops(desktops: DesktopFolderInput[]): Promise<LocalWorkspaceSnapshot>;
    captureInbox(input: CaptureDesktopInboxInput): Promise<LocalWorkspaceSnapshot>;
    revealDesktop(desktopId: string): Promise<void>;
    listDirectory(input: WorkspacePathInput): Promise<WorkspaceDirectoryListing>;
    readFile(input: WorkspacePathInput): Promise<WorkspaceFileDocument>;
    createEntry(input: CreateWorkspaceEntryInput): Promise<CreateWorkspaceEntryResult>;
    saveFile(input: SaveWorkspaceFileInput): Promise<WorkspaceFileDocument>;
    listFileRevisions?(input: WorkspacePathInput): Promise<WorkspaceFileRevision[]>;
    readFileRevision?(
      input: ReadWorkspaceFileRevisionInput,
    ): Promise<WorkspaceFileRevisionDocument>;
    renameEntry(input: RenameWorkspaceEntryInput): Promise<RenameWorkspaceEntryResult>;
    pasteEntries(input: PasteWorkspaceEntriesInput): Promise<PasteWorkspaceResult>;
    readAsset(input: ReadWorkspaceAssetInput): Promise<WorkspaceAsset>;
    importCanvasAssets(input: ImportCanvasAssetsInput): Promise<ImportCanvasAssetsResult>;
    /** Opens the OS file picker in main and copies the chosen files beside the board. */
    pickCanvasAssets(input: PickCanvasAssetsInput): Promise<ImportCanvasAssetsResult | null>;
    snapshotFile(input: SnapshotWorkspaceFileInput): Promise<WorkspaceFileRevision>;
    /** Absolute paths of files copied in the OS file manager, when it offers any. */
    clipboardFiles(): Promise<string[]>;
    /** Real path of a file dropped onto the window, resolved in the preload bridge. */
    pathForDroppedFile(file: File): string;
  };
}
