import { randomUUID } from "node:crypto";
import { unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  BrowserWindow,
  Certificate,
  DownloadItem,
  Event,
  Session,
  WebContents,
  WebPreferences,
} from "electron";
import { app, clipboard, Menu, nativeImage, WebContentsView } from "electron";
import type {
  BrowserBounds,
  BrowserCreateTabInput,
  BrowserLinkAction,
  BrowserPrivacySummary,
  BrowserSnapshot,
  BrowserState,
  LiveTabPreviewBounds,
  ShellCommand,
} from "../../shared/contracts";
import { IPC } from "../../shared/contracts";
import { sourceCapture } from "../../shared/source-capture";
import { applyRequestedTabOrder } from "../../shared/tab-order";
import { zoomCommandForShortcut } from "../../shared/zoom";
import { constrainBrowserBounds, scaleBrowserBounds } from "../policies/bounds";
import { isAllowedRemoteNavigation, normalizeHttpUrl } from "../policies/navigation";
import { discoverFaviconCandidates, mergeFaviconUrls } from "./favicon-discovery";
import { previewInteractionScript, shouldShowTabView } from "./preview-interaction";

const REMOTE_SECURITY_PREFERENCES = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  experimentalFeatures: false,
  webviewTag: false,
} satisfies WebPreferences;

const PREVIEW_CAPTURE_BOUNDS = { x: -10_000, y: -10_000, width: 1920, height: 1080 };
const PREVIEW_THUMBNAIL_SIZE = { width: 640, height: 360 };
const SNAPSHOT_CAPTURE_BOUNDS = { x: -20_000, y: -20_000, width: 1280, height: 800 };
const SNAPSHOT_LOAD_TIMEOUT_MS = 15_000;
const MAX_FAVICON_BYTES = 512_000;
const MAX_FAVICON_DOCUMENT_BYTES = 2_000_000;

export interface BrowserRuntimeOptions {
  partition?: string;
  emitState?: (state: BrowserState) => void;
}

interface TabRecord {
  id: string;
  view: WebContentsView;
  contents: WebContents;
  state: BrowserState;
  previewDataUrl: string | null;
  previewCapture: Promise<string | null> | null;
  pendingNavigation: { url: string; promise: Promise<void> } | null;
  deferredUrl: string | null;
  faviconPageUrl: string | null;
  faviconCandidates: string[];
  faviconCaptureVersion: number;
}

export class BrowserRuntime {
  private readonly tabs = new Map<string, TabRecord>();
  private readonly allContents: WebContents[] = [];
  private readonly remoteSession: Session;
  private readonly partition: string;
  private readonly stateEmitter: (state: BrowserState) => void;
  private activeTabId: string;
  private closed = false;
  private visible = false;
  private lastBounds: BrowserBounds | null = null;
  private readonly livePreviewIds = new Set<string>();
  private readonly livePreviewLayouts = new Map<
    string,
    { bounds: BrowserBounds; zoomFactor: number }
  >();
  private popupHandlerTriggered = false;
  private permissionCheckHandlerTriggered = false;
  private htmlFullscreenTabId: string | null = null;
  private htmlFullscreenOwnsWindow = false;

  constructor(
    private readonly window: BrowserWindow,
    options: BrowserRuntimeOptions = {},
  ) {
    this.partition = options.partition ?? "persist:lattice-remote";
    this.stateEmitter =
      options.emitState ??
      ((state) => {
        if (!this.window.isDestroyed()) this.window.webContents.send(IPC.browserState, state);
      });
    const initialTab = this.createTabRecord();
    this.tabs.set(initialTab.id, initialTab);
    this.activeTabId = initialTab.id;
    this.remoteSession = initialTab.contents.session;
    this.configureSessionPolicy();
    this.configureTab(initialTab);
    this.window.on("resize", this.onWindowResize);
  }

  async navigate(input: string): Promise<void> {
    await this.navigateTab(this.activeTab(), input);
  }

  async captureSelection(tabId: string) {
    const tab = this.activeTab();
    if (tab.id !== tabId || tab.contents.isDestroyed()) throw new Error("Source tab changed.");
    const url = tab.contents.getURL();
    sourceCapture(url, "", "");
    const selection: unknown = await tab.contents.executeJavaScript(
      "String(window.getSelection()?.toString() ?? '').slice(0, 20000)",
    );
    if (
      this.closed ||
      tab.contents.isDestroyed() ||
      this.activeTabId !== tabId ||
      tab.contents.getURL() !== url
    )
      throw new Error("Source tab changed. Capture again.");
    return sourceCapture(url, tab.contents.getTitle(), selection);
  }

  async createTab(input?: string | BrowserCreateTabInput): Promise<BrowserSnapshot> {
    const url = typeof input === "string" ? input : input?.url;
    const activate = typeof input === "string" ? true : (input?.activate ?? true);
    const deferredUrl = url && url !== "about:blank" ? normalizeHttpUrl(url) : null;
    const tab = this.createTabRecord();
    this.tabs.set(tab.id, tab);
    this.configureTab(tab);
    if (deferredUrl) this.deferNavigation(tab, deferredUrl);
    if (activate) this.activate(tab.id);
    return this.snapshot();
  }

  switchTab(tabId: string): BrowserSnapshot {
    this.requireTab(tabId);
    this.activate(tabId);
    return this.snapshot();
  }

  closeTab(tabId: string): BrowserSnapshot {
    const tab = this.tabs.get(tabId);
    if (!tab) return this.snapshot();
    const tabIds = [...this.tabs.keys()];
    const closedIndex = tabIds.indexOf(tabId);
    const wasActive = tabId === this.activeTabId;
    this.tabs.delete(tabId);
    this.disposeTab(tab);

    if (this.tabs.size === 0) {
      this.activeTabId = "";
      return this.snapshot();
    } else if (wasActive) {
      const nextId = tabIds[closedIndex + 1] ?? tabIds[closedIndex - 1];
      if (nextId) this.activeTabId = nextId;
    }
    this.activate(this.activeTabId);
    return this.snapshot();
  }

  reorderTabs(requestedOrder: readonly string[]): BrowserSnapshot {
    const nextOrder = applyRequestedTabOrder([...this.tabs.keys()], requestedOrder);
    const records = nextOrder.map((id) => [id, this.requireTab(id)] as const);
    this.tabs.clear();
    for (const [id, record] of records) this.tabs.set(id, record);
    return this.snapshot();
  }

  snapshot(): BrowserSnapshot {
    return {
      activeTabId: this.activeTabId,
      tabs: [...this.tabs.values()].map((tab) => ({ ...tab.state })),
    };
  }

  async captureTabPreview(tabId: string): Promise<string | null> {
    const tab = this.tabs.get(tabId);
    if (!tab || tab.contents.isDestroyed() || tab.state.url === "about:blank" || tab.deferredUrl)
      return null;
    if (tab.previewDataUrl) return tab.previewDataUrl;
    if (tab.previewCapture) return tab.previewCapture;
    // An inactive WebContentsView can finish navigation a little after the
    // dashboard opens. Capture only its first rendered frame and cache it;
    // subsequent dashboard visits reuse that preview without refreshing it.
    tab.previewCapture = (async () => {
      const originalBounds = tab.view.getBounds();
      const originallyVisible = tab.view.getVisible();
      if (!originallyVisible) {
        // Hidden WebContentsViews are not guaranteed to paint until they have
        // been presented once. Render the uncached tab outside the window,
        // then restore it without disturbing the dashboard.
        tab.view.setBounds(PREVIEW_CAPTURE_BOUNDS);
        tab.view.setVisible(true);
      }
      try {
        for (const delay of [160, 320, 900, 1_800]) {
          await new Promise<void>((resolve) => setTimeout(resolve, delay));
          if (tab.contents.isDestroyed()) return null;
          try {
            const image = await tab.contents.capturePage();
            if (image.isEmpty()) continue;
            tab.previewDataUrl = image
              .resize({ ...PREVIEW_THUMBNAIL_SIZE, quality: "best" })
              .toDataURL();
            return tab.previewDataUrl;
          } catch {
            // A frame may not exist yet; try again while the page completes its first load.
          }
        }
        return null;
      } finally {
        if (!tab.contents.isDestroyed() && !originallyVisible) {
          tab.view.setVisible(false);
          tab.view.setBounds(originalBounds);
        }
      }
    })();
    try {
      return await tab.previewCapture;
    } finally {
      tab.previewCapture = null;
    }
  }

  /**
   * Renders one HTTPS page in a throwaway isolated view parked off-screen and returns a PNG data
   * URL of it. The view shares the profile's partition and session policies (no downloads, no
   * popups, no device permissions) but never joins the tab list or steals focus.
   */
  async captureUrlPreview(input: string): Promise<string | null> {
    const url = normalizeHttpUrl(input);
    if (this.closed || !isAllowedRemoteNavigation(url) || url === "about:blank")
      throw new Error("Only HTTPS pages can be captured for a board.");
    const view = new WebContentsView({
      webPreferences: { partition: this.partition, ...REMOTE_SECURITY_PREFERENCES },
    });
    const contents = view.webContents;
    contents.setBackgroundThrottling(false);
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event, target) => {
      if (!isAllowedRemoteNavigation(target)) event.preventDefault();
    });
    this.window.contentView.addChildView(view);
    view.setBounds(SNAPSHOT_CAPTURE_BOUNDS);
    view.setVisible(true);
    try {
      await Promise.race([
        contents.loadURL(url),
        new Promise<never>((_resolve, reject) =>
          setTimeout(
            () => reject(new Error("The page took too long to load.")),
            SNAPSHOT_LOAD_TIMEOUT_MS,
          ),
        ),
      ]);
      for (const delay of [600, 900, 1_500]) {
        await new Promise<void>((resolve) => setTimeout(resolve, delay));
        if (contents.isDestroyed()) return null;
        try {
          const image = await contents.capturePage();
          if (image.isEmpty()) continue;
          return `data:image/png;base64,${image.toPNG().toString("base64")}`;
        } catch {
          // The first frame may not be ready yet; try again while the page settles.
        }
      }
      return null;
    } finally {
      if (!this.window.isDestroyed()) this.window.contentView.removeChildView(view);
      if (!contents.isDestroyed()) contents.close();
    }
  }

  async searchTabContents(tabIds: string[], query: string): Promise<string[]> {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return [];
    const matches = await Promise.all(
      tabIds.map(async (tabId) => {
        const tab = this.tabs.get(tabId);
        if (!tab || tab.contents.isDestroyed() || tab.state.url === "about:blank") return null;
        try {
          const found = (await tab.contents.executeJavaScript(
            `Boolean(document.body?.innerText?.toLocaleLowerCase().includes(${JSON.stringify(needle)}))`,
            true,
          )) as boolean;
          return found ? tabId : null;
        } catch {
          return null;
        }
      }),
    );
    return matches.filter((tabId): tabId is string => tabId !== null);
  }

  async loadSiteIcons(urls: string[]): Promise<Record<string, string>> {
    const uniqueSites = new Map<string, string>();
    for (const value of urls) {
      try {
        const url = new URL(value);
        if (!/^https?:$/.test(url.protocol)) continue;
        uniqueSites.set(url.hostname.toLowerCase(), url.toString());
      } catch {
        // Invalid URLs are rejected at IPC; keep this method safe for direct callers too.
      }
    }

    const entries = [...uniqueSites];
    const resolved: Array<readonly [string, string] | null> = [];
    for (let offset = 0; offset < entries.length; offset += 6) {
      resolved.push(
        ...(await Promise.all(
          entries
            .slice(offset, offset + 6)
            .map(([hostname, pageUrl]) => this.resolveSiteIcon(hostname, pageUrl)),
        )),
      );
    }

    return Object.fromEntries(
      resolved.filter((entry): entry is readonly [string, string] => entry !== null),
    );
  }

  private async readResponseBytes(response: Response, maximumBytes: number) {
    const declaredLength = Number(response.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) return null;
    if (!response.body) {
      const bytes = Buffer.from(await response.arrayBuffer());
      return bytes.length > 0 && bytes.length <= maximumBytes ? bytes : null;
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maximumBytes) {
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return total > 0
      ? Buffer.concat(
          chunks.map((chunk) => Buffer.from(chunk)),
          total,
        )
      : null;
  }

  private async decodeFavicon(bytes: Buffer, faviconUrl: string, mimeType: string) {
    let image = nativeImage.createFromBuffer(bytes);
    const icoResponse =
      /(?:image\/(?:x-icon|vnd\.microsoft\.icon))/i.test(mimeType) ||
      (() => {
        try {
          return new URL(faviconUrl).pathname.toLowerCase().endsWith(".ico");
        } catch {
          return false;
        }
      })();
    if (!image.isEmpty() || !icoResponse || process.platform !== "win32") return image;

    const temporaryPath = join(tmpdir(), `lattice-favicon-${randomUUID()}.ico`);
    try {
      await writeFile(temporaryPath, bytes);
      image = nativeImage.createFromPath(temporaryPath);
    } finally {
      await unlink(temporaryPath).catch(() => undefined);
    }
    return image;
  }

  private async fetchFaviconImage(faviconUrl: string) {
    if (faviconUrl.startsWith("data:image/")) {
      if (faviconUrl.length > 700_000) return nativeImage.createEmpty();
      return nativeImage.createFromDataURL(faviconUrl);
    }
    const response = await this.remoteSession.fetch(faviconUrl);
    if (!response.ok) return nativeImage.createEmpty();
    const mimeType = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
    if (mimeType && !mimeType.startsWith("image/")) return nativeImage.createEmpty();
    const bytes = await this.readResponseBytes(response, MAX_FAVICON_BYTES);
    return bytes
      ? this.decodeFavicon(bytes, response.url || faviconUrl, mimeType)
      : nativeImage.createEmpty();
  }

  private async resolveSiteIcon(
    hostname: string,
    pageUrl: string,
  ): Promise<readonly [string, string] | null> {
    let candidates = discoverFaviconCandidates("", pageUrl);
    try {
      const response = await this.remoteSession.fetch(pageUrl, {
        headers: { accept: "text/html,application/xhtml+xml" },
      });
      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
      if (
        response.ok &&
        (!contentType || /(?:text\/html|application\/xhtml\+xml)/.test(contentType))
      ) {
        const bytes = await this.readResponseBytes(response, MAX_FAVICON_DOCUMENT_BYTES);
        if (bytes) {
          candidates = discoverFaviconCandidates(bytes.toString("utf8"), response.url || pageUrl);
        }
      }
    } catch {
      // Direct favicon fallback below still gives offline-tolerant callers a chance to recover.
    }

    for (const candidate of candidates) {
      try {
        const image = await this.fetchFaviconImage(candidate.url);
        if (image.isEmpty()) continue;
        return [
          hostname,
          image.resize({ width: 32, height: 32, quality: "good" }).toDataURL(),
        ] as const;
      } catch {
        // Try the next declared size or format before falling back to a letter icon.
      }
    }
    return null;
  }

  /** The shell's own zoom: its CSS pixels are this many window pixels. */
  private shellZoomFactor(): number {
    try {
      return this.window.webContents.getZoomFactor();
    } catch {
      return 1;
    }
  }

  setBounds(requested: BrowserBounds): void {
    const [width, height] = this.window.getContentSize();
    this.lastBounds = constrainBrowserBounds(
      scaleBrowserBounds(requested, this.shellZoomFactor()),
      {
        width: width ?? 1,
        height: height ?? 1,
      },
    );
    const tab = this.tabs.get(this.activeTabId);
    if (!tab) return;
    if (this.htmlFullscreenTabId === tab.id) {
      tab.view.setBounds(this.fullscreenBounds());
      tab.view.setVisible(true);
      return;
    }
    // Dashboard owns the bounds of every live preview. The browser viewport
    // continues observing layout while hidden, so it must not move or hide the
    // active preview with its full-page bounds.
    if (this.livePreviewIds.has(tab.id)) return;
    tab.view.setBounds(this.lastBounds);
    tab.view.setVisible(this.visible);
  }

  setLivePreviews(previews: LiveTabPreviewBounds[]): void {
    const zoom = this.shellZoomFactor();
    const requested = new Map(
      previews
        .filter((preview) => !this.tabs.get(preview.tabId)?.deferredUrl)
        .map((preview) => [preview.tabId, scaleBrowserBounds(preview.bounds, zoom)]),
    );
    for (const [id, tab] of this.tabs) {
      const bounds = requested.get(id);
      if (!bounds) {
        if (this.livePreviewIds.has(id)) {
          this.setPreviewInteraction(tab, false);
          tab.view.setBorderRadius(0);
          tab.view.setVisible(false);
          this.livePreviewLayouts.delete(id);
        }
        continue;
      }
      const width = Math.max(1, Math.round(bounds.width));
      const height = Math.max(1, Math.round(bounds.height));
      const nextBounds = {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width,
        height,
      };
      // Keep the page's CSS viewport equivalent to a 1920px desktop while
      // scaling the live view down to the dashboard card.
      const zoomFactor = Math.max(0.1, Math.min(1, width / 1920));
      const previous = this.livePreviewLayouts.get(id);
      if (!previous || Math.abs(previous.zoomFactor - zoomFactor) > 0.001) {
        tab.contents.setZoomFactor(zoomFactor);
      }
      if (
        !previous ||
        previous.bounds.x !== nextBounds.x ||
        previous.bounds.y !== nextBounds.y ||
        previous.bounds.width !== nextBounds.width ||
        previous.bounds.height !== nextBounds.height
      ) {
        tab.view.setBounds(nextBounds);
      }
      if (!this.livePreviewIds.has(id)) {
        this.setPreviewInteraction(tab, true);
      }
      tab.view.setBorderRadius(14);
      // Reassert visibility even when another surface effect touched the view
      // after it first entered the live-preview set.
      tab.view.setVisible(true);
      this.livePreviewLayouts.set(id, { bounds: nextBounds, zoomFactor });
    }
    this.livePreviewIds.clear();
    for (const id of requested.keys()) this.livePreviewIds.add(id);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible && this.livePreviewIds.size > 0) this.setLivePreviews([]);
    if (!this.closed) {
      const tab = this.tabs.get(this.activeTabId);
      if (!tab) return;
      if (visible) {
        tab.contents.setZoomFactor(1);
        tab.view.setBorderRadius(0);
        if (this.htmlFullscreenTabId === tab.id) {
          tab.view.setBounds(this.fullscreenBounds());
        } else if (this.lastBounds) {
          tab.view.setBounds(this.lastBounds);
        }
      }
      tab.view.setVisible(
        shouldShowTabView({
          browserVisible: visible,
          isActive: true,
          isLivePreview: this.livePreviewIds.has(tab.id),
        }),
      );
    }
  }

  back(): void {
    const contents = this.tabs.get(this.activeTabId)?.contents;
    if (!contents) return;
    if (contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
  }

  forward(): void {
    const contents = this.tabs.get(this.activeTabId)?.contents;
    if (!contents) return;
    if (contents.navigationHistory.canGoForward()) contents.navigationHistory.goForward();
  }

  reload(): void {
    this.tabs.get(this.activeTabId)?.contents.reload();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (!this.window.isDestroyed()) this.window.removeListener("resize", this.onWindowResize);
    this.leaveHtmlFullscreen();
    this.remoteSession.removeListener("will-download", this.onWillDownload);
    app.removeListener("select-client-certificate", this.onSelectClientCertificate);
    for (const tab of this.tabs.values()) this.disposeTab(tab);
    this.tabs.clear();
  }

  getBounds(): BrowserBounds {
    return (
      this.tabs.get(this.activeTabId)?.view.getBounds() ??
      this.lastBounds ?? { x: 0, y: 0, width: 1, height: 1 }
    );
  }

  isVisible(): boolean {
    return !this.closed && Boolean(this.tabs.get(this.activeTabId)?.view.getVisible());
  }

  async privacySummary(): Promise<BrowserPrivacySummary> {
    const [cookies, cacheBytes] = await Promise.all([
      this.remoteSession.cookies.get({}),
      this.remoteSession.getCacheSize(),
    ]);
    return { cookieCount: cookies.length, cacheBytes };
  }

  async clearWebsiteData(): Promise<BrowserPrivacySummary> {
    await Promise.all([
      this.remoteSession.clearData({
        dataTypes: [
          "backgroundFetch",
          "cache",
          "cookies",
          "fileSystems",
          "indexedDB",
          "localStorage",
          "serviceWorkers",
          "webSQL",
        ],
      }),
      this.remoteSession.clearAuthCache(),
    ]);
    return this.privacySummary();
  }

  async setCookieProbe(name: string, value: string): Promise<void> {
    await this.remoteSession.cookies.set({
      url: "https://example.com",
      name,
      value,
      secure: true,
      sameSite: "lax",
    });
  }

  async readCookieProbe(name: string): Promise<string | null> {
    const cookies = await this.remoteSession.cookies.get({
      url: "https://example.com",
      name,
    });
    return cookies[0]?.value ?? null;
  }

  async collectPrivacyClearProbe(): Promise<{
    before: BrowserPrivacySummary;
    after: BrowserPrivacySummary;
    cookieSeeded: boolean;
    localStorageSeeded: boolean;
    cacheStorageSeeded: boolean;
    cookieCleared: boolean;
    localStorageCleared: boolean;
    cacheStorageCleared: boolean;
  }> {
    const tab = this.activeTab();
    const seeded = (await tab.contents.executeJavaScript(`(async () => {
      document.cookie = "lattice_privacy_probe=present; SameSite=Lax";
      localStorage.setItem("lattice_privacy_probe", "present");
      const cache = await caches.open("lattice-privacy-probe");
      await cache.put("/lattice-privacy-probe", new Response("present"));
      return {
        cookieSeeded: document.cookie.includes("lattice_privacy_probe=present"),
        localStorageSeeded: localStorage.getItem("lattice_privacy_probe") === "present",
        cacheStorageSeeded: (await caches.keys()).includes("lattice-privacy-probe")
      };
    })()`)) as {
      cookieSeeded: boolean;
      localStorageSeeded: boolean;
      cacheStorageSeeded: boolean;
    };
    const before = await this.privacySummary();
    const after = await this.clearWebsiteData();
    const cleared = (await tab.contents.executeJavaScript(`(async () => ({
      cookieCleared: !document.cookie.includes("lattice_privacy_probe=present"),
      localStorageCleared: localStorage.getItem("lattice_privacy_probe") === null,
      cacheStorageCleared: !(await caches.keys()).includes("lattice-privacy-probe")
    }))()`)) as {
      cookieCleared: boolean;
      localStorageCleared: boolean;
      cacheStorageCleared: boolean;
    };
    return { before, after, ...seeded, ...cleared };
  }

  async collectSecurityProbe(): Promise<{
    isolation: {
      nodeProcessVisible: boolean;
      requireVisible: boolean;
      latticeBridgeVisible: boolean;
      webviewTagApiVisible: boolean;
      popupReturnedNull: boolean;
      popupHandlerTriggered: boolean;
      permissionCheckHandlerTriggered: boolean;
      geolocationPermissionState: string;
    };
    url: string;
    title: string;
    configuredPreferences: Record<string, boolean>;
    webContentsType: string;
    nativeViewConstructor: string;
    sessionSeparatedFromShell: boolean;
    screenshot: Buffer;
    screenshotMethod: "capture-page" | "devtools-protocol";
  }> {
    const tab = this.activeTab();
    this.popupHandlerTriggered = false;
    this.permissionCheckHandlerTriggered = false;
    const isolation = (await tab.contents.executeJavaScript(
      `(async () => {
        const permission = await navigator.permissions.query({ name: "geolocation" });
        return {
          nodeProcessVisible: typeof process !== "undefined" && Boolean(process?.versions?.node),
          requireVisible: typeof require !== "undefined",
          latticeBridgeVisible: typeof window.lattice !== "undefined",
          webviewTagApiVisible: typeof document.createElement("webview").loadURL === "function",
          popupReturnedNull: window.open("https://example.com/popup") === null,
          geolocationPermissionState: permission.state
        };
      })()`,
      true,
    )) as {
      nodeProcessVisible: boolean;
      requireVisible: boolean;
      latticeBridgeVisible: boolean;
      webviewTagApiVisible: boolean;
      popupReturnedNull: boolean;
      geolocationPermissionState: string;
    };
    let screenshot: Buffer;
    let screenshotMethod: "capture-page" | "devtools-protocol" = "capture-page";
    try {
      const image = await tab.contents.capturePage();
      if (image.isEmpty()) throw new Error("Electron returned an empty native-view capture.");
      screenshot = image.toPNG();
    } catch {
      screenshotMethod = "devtools-protocol";
      screenshot = await this.captureWithDevToolsProtocol(tab.contents);
    }

    return {
      isolation: {
        ...isolation,
        popupHandlerTriggered: this.popupHandlerTriggered,
        permissionCheckHandlerTriggered: this.permissionCheckHandlerTriggered,
      },
      url: tab.contents.getURL(),
      title: tab.contents.getTitle(),
      configuredPreferences: {
        nodeIntegration: REMOTE_SECURITY_PREFERENCES.nodeIntegration,
        nodeIntegrationInWorker: REMOTE_SECURITY_PREFERENCES.nodeIntegrationInWorker,
        nodeIntegrationInSubFrames: REMOTE_SECURITY_PREFERENCES.nodeIntegrationInSubFrames,
        contextIsolation: REMOTE_SECURITY_PREFERENCES.contextIsolation,
        sandbox: REMOTE_SECURITY_PREFERENCES.sandbox,
        webSecurity: REMOTE_SECURITY_PREFERENCES.webSecurity,
        allowRunningInsecureContent: REMOTE_SECURITY_PREFERENCES.allowRunningInsecureContent,
        experimentalFeatures: REMOTE_SECURITY_PREFERENCES.experimentalFeatures,
        webviewTag: REMOTE_SECURITY_PREFERENCES.webviewTag,
        preloadConfigured: false,
      },
      webContentsType: tab.contents.getType(),
      nativeViewConstructor: tab.view.constructor.name,
      sessionSeparatedFromShell: tab.contents.session !== this.window.webContents.session,
      screenshot,
      screenshotMethod,
    };
  }

  isDestroyed(): boolean {
    return (
      this.allContents.length > 0 && this.allContents.every((contents) => contents.isDestroyed())
    );
  }

  private createTabRecord(): TabRecord {
    const id = randomUUID();
    const view = new WebContentsView({
      webPreferences: {
        partition: this.partition,
        ...REMOTE_SECURITY_PREFERENCES,
        spellcheck: true,
      },
    });
    const contents = view.webContents;
    // Dashboard previews are captured while their tab views are hidden. Keep
    // hidden pages painting so capturePage has an actual rendered frame.
    contents.setBackgroundThrottling(false);
    const tab: TabRecord = {
      id,
      view,
      contents,
      state: {
        id,
        url: "about:blank",
        title: "New tab",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        error: null,
        siteIconDataUrl: null,
      },
      previewDataUrl: null,
      previewCapture: null,
      pendingNavigation: null,
      deferredUrl: null,
      faviconPageUrl: null,
      faviconCandidates: [],
      faviconCaptureVersion: 0,
    };
    this.allContents.push(contents);
    this.window.contentView.addChildView(view);
    view.setVisible(false);
    return tab;
  }

  private configureSessionPolicy(): void {
    this.remoteSession.setPermissionCheckHandler(() => {
      this.permissionCheckHandlerTriggered = true;
      return false;
    });
    this.remoteSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
      callback(false);
    });
    this.remoteSession.setDevicePermissionHandler(() => false);
    this.remoteSession.on("will-download", this.onWillDownload);
    app.on("select-client-certificate", this.onSelectClientCertificate);
  }

  private configureTab(tab: TabRecord): void {
    tab.contents.on("enter-html-full-screen", () => {
      if (tab.id !== this.activeTabId || tab.contents.isDestroyed()) return;
      this.htmlFullscreenTabId = tab.id;
      this.htmlFullscreenOwnsWindow = !this.window.isFullScreen();
      if (this.htmlFullscreenOwnsWindow) this.window.setFullScreen(true);
      tab.contents.setZoomFactor(1);
      tab.view.setBorderRadius(0);
      tab.view.setBounds(this.fullscreenBounds());
      tab.view.setVisible(true);
    });
    tab.contents.on("leave-html-full-screen", () => {
      if (this.htmlFullscreenTabId !== tab.id) return;
      this.leaveHtmlFullscreen();
      if (tab.id !== this.activeTabId || tab.contents.isDestroyed()) return;
      if (this.lastBounds) tab.view.setBounds(this.lastBounds);
      tab.view.setVisible(this.visible);
    });
    tab.contents.on("context-menu", (_event, params) => {
      const url = params.linkURL;
      if (!url || !isAllowedRemoteNavigation(url) || url === "about:blank") return;
      const title = this.linkTitle(params.linkText, url);
      const send = (action: BrowserLinkAction["action"]) =>
        this.emitLinkAction({
          action,
          url,
          title,
          sourceUrl: params.pageURL || tab.state.url,
        });
      Menu.buildFromTemplate([
        { label: "Open link", click: () => send("open") },
        {
          label: "Open link in new tab",
          accelerator: "CmdOrCtrl+Enter",
          click: () => send("open-background"),
        },
        {
          label: "Open and switch to new tab",
          accelerator: "CmdOrCtrl+Shift+Enter",
          click: () => send("open-foreground"),
        },
        { type: "separator" },
        { label: "Add to Favorites", click: () => send("favorite") },
        { label: "Add to Reading queue", click: () => send("queue") },
        { label: "Save to Saved links", click: () => send("save") },
        { type: "separator" },
        {
          label: "Copy link address",
          click: () => clipboard.writeText(url),
        },
      ]).popup({ window: this.window });
    });
    tab.contents.on("before-input-event", (event, input) => {
      // Holding Ctrl/Cmd+T must not create a tab for every auto-repeated
      // keydown generated by Chromium while the key is held.
      if (input.type !== "keyDown" || input.isAutoRepeat) return;
      const key = input.key.toLowerCase();
      const zoomCommand = zoomCommandForShortcut({
        key: input.key,
        code: input.code,
        control: input.control,
        meta: input.meta,
        alt: input.alt,
      });
      const navigationCommand: ShellCommand | null =
        input.alt && !input.control && !input.meta && !input.shift
          ? key === "1"
            ? "show-focus"
            : key === "2"
              ? "show-browser"
              : key === "3"
                ? "show-pages"
                : key === "4"
                  ? "show-library"
                  : key === "5"
                    ? "show-queue"
                    : key === "6"
                      ? "show-settings"
                      : key === "7"
                        ? "show-apps"
                        : key === "8"
                          ? "show-files"
                          : key === "9"
                            ? "show-today"
                            : null
          : (input.control || input.meta) && !input.alt
            ? key === "f" && input.shift
              ? "toggle-focus"
              : !input.shift && key === "l"
                ? "focus-location"
                : !input.shift && key === "t"
                  ? "new-tab"
                  : !input.shift && key === "w"
                    ? "close-tab"
                    : !input.shift && key === "k"
                      ? "search"
                      : null
            : null;
      const command = zoomCommand ?? navigationCommand;
      if (!command) return;
      event.preventDefault();
      if (!this.window.isDestroyed()) this.window.webContents.send(IPC.shellCommand, command);
    });
    tab.contents.setWindowOpenHandler(({ url, disposition }) => {
      this.popupHandlerTriggered = true;
      if (
        isAllowedRemoteNavigation(url) &&
        (disposition === "background-tab" || disposition === "foreground-tab")
      ) {
        this.emitLinkAction({
          action: disposition === "background-tab" ? "open-background" : "open-foreground",
          url,
          title: this.linkTitle("", url),
          sourceUrl: tab.state.url,
        });
        return { action: "deny" };
      }
      tab.state.error = isAllowedRemoteNavigation(url)
        ? "Popups are blocked in this phase; OAuth handling remains a gated capability."
        : "A website attempted to open a blocked protocol.";
      this.emitState(tab);
      return { action: "deny" };
    });
    tab.contents.on("will-navigate", (details) => {
      if (!isAllowedRemoteNavigation(details.url)) {
        details.preventDefault();
        tab.state.error = "Navigation to a non-HTTPS protocol was blocked.";
        this.emitState(tab);
      }
    });
    tab.contents.on("will-redirect", (details) => {
      if (!isAllowedRemoteNavigation(details.url)) {
        details.preventDefault();
        tab.state.error = "A redirect to a non-HTTPS protocol was blocked.";
        this.emitState(tab);
      }
    });
    this.bindEvents(tab);
  }

  private linkTitle(linkText: string, url: string): string {
    const text = linkText.replace(/\s+/g, " ").trim();
    if (text) return text.slice(0, 200);
    try {
      return new URL(url).hostname.replace(/^www\./, "").slice(0, 200);
    } catch {
      return "Saved link";
    }
  }

  private emitLinkAction(action: BrowserLinkAction): void {
    if (!this.window.isDestroyed()) {
      this.window.webContents.send(IPC.browserLinkAction, action);
    }
  }

  private bindEvents(tab: TabRecord): void {
    const syncNavigationState = () => {
      tab.state.url = tab.contents.getURL();
      tab.state.canGoBack = tab.contents.navigationHistory.canGoBack();
      tab.state.canGoForward = tab.contents.navigationHistory.canGoForward();
      if (!tab.state.title && tab.state.url !== "about:blank") tab.state.title = tab.state.url;
      this.emitState(tab);
    };
    tab.contents.on("did-start-loading", () => {
      tab.state.loading = true;
      this.emitState(tab);
    });
    tab.contents.on("did-start-navigation", (_event, url, isInPlace, isMainFrame) => {
      if (!isMainFrame || isInPlace) return;
      tab.faviconCaptureVersion += 1;
      tab.faviconPageUrl = url;
      tab.faviconCandidates = [];
      tab.state.siteIconDataUrl = null;
    });
    tab.contents.on("did-stop-loading", () => {
      tab.state.loading = false;
      syncNavigationState();
      if (this.livePreviewIds.has(tab.id)) this.setPreviewInteraction(tab, true);
    });
    tab.contents.on("did-navigate", syncNavigationState);
    tab.contents.on("did-navigate-in-page", syncNavigationState);
    tab.contents.on("page-title-updated", (_event, title) => {
      tab.state.title = title;
      this.emitState(tab);
    });
    tab.contents.on("page-favicon-updated", (_event, favicons) => {
      const pageUrl = tab.contents.getURL();
      if (tab.faviconPageUrl !== pageUrl) {
        tab.faviconCaptureVersion += 1;
        tab.faviconPageUrl = pageUrl;
        tab.faviconCandidates = [];
      }
      const candidates = mergeFaviconUrls(tab.faviconCandidates, favicons);
      if (candidates.length === 0) return;
      const unchanged = candidates.every(
        (candidate, index) => candidate === tab.faviconCandidates[index],
      );
      if (unchanged && candidates.length === tab.faviconCandidates.length) return;
      tab.faviconCandidates = candidates;
      const captureVersion = ++tab.faviconCaptureVersion;
      void this.captureSiteIcon(tab, candidates, pageUrl, captureVersion);
    });
    tab.contents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
      if (isMainFrame && code !== -3) {
        tab.state.error = `${description} (${code}) while loading ${url}`;
        tab.state.loading = false;
        this.emitState(tab);
      }
    });
    tab.contents.on("render-process-gone", (_event, details) => {
      tab.state.error = `The website renderer exited: ${details.reason}.`;
      tab.state.loading = false;
      this.emitState(tab);
    });
  }

  private navigateTab(tab: TabRecord, input: string): Promise<void> {
    const url = normalizeHttpUrl(input);
    if (tab.pendingNavigation?.url === url) return tab.pendingNavigation.promise;
    if (tab.pendingNavigation) tab.contents.stop();
    tab.deferredUrl = null;
    tab.state.url = url;
    tab.state.title = url;
    tab.state.loading = true;
    tab.state.error = null;
    tab.state.siteIconDataUrl = null;
    tab.faviconCaptureVersion += 1;
    tab.faviconPageUrl = url;
    tab.faviconCandidates = [];
    tab.previewDataUrl = null;
    tab.previewCapture = null;
    this.emitState(tab);
    const request = { url, promise: Promise.resolve() };
    request.promise = tab.contents.loadURL(url).finally(() => {
      if (tab.pendingNavigation === request) tab.pendingNavigation = null;
    });
    tab.pendingNavigation = request;
    return request.promise;
  }

  private async captureSiteIcon(
    tab: TabRecord,
    faviconUrls: string[],
    pageUrl: string,
    captureVersion: number,
  ): Promise<void> {
    for (const faviconUrl of faviconUrls) {
      try {
        const image = await this.fetchFaviconImage(faviconUrl);
        if (
          tab.contents.isDestroyed() ||
          tab.contents.getURL() !== pageUrl ||
          tab.faviconCaptureVersion !== captureVersion
        ) {
          return;
        }
        if (image.isEmpty()) continue;
        tab.state.siteIconDataUrl = image
          .resize({ width: 32, height: 32, quality: "good" })
          .toDataURL();
        this.emitState(tab);
        return;
      } catch {
        // Try the next page-declared icon candidate.
      }
    }
  }

  private activate(tabId: string): void {
    for (const [id, tab] of this.tabs) {
      tab.view.setVisible(
        shouldShowTabView({
          browserVisible: this.visible,
          isActive: id === tabId,
          isLivePreview: this.livePreviewIds.has(id),
        }),
      );
    }
    this.activeTabId = tabId;
    const tab = this.activeTab();
    if (this.htmlFullscreenTabId === tab.id) {
      tab.view.setBounds(this.fullscreenBounds());
    } else if (this.lastBounds && !this.livePreviewIds.has(tab.id)) {
      tab.view.setBounds(this.lastBounds);
    }
    tab.view.setVisible(
      shouldShowTabView({
        browserVisible: this.visible,
        isActive: true,
        isLivePreview: this.livePreviewIds.has(tab.id),
      }),
    );
    if (tab.deferredUrl) {
      const deferredUrl = tab.deferredUrl;
      void this.navigateTab(tab, deferredUrl).catch((error) => {
        if (tab.contents.isDestroyed()) return;
        tab.state.loading = false;
        tab.state.error = error instanceof Error ? error.message : String(error);
        this.emitState(tab);
      });
    }
    this.emitState(tab);
  }

  private deferNavigation(tab: TabRecord, input: string): void {
    tab.deferredUrl = input;
    tab.state.url = input;
    tab.state.title = input;
    tab.state.loading = false;
    tab.state.error = null;
    tab.state.siteIconDataUrl = null;
  }

  private fullscreenBounds(): BrowserBounds {
    const [width, height] = this.window.getContentSize();
    return {
      x: 0,
      y: 0,
      width: Math.max(1, width ?? 1),
      height: Math.max(1, height ?? 1),
    };
  }

  private leaveHtmlFullscreen(): void {
    this.htmlFullscreenTabId = null;
    if (this.htmlFullscreenOwnsWindow && !this.window.isDestroyed() && this.window.isFullScreen()) {
      this.window.setFullScreen(false);
    }
    this.htmlFullscreenOwnsWindow = false;
  }

  private activeTab(): TabRecord {
    return this.requireTab(this.activeTabId);
  }

  private requireTab(tabId: string): TabRecord {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error("Unknown browser tab.");
    return tab;
  }

  private disposeTab(tab: TabRecord): void {
    this.livePreviewIds.delete(tab.id);
    this.livePreviewLayouts.delete(tab.id);
    tab.pendingNavigation = null;
    tab.deferredUrl = null;
    if (this.htmlFullscreenTabId === tab.id) this.leaveHtmlFullscreen();
    if (!this.window.isDestroyed()) this.window.contentView.removeChildView(tab.view);
    if (!tab.contents.isDestroyed()) tab.contents.close();
  }

  private setPreviewInteraction(tab: TabRecord, enabled: boolean): void {
    if (tab.contents.isDestroyed() || tab.state.url === "about:blank") return;
    const script = previewInteractionScript(enabled);
    void tab.contents.executeJavaScript(script, true).catch(() => undefined);
  }

  private emitState(tab: TabRecord): void {
    this.stateEmitter({ ...tab.state });
  }

  private readonly onWillDownload = (event: Event, item: DownloadItem): void => {
    event.preventDefault();
    item.cancel();
    const tab = this.tabs.get(this.activeTabId);
    if (tab) {
      tab.state.error = "Downloads are intentionally blocked in this phase.";
      this.emitState(tab);
    }
  };

  private readonly onWindowResize = (): void => {
    if (!this.htmlFullscreenTabId || this.closed) return;
    const tab = this.tabs.get(this.htmlFullscreenTabId);
    if (!tab || tab.contents.isDestroyed()) return;
    tab.view.setBounds(this.fullscreenBounds());
  };

  private readonly onSelectClientCertificate = (
    event: Event,
    webContents: WebContents,
    _url: string,
    _certificateList: Certificate[],
    callback: (certificate?: Certificate) => void,
  ): void => {
    if (![...this.tabs.values()].some((tab) => tab.contents === webContents)) return;
    event.preventDefault();
    callback();
  };

  private async captureWithDevToolsProtocol(contents: WebContents): Promise<Buffer> {
    const client = contents.debugger;
    const attachedHere = !client.isAttached();
    if (attachedHere) client.attach("1.3");
    try {
      await client.sendCommand("Page.enable");
      const result = (await client.sendCommand("Page.captureScreenshot", {
        format: "png",
        fromSurface: false,
      })) as { data?: string };
      if (!result.data) throw new Error("DevTools screenshot did not return image data.");
      return Buffer.from(result.data, "base64");
    } finally {
      if (attachedHere && client.isAttached()) client.detach();
    }
  }
}
