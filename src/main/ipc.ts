import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  type BrowserWindow,
  clipboard,
  dialog,
  type IpcMainInvokeEvent,
  ipcMain,
  shell,
} from "electron";
import { z } from "zod";
import type {
  BrowserBounds,
  BrowserCreateTabInput,
  BrowserPrivacySummary,
  BrowserSnapshot,
  LiveTabPreviewBounds,
  ProfileState,
  ProfileSwitchResult,
} from "../shared/contracts";
import { IPC } from "../shared/contracts";
import { clampZoomPercent } from "../shared/zoom";
import { MARKDOWN_EXTENSIONS, MarkdownFiles } from "./markdown-files";
import type { MarkdownLaunch } from "./markdown-launch";
import { isTrustedShellUrl } from "./policies/shell-origin";
import type { RootController } from "./roots/root-controller";
import {
  parseCreateCanvasPageInput,
  parseRevealCanvasReferenceInput,
  parseSaveCanvasPageInput,
} from "./vault/canvas-page";
import type { VaultService } from "./vault/vault-service";

const boundsSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
});

const shellAppearanceSchema = z
  .object({
    backgroundColor: z.string().regex(/^#[0-9a-f]{6}$/i),
    symbolColor: z.string().regex(/^#[0-9a-f]{6}$/i),
  })
  .strict();

const noteSchema = z.object({
  title: z.string().trim().min(1).max(200),
  url: z
    .string()
    .url()
    .max(2048)
    .refine((value) => value.startsWith("https://"), {
      message: "Only HTTPS source URLs are allowed.",
    }),
  description: z.string().max(4000),
  folder: z.string().trim().max(80).optional(),
  desktopId: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-zA-Z0-9_-]+$/)
    .optional(),
  readingStatus: z.enum(["saved", "queued"]).optional(),
});

const readingStatusSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(["saved", "queued", "read"]),
});

const savedLinkMetadataSchema = z.object({
  id: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(4000),
});

const tabIdSchema = z.string().uuid();
const tabOrderSchema = z.array(tabIdSchema).max(100);
const browserTabUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => value === "about:blank" || value.startsWith("https://"), {
    message: "Only HTTPS tab URLs are allowed.",
  });
const browserCreateTabSchema = z
  .union([
    browserTabUrlSchema,
    z
      .object({
        url: browserTabUrlSchema.optional(),
        activate: z.boolean().optional(),
      })
      .strict(),
  ])
  .optional();
const tabContentSearchSchema = z
  .object({
    tabIds: z.array(tabIdSchema).max(100),
    query: z.string().trim().min(1).max(200),
  })
  .strict();
const siteIconUrlsSchema = z
  .array(
    z
      .string()
      .url()
      .max(2048)
      .refine((value) => /^https?:\/\//i.test(value), {
        message: "Only HTTP(S) URLs can provide site icons.",
      }),
  )
  .max(48);
const profileIdSchema = z.string().uuid();
const createProfileSchema = z.object({
  name: z.string().trim().min(1).max(40),
});
const updateProfileSchema = createProfileSchema.extend({ id: profileIdSchema });
const desktopFoldersSchema = z
  .array(
    z
      .object({
        id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
        name: z.string().trim().min(1).max(40),
      })
      .strict(),
  )
  .max(12);
const desktopInboxSchema = z
  .object({
    desktopId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    title: z.string().trim().min(1).max(120),
    content: z.string().trim().min(1).max(20_000),
    kind: z.enum(["note", "task", "event"]),
  })
  .strict();
const workspacePathSchema = z
  .object({
    desktopId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    relativePath: z.string().max(500),
  })
  .strict();
const workspaceCreateEntrySchema = z
  .object({
    desktopId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    parentPath: z.string().max(500),
    name: z.string().trim().min(1).max(120),
    kind: z.enum(["folder", "file"]),
    fileType: z.enum(["markdown", "text", "coach", "canvas", "study"]).optional(),
    coachKind: z.enum(["document", "board", "planner"]).optional(),
    allocateAvailableName: z.boolean().optional(),
  })
  .strict()
  .refine((input) => input.kind === "folder" || Boolean(input.fileType), {
    message: "Choose a Coach file type.",
    path: ["fileType"],
  });
const workspaceSaveFileSchema = workspacePathSchema.extend({
  content: z.string().max(2_000_000),
  expectedUpdatedAt: z.string().datetime(),
});
const markdownIdSchema = z.object({ id: z.string().uuid() }).strict();
const markdownContentSchema = z.string().max(2_000_000);
const markdownSaveSchema = markdownIdSchema.extend({
  content: markdownContentSchema,
  revision: z.string().regex(/^[0-9a-f]{64}$/),
});
const markdownSaveAsSchema = z
  .object({
    id: z.string().uuid().optional(),
    content: markdownContentSchema,
    suggestedName: z.string().trim().min(1).max(200).optional(),
  })
  .strict();
const markdownImageSchema = markdownIdSchema.extend({ relativePath: z.string().min(1).max(4000) });
const markdownFileFilters = [{ name: "Markdown", extensions: MARKDOWN_EXTENSIONS }];
const workspaceReadFileRevisionSchema = workspacePathSchema.extend({
  revisionId: z.string().regex(/^\d{13}-[0-9a-f-]{36}$/),
});
const maxClipboardImageBytes = 16 * 1024 * 1024;
const maxClipboardImageBase64 = Math.ceil(maxClipboardImageBytes / 3) * 4;
const workspacePasteEntriesSchema = workspacePathSchema.extend({
  sources: z
    .array(
      z
        .object({ origin: z.enum(["workspace", "external"]), path: z.string().min(1).max(4_000) })
        .strict(),
    )
    .max(200),
  images: z
    .array(
      z
        .object({
          mime: z.enum(["image/png", "image/jpeg", "image/webp", "image/gif"]),
          base64: z.string().min(1).max(maxClipboardImageBase64),
        })
        .strict(),
    )
    .max(10)
    .optional(),
  filesOnly: z.boolean().optional(),
  mode: z.enum(["scan", "apply"]),
  operation: z.enum(["copy", "move"]).optional(),
});
const attachmentExtensions = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

async function pasteFiles(vault: VaultService, payload: unknown) {
  const { images, ...input } = workspacePasteEntriesSchema.parse(payload);
  if (!images?.length) {
    if (!input.sources.length) throw new Error("Choose files to paste.");
    return vault.pasteWorkspaceEntries(input);
  }
  if (input.mode !== "apply" || input.operation === "move")
    throw new Error("Clipboard images can only be copied.");
  if (
    images.reduce((sum, { base64 }) => sum + base64.length, 0) >
    maxClipboardImageBase64 + 4 * images.length
  )
    throw new Error("Clipboard images must total 16 MB or less.");
  const stagedImages = images.map(({ base64, mime }) => ({
    bytes: Buffer.from(base64, "base64"),
    mime,
  }));
  if (
    stagedImages.some(({ bytes }) => !bytes.length) ||
    stagedImages.reduce((sum, { bytes }) => sum + bytes.length, 0) > maxClipboardImageBytes
  )
    throw new Error("Clipboard images must total 16 MB or less.");
  const folder = await mkdtemp(path.join(tmpdir(), "coach-clipboard-"));
  try {
    const sources = [...input.sources];
    for (const [index, { bytes, mime }] of stagedImages.entries()) {
      const sourceFolder = path.join(folder, String(index));
      await mkdir(sourceFolder);
      const source = path.join(sourceFolder, `Pasted image.${attachmentExtensions[mime]}`);
      await writeFile(source, bytes, { mode: 0o600 });
      sources.push({ origin: "external", path: source });
    }
    return await vault.pasteWorkspaceEntries({ ...input, sources });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const workspaceRenameEntrySchema = workspacePathSchema.extend({
  newName: z.string().trim().min(1).max(120),
  parentPath: z.string().max(500).optional(),
  kind: z.enum(["file", "folder"]),
  expectedUpdatedAt: z.string().datetime(),
});
const workspaceReadAssetSchema = z
  .object({
    desktopId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    path: z.string().min(1).max(500),
    scope: z.enum(["desktop", "vault"]),
  })
  .strict();
const httpsUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((value) => value.startsWith("https://"), { message: "Only HTTPS URLs are allowed." });
const canvasAssetImportItemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("path"), path: z.string().min(1).max(4_000) }).strict(),
  z
    .object({
      kind: z.literal("bytes"),
      name: z.string().max(200),
      mime: z.string().max(100),
      // 32 MB of bytes is ~43 MB of base64.
      base64: z.string().min(1).max(45_000_000),
    })
    .strict(),
  z.object({ kind: z.literal("url"), url: httpsUrlSchema }).strict(),
]);
const workspaceImportCanvasAssetsSchema = z
  .object({
    desktopId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    canvasPath: z.string().min(1).max(500),
    items: z.array(canvasAssetImportItemSchema).min(1).max(50),
  })
  .strict();
const workspacePickCanvasAssetsSchema = z
  .object({
    desktopId: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    canvasPath: z.string().min(1).max(500),
    accept: z.enum(["image", "pdf", "any"]).optional(),
  })
  .strict();
const workspaceSnapshotFileSchema = workspacePathSchema.extend({
  label: z.string().trim().min(1).max(80),
});

// Best effort: the OS clipboard describes copied files differently per platform, and some
// managers publish nothing readable. Dragging files in always carries a real path, so an empty
// result here is a normal outcome rather than a failure.
async function readClipboardFilePaths(): Promise<string[]> {
  const paths: string[] = [];
  try {
    for (const item of await clipboard.read()) {
      for (const type of item.types) {
        if (!/filename|uri-list|gnome-copied-files/i.test(type)) continue;
        const payload = await item.getType(type);
        if (!(payload instanceof Blob)) continue;
        const buffer = Buffer.from(await payload.arrayBuffer());
        const text = /filenamew/i.test(type) ? buffer.toString("ucs2") : buffer.toString("utf8");
        for (const line of text.split(/\r?\n/)) {
          const candidate = line.replace(/\0/g, "").trim();
          if (!candidate || candidate.startsWith("#")) continue;
          try {
            paths.push(candidate.startsWith("file:") ? fileURLToPath(candidate) : candidate);
          } catch {
            // Ignore malformed file URLs without discarding valid clipboard paths.
          }
        }
      }
    }
  } catch {
    return [];
  }
  return [...new Set(paths)].filter((value) => path.isAbsolute(value)).slice(0, 200);
}

function assertTrustedShell(event: IpcMainInvokeEvent, window: BrowserWindow): void {
  const frameUrl = event.senderFrame?.url ?? "";
  const trustedUrl = isTrustedShellUrl(
    frameUrl,
    app.isPackaged,
    app.isPackaged ? undefined : process.env.LATTICE_DEV_SERVER_URL,
  );

  if (
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame ||
    !trustedUrl
  ) {
    throw new Error("Rejected IPC from an untrusted renderer.");
  }
}

export interface TrustedShellActions {
  openExternal(uri: string): Promise<void>;
  showItemInFolder(absolutePath: string): void;
}

const defaultShellActions: TrustedShellActions = {
  openExternal: (uri) => shell.openExternal(uri),
  showItemInFolder: (absolutePath) => shell.showItemInFolder(absolutePath),
};

export interface BrowserController {
  setBounds(bounds: BrowserBounds): void;
  setLivePreviews(previews: LiveTabPreviewBounds[]): void;
  navigate(input: string): Promise<void>;
  back(): void;
  forward(): void;
  reload(): void;
  snapshot(): BrowserSnapshot;
  captureSelection(tabId: string): Promise<import("../shared/contracts").BrowserSourceCapture>;
  captureTabPreview(tabId: string): Promise<string | null>;
  captureUrlPreview(url: string): Promise<string | null>;
  searchTabContents(tabIds: string[], query: string): Promise<string[]>;
  loadSiteIcons(urls: string[]): Promise<Record<string, string>>;
  createTab(input?: string | BrowserCreateTabInput): Promise<BrowserSnapshot>;
  switchTab(tabId: string): BrowserSnapshot;
  closeTab(tabId: string): BrowserSnapshot;
  reorderTabs(tabIds: readonly string[]): BrowserSnapshot;
  setVisible(visible: boolean): void;
  privacySummary(): Promise<BrowserPrivacySummary>;
  clearWebsiteData(): Promise<BrowserPrivacySummary>;
}

export interface ProfileController {
  state(): ProfileState;
  createProfile(name: string): Promise<ProfileSwitchResult>;
  updateProfile(profileId: string, name: string): Promise<ProfileState>;
  chooseAvatar(profileId: string): Promise<ProfileState>;
  clearAvatar(profileId: string): Promise<ProfileState>;
  switchProfile(profileId: string): Promise<ProfileSwitchResult>;
  openProfileWindow(profileId: string): Promise<void>;
}

type WindowIpcHandler = (event: IpcMainInvokeEvent, payload: unknown) => unknown;

interface WindowIpcContext {
  window: BrowserWindow;
  handlers: Map<string, WindowIpcHandler>;
}

const windowIpcContexts = new Map<number, WindowIpcContext>();
const registeredIpcChannels = new Set<string>();

function registerWindowIpcChannel(channel: string): void {
  if (registeredIpcChannels.has(channel)) return;
  ipcMain.handle(channel, (event, payload: unknown) => {
    const context = windowIpcContexts.get(event.sender.id);
    if (!context) throw new Error("This Coach window is no longer available.");
    assertTrustedShell(event, context.window);
    const handler = context.handlers.get(channel);
    if (!handler) throw new Error(`Coach window handler unavailable: ${channel}`);
    return handler(event, payload);
  });
  registeredIpcChannels.add(channel);
}

export function registerIpc(
  window: BrowserWindow,
  browser: BrowserController,
  vault: VaultService,
  profiles: ProfileController,
  shellActions: TrustedShellActions = defaultShellActions,
  takeLaunchUrl: () => string | null = () => null,
  markdownFiles = new MarkdownFiles(),
  takeMarkdownLaunch: () => MarkdownLaunch = () => ({ requested: false, paths: [] }),
  takeLaunchToday: () => boolean = () => false,
  setPendingWrites: (pending: boolean) => void = () => undefined,
  roots?: RootController,
): () => void {
  const senderId = window.webContents.id;
  const handlers = new Map<string, WindowIpcHandler>();
  windowIpcContexts.set(senderId, { window, handlers });
  const handle = <T>(
    channel: string,
    handler: (event: IpcMainInvokeEvent, payload: T) => unknown,
  ) => {
    handlers.set(channel, handler as WindowIpcHandler);
    registerWindowIpcChannel(channel);
  };

  handle(IPC.shellTakeLaunchUrl, () => takeLaunchUrl());
  handle(IPC.shellTakeLaunchToday, () => takeLaunchToday());
  handle(IPC.shellSetPendingWrites, (_event, payload) => {
    setPendingWrites(z.boolean().parse(payload));
  });
  handle(IPC.markdownOpen, async () => {
    const selection = await dialog.showOpenDialog(window, {
      title: "Open Markdown",
      properties: ["openFile", "multiSelections"],
      filters: markdownFileFilters,
    });
    return markdownFiles.openGranted(selection.filePaths, !selection.canceled);
  });
  handle(IPC.markdownOpenFolder, async () => {
    const selection = await dialog.showOpenDialog(window, {
      title: "Open Markdown Folder",
      properties: ["openDirectory"],
    });
    const chosen = selection.filePaths[0];
    return chosen && !selection.canceled
      ? markdownFiles.openFolderGranted(chosen)
      : { requested: false, documents: [], errors: [] };
  });
  handle(IPC.markdownOpenRelative, (_event, payload) => {
    const { id, relativePath } = markdownImageSchema.parse(payload);
    return markdownFiles.openRelative(id, relativePath);
  });
  handle(IPC.markdownTakePending, () => {
    const { paths, requested } = takeMarkdownLaunch();
    return markdownFiles.openGranted(paths, requested);
  });
  handle(IPC.markdownRead, (_event, payload) =>
    markdownFiles.read(markdownIdSchema.parse(payload).id),
  );
  handle(IPC.markdownSave, (_event, payload) =>
    markdownFiles.save(markdownSaveSchema.parse(payload)),
  );
  handle(IPC.markdownSaveAs, async (_event, payload) => {
    const { id, content, suggestedName } = markdownSaveAsSchema.parse(payload);
    const openFile = id ? await markdownFiles.authorizedPath(id) : null;
    const defaultPath = openFile
      ? path.join(path.dirname(openFile), `${path.parse(openFile).name} copy.md`)
      : path.basename(suggestedName ?? "Untitled.md");
    const selection = await dialog.showSaveDialog(window, {
      title: "Save Markdown As",
      defaultPath,
      filters: markdownFileFilters,
      properties: ["showOverwriteConfirmation"],
    });
    return selection.filePath && !selection.canceled
      ? markdownFiles.saveAsGranted(selection.filePath, content, id)
      : null;
  });
  handle(IPC.markdownReadImage, (_event, payload) => {
    const { id, relativePath } = markdownImageSchema.parse(payload);
    return markdownFiles.readImage(id, relativePath);
  });
  handle(IPC.markdownSetEditorActive, (_event, payload) => {
    const active = z.boolean().parse(payload);
    window.setMinimumSize(active ? 360 : 900, active ? 420 : 620);
  });
  handle(IPC.shellSetAppearance, (_event, payload) => {
    const appearance = shellAppearanceSchema.parse(payload);
    window.setTitleBarOverlay({
      color: appearance.backgroundColor,
      symbolColor: appearance.symbolColor,
      height: 43,
    });
    window.setBackgroundColor(appearance.backgroundColor);
    return appearance;
  });
  handle(IPC.shellGetZoom, () =>
    clampZoomPercent(Math.round(window.webContents.getZoomFactor() * 100)),
  );
  handle(IPC.shellSetZoom, (_event, payload) => {
    const percent = z.number().int().min(50).max(200).parse(payload);
    window.webContents.setZoomFactor(percent / 100);
    return clampZoomPercent(Math.round(window.webContents.getZoomFactor() * 100));
  });
  handle(IPC.browserSetBounds, (_event, payload) => browser.setBounds(boundsSchema.parse(payload)));
  handle(IPC.browserSetLivePreviews, (_event, payload) => {
    const previews = z
      .array(z.object({ tabId: z.string().uuid(), bounds: boundsSchema }))
      .max(24)
      .parse(payload);
    browser.setLivePreviews(previews);
  });
  handle(IPC.browserNavigate, (_event, payload) => browser.navigate(z.string().parse(payload)));
  handle(IPC.browserBack, () => browser.back());
  handle(IPC.browserForward, () => browser.forward());
  handle(IPC.browserReload, () => browser.reload());
  handle(IPC.browserSnapshot, () => browser.snapshot());
  handle(IPC.browserCaptureSelection, (_event, payload) =>
    browser.captureSelection(tabIdSchema.parse(payload)),
  );
  handle(IPC.browserCaptureTabPreview, (_event, payload) =>
    browser.captureTabPreview(tabIdSchema.parse(payload)),
  );
  handle(IPC.browserCaptureUrlPreview, (_event, payload) =>
    browser.captureUrlPreview(httpsUrlSchema.parse(payload)),
  );
  handle(IPC.browserSearchTabContents, (_event, payload) => {
    const input = tabContentSearchSchema.parse(payload);
    return browser.searchTabContents(input.tabIds, input.query);
  });
  handle(IPC.browserLoadSiteIcons, (_event, payload) =>
    browser.loadSiteIcons(siteIconUrlsSchema.parse(payload)),
  );
  handle(IPC.browserCreateTab, (_event, payload) =>
    browser.createTab(browserCreateTabSchema.parse(payload)),
  );
  handle(IPC.browserSwitchTab, (_event, payload) => browser.switchTab(tabIdSchema.parse(payload)));
  handle(IPC.browserCloseTab, (_event, payload) => browser.closeTab(tabIdSchema.parse(payload)));
  handle(IPC.browserReorderTabs, (_event, payload) =>
    browser.reorderTabs(tabOrderSchema.parse(payload)),
  );
  handle(IPC.browserSetVisible, (_event, payload) =>
    browser.setVisible(z.boolean().parse(payload)),
  );
  handle(IPC.browserPrivacySummary, () => browser.privacySummary());
  handle(IPC.browserClearWebsiteData, () => browser.clearWebsiteData());
  handle(IPC.profilesState, () => profiles.state());
  handle(IPC.profilesCreate, (_event, payload) => {
    const input = createProfileSchema.parse(payload);
    return profiles.createProfile(input.name);
  });
  handle(IPC.profilesUpdate, (_event, payload) => {
    const input = updateProfileSchema.parse(payload);
    return profiles.updateProfile(input.id, input.name);
  });
  handle(IPC.profilesChooseAvatar, (_event, payload) =>
    profiles.chooseAvatar(profileIdSchema.parse(payload)),
  );
  handle(IPC.profilesClearAvatar, (_event, payload) =>
    profiles.clearAvatar(profileIdSchema.parse(payload)),
  );
  handle(IPC.profilesSwitch, (_event, payload) =>
    profiles.switchProfile(profileIdSchema.parse(payload)),
  );
  handle(IPC.profilesOpenWindow, (_event, payload) =>
    profiles.openProfileWindow(profileIdSchema.parse(payload)),
  );
  handle(IPC.rootsList, () => roots?.list() ?? null);
  handle(IPC.rootsPerform, (_event, payload) => {
    const { action, id } = z
      .object({
        action: z.enum(["choose", "open", "import", "export", "reveal"]),
        id: z.uuid().optional(),
      })
      .parse(payload);
    return roots?.perform(window, action, id) ?? false;
  });
  handle(IPC.vaultCreateDisposable, () => {
    if (roots) throw new Error("Open or create a root to store files and settings together.");
    return vault.createDisposable();
  });
  handle(IPC.vaultChoose, async () => {
    if (!roots) return vault.choose();
    await roots.perform(window, "choose");
    return null;
  });
  handle(IPC.vaultCurrent, () => vault.current());
  handle(IPC.vaultSaveProbeNote, (_event, payload) =>
    vault.saveProbeNote(noteSchema.parse(payload)),
  );
  handle(IPC.vaultListSavedLinks, () => vault.listSavedLinks());
  handle(IPC.vaultSetReadingStatus, (_event, payload) =>
    vault.setReadingStatus(readingStatusSchema.parse(payload)),
  );
  handle(IPC.vaultUpdateSavedLinkMetadata, (_event, payload) =>
    vault.updateSavedLinkMetadata(savedLinkMetadataSchema.parse(payload)),
  );
  handle(IPC.vaultOpenSavedLinkInObsidian, async (_event, payload) => {
    const handoff = await vault.resolveSavedLinkHandoff(z.string().uuid().parse(payload));
    await shellActions.openExternal(handoff.obsidianUri);
  });
  handle(IPC.vaultRevealSavedLink, async (_event, payload) => {
    const handoff = await vault.resolveSavedLinkHandoff(z.string().uuid().parse(payload));
    shellActions.showItemInFolder(handoff.absolutePath);
  });
  handle(IPC.vaultListCanvasPages, () => vault.listCanvasPages());
  handle(IPC.vaultCreateCanvasPage, (_event, payload) =>
    vault.createCanvasPage(parseCreateCanvasPageInput(payload)),
  );
  handle(IPC.vaultGetCanvasPage, (_event, payload) =>
    vault.getCanvasPage(z.string().uuid().parse(payload)),
  );
  handle(IPC.vaultSaveCanvasPage, (_event, payload) =>
    vault.saveCanvasPage(parseSaveCanvasPageInput(payload)),
  );
  handle(IPC.vaultTrashSavedLink, (_event, payload) =>
    vault.trashSavedLink(z.string().uuid().parse(payload)),
  );
  handle(IPC.vaultTrashCanvasPage, (_event, payload) =>
    vault.trashCanvasPage(z.string().uuid().parse(payload)),
  );
  handle(IPC.vaultRestoreTrash, (_event, payload) =>
    vault.restoreTrash(z.string().uuid().parse(payload)),
  );
  handle(IPC.vaultRevealCanvasReference, async (_event, payload) => {
    const absolutePath = await vault.resolveCanvasReference(
      parseRevealCanvasReferenceInput(payload),
    );
    shellActions.showItemInFolder(absolutePath);
  });
  handle(IPC.vaultReferenceIndex, () => vault.referenceIndex());
  handle(IPC.vaultDisconnect, () => {
    if (roots) throw new Error("Use Settings to switch to another root.");
    return vault.disconnect();
  });
  handle(IPC.workspaceSyncDesktops, (_event, payload) =>
    vault.syncDesktopFolders(desktopFoldersSchema.parse(payload)),
  );
  handle(IPC.workspaceCaptureInbox, (_event, payload) =>
    vault.captureDesktopInbox(desktopInboxSchema.parse(payload)),
  );
  handle(IPC.workspaceRevealDesktop, async (_event, payload) => {
    const absolutePath = await vault.resolveDesktopFolder(
      z
        .string()
        .regex(/^[a-zA-Z0-9_-]{1,80}$/)
        .parse(payload),
    );
    shellActions.showItemInFolder(absolutePath);
  });
  handle(IPC.workspaceListDirectory, (_event, payload) =>
    vault.listWorkspaceDirectory(workspacePathSchema.parse(payload)),
  );
  handle(IPC.workspaceReadFile, (_event, payload) =>
    vault.readWorkspaceFile(workspacePathSchema.parse(payload)),
  );
  handle(IPC.workspaceCreateEntry, (_event, payload) =>
    vault.createWorkspaceEntry(workspaceCreateEntrySchema.parse(payload)),
  );
  handle(IPC.workspaceSaveFile, (_event, payload) =>
    vault.saveWorkspaceFile(workspaceSaveFileSchema.parse(payload)),
  );
  handle(IPC.workspaceListFileRevisions, (_event, payload) =>
    vault.listWorkspaceFileRevisions(workspacePathSchema.parse(payload)),
  );
  handle(IPC.workspaceReadFileRevision, (_event, payload) =>
    vault.readWorkspaceFileRevision(workspaceReadFileRevisionSchema.parse(payload)),
  );
  handle(IPC.workspaceRenameEntry, (_event, payload) =>
    vault.renameWorkspaceEntry(workspaceRenameEntrySchema.parse(payload)),
  );
  handle(IPC.workspacePasteEntries, (_event, payload) => pasteFiles(vault, payload));
  handle(IPC.workspaceClipboardFiles, () => readClipboardFilePaths());
  handle(IPC.workspaceReadAsset, (_event, payload) =>
    vault.readWorkspaceAsset(workspaceReadAssetSchema.parse(payload)),
  );
  handle(IPC.workspaceImportCanvasAssets, (_event, payload) =>
    vault.importCanvasAssets(workspaceImportCanvasAssetsSchema.parse(payload)),
  );
  handle(IPC.workspacePickCanvasAssets, (_event, payload) =>
    vault.pickCanvasAssets(workspacePickCanvasAssetsSchema.parse(payload)),
  );
  handle(IPC.workspaceSnapshotFile, (_event, payload) =>
    vault.snapshotWorkspaceFile(workspaceSnapshotFileSchema.parse(payload)),
  );

  return () => {
    if (!windowIpcContexts.delete(senderId)) return;
    if (windowIpcContexts.size === 0) {
      for (const channel of registeredIpcChannels) ipcMain.removeHandler(channel);
      registeredIpcChannels.clear();
    }
  };
}
