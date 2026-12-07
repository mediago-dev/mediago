import {
  type BrowserBoundsPayload,
  type BrowserDeviceModePayload,
  type BrowserLoadURLPayload,
  type CreateBrowserTabInput,
  type DownloadTask,
  DownloadType,
  IPC,
} from "@mediago/common";
import type { IpcMainInvokeEvent } from "electron";
import type { IpcRegistrar } from "../core/ipc";
import type BrowserTabManagerService from "../services/browser-tab-manager.service";
import type OverlayDialogService from "../services/overlay-dialog.service";
import type { SniffingHelper } from "../services/sniffing-helper.service";

const VALID_DOWNLOAD_TYPES = new Set<string>(Object.values(DownloadType));
const MAX_PAGE_BRIDGE_CANDIDATES = 50;
const MAX_CANDIDATE_NAME_LENGTH = 500;

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function sanitizePageBridgeCandidates(
  payload: unknown,
): Omit<DownloadTask, "id">[] {
  const rawItems = Array.isArray(payload)
    ? payload
    : payload &&
        typeof payload === "object" &&
        "data" in payload &&
        Array.isArray((payload as { data?: unknown }).data)
      ? (payload as { data: unknown[] }).data
      : [];

  const sanitized: Omit<DownloadTask, "id">[] = [];
  for (const item of rawItems.slice(0, MAX_PAGE_BRIDGE_CANDIDATES)) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Record<string, unknown>;
    if (!isHttpUrl(candidate.url)) continue;
    const type =
      typeof candidate.type === "string" &&
      VALID_DOWNLOAD_TYPES.has(candidate.type)
        ? (candidate.type as DownloadType)
        : DownloadType.m3u8;
    const rawName =
      typeof candidate.name === "string" ? candidate.name.trim() : "";
    const name = rawName.slice(0, MAX_CANDIDATE_NAME_LENGTH) || candidate.url;
    sanitized.push({
      url: candidate.url.trim(),
      name,
      type,
    });
  }
  return sanitized;
}

export default class WebviewController {
  constructor(
    private readonly tabs: BrowserTabManagerService,
    private readonly sniffingHelper: SniffingHelper,
    private readonly overlayDialog: OverlayDialogService,
  ) {}

  register(ipc: IpcRegistrar): void {
    ipc.handleTrusted(
      IPC.browser.createTab,
      (_event: IpcMainInvokeEvent, options?: CreateBrowserTabInput) =>
        this.createTab(options),
    );
    ipc.handleTrusted(
      IPC.browser.activateTab,
      (_event: IpcMainInvokeEvent, tabId: string) => this.activateTab(tabId),
    );
    ipc.handleTrusted(
      IPC.browser.closeTab,
      (_event: IpcMainInvokeEvent, tabId: string) => this.closeTab(tabId),
    );
    ipc.handleTrusted(IPC.browser.getTabs, () => this.getTabs());
    ipc.handleTrusted(
      IPC.browser.setBounds,
      (
        _event: IpcMainInvokeEvent,
        payload: BrowserBoundsPayload | Electron.Rectangle,
      ) => this.setWebviewBounds(payload),
    );
    ipc.handleTrusted(
      IPC.browser.loadURL,
      (_event: IpcMainInvokeEvent, payload: BrowserLoadURLPayload | string) =>
        this.browserViewLoadUrl(payload),
    );
    ipc.handleTrusted(
      IPC.browser.back,
      (_event: IpcMainInvokeEvent, tabId?: string) => this.webviewGoBack(tabId),
    );
    ipc.handleTrusted(
      IPC.browser.reload,
      (_event: IpcMainInvokeEvent, tabId?: string) => this.webviewReload(tabId),
    );
    ipc.handleTrusted(
      IPC.browser.show,
      (_event: IpcMainInvokeEvent, tabId?: string) => this.webviewShow(tabId),
    );
    ipc.handleTrusted(
      IPC.browser.hide,
      (_event: IpcMainInvokeEvent, tabId?: string) => this.webviewHide(tabId),
    );
    ipc.handleTrusted(
      IPC.browser.home,
      (_event: IpcMainInvokeEvent, tabId?: string) => this.webviewGoHome(tabId),
    );
    ipc.handleTrusted(
      IPC.browser.setUserAgent,
      (
        _event: IpcMainInvokeEvent,
        payload: BrowserDeviceModePayload | boolean,
      ) => this.webviewChangeDeviceMode(payload),
    );
    ipc.handleTrusted(
      IPC.browser.pluginReady,
      (_event: IpcMainInvokeEvent, tabId?: string) => this.pluginReady(tabId),
    );
    ipc.handleTrusted(IPC.browser.clearCache, () => this.clearWebviewCache());
    ipc.handleWithPageBridge(
      IPC.browser.showDownloadDialog,
      (
        event: IpcMainInvokeEvent,
        payload: { data: DownloadTask[]; tabId: string } | DownloadTask[],
      ) => this.showDownloadDialog(event, payload),
    );
    ipc.handleTrusted(IPC.browser.dismissOverlayDialog, () =>
      this.dismissOverlayDialog(),
    );
  }

  createTab(options?: CreateBrowserTabInput) {
    return this.tabs.createTab(options);
  }

  activateTab(tabId: string) {
    return this.tabs.activateTab(tabId);
  }

  closeTab(tabId: string) {
    return this.tabs.closeTab(tabId);
  }

  getTabs() {
    return this.tabs.getSnapshot();
  }

  setWebviewBounds(payload: BrowserBoundsPayload | Electron.Rectangle) {
    if ("bounds" in payload) {
      this.tabs.setBounds(this.tabId(payload.tabId), payload.bounds);
      return;
    }
    this.tabs.setBounds(this.tabId(), payload);
  }

  async browserViewLoadUrl(
    payload: BrowserLoadURLPayload | string,
  ): Promise<void> {
    const tabId =
      typeof payload === "string" ? this.tabId() : this.tabId(payload.tabId);
    const url = typeof payload === "string" ? payload : payload.url;
    await this.tabs.loadURL(tabId, url);
  }

  async webviewGoBack(tabId?: string): Promise<boolean> {
    return this.tabs.goBack(this.tabId(tabId));
  }

  async webviewReload(tabId?: string) {
    await this.tabs.reload(this.tabId(tabId));
  }

  webviewShow(tabId?: string) {
    this.tabs.show(this.tabId(tabId));
  }

  webviewHide(tabId?: string) {
    this.tabs.hide(this.tabId(tabId));
  }

  async webviewGoHome(tabId?: string) {
    await this.tabs.goHome(this.tabId(tabId));
  }

  webviewChangeDeviceMode(payload: BrowserDeviceModePayload | boolean) {
    const isMobile = typeof payload === "boolean" ? payload : payload.isMobile;
    const tabId =
      typeof payload === "boolean" ? this.tabId() : this.tabId(payload.tabId);
    this.tabs.setDeviceMode(tabId, isMobile);
  }

  pluginReady(tabId?: string) {
    this.sniffingHelper.pluginReady(this.tabId(tabId));
  }

  async clearWebviewCache() {
    return this.tabs.clearCache();
  }

  async showDownloadDialog(
    event: IpcMainInvokeEvent,
    payload: { data: DownloadTask[]; tabId: string } | DownloadTask[],
  ) {
    const pageBridgeTabId = this.tabs.getTabIdByWebContents(event.sender);
    if (pageBridgeTabId) {
      const candidates = sanitizePageBridgeCandidates(payload);
      if (candidates.length === 0) return;
      this.overlayDialog.show(
        await Promise.all(
          candidates.map(async (task) =>
            this.tabs.withSessionCookies(pageBridgeTabId, {
              ...task,
              headers: this.sniffingHelper.getPageHeaders(
                pageBridgeTabId,
                task.type,
              ),
            }),
          ),
        ),
      );
      return;
    }

    const tabId = this.tabId(
      Array.isArray(payload) ? undefined : payload.tabId,
    );
    const data = Array.isArray(payload) ? payload : payload.data;
    this.overlayDialog.show(
      await Promise.all(
        data.map(async (task) =>
          this.tabs.withSessionCookies(tabId, {
            ...task,
            headers:
              task.headers ||
              this.sniffingHelper.getPageHeaders(tabId, task.type),
          }),
        ),
      ),
    );
  }

  async dismissOverlayDialog() {
    this.overlayDialog.hide();
  }

  private tabId(tabId?: string): string {
    return tabId || this.tabs.getActiveTabId();
  }
}
