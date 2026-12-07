import {
  DOWNLOAD_EVENT_NAME,
  IPC,
  IpcEvent,
  type BrowserStore,
  type BrowserTabSnapshot,
  type BrowserTabsSnapshot,
  type CLIInstallOptions,
  type ContextMenuItem,
  type CreateBrowserTabInput,
  type DialogOpenOptions,
  type DialogSaveOptions,
  type DownloadTask,
  type EnvPath,
  type PlatformApi,
} from "@mediago/common";
import { contextBridge, ipcRenderer, webUtils } from "electron";

const apiKey = "electron";

const ALLOWED_IPC_EVENTS = new Set<string>([
  DOWNLOAD_EVENT_NAME,
  ...Object.values(IpcEvent.app),
  ...Object.values(IpcEvent.browser),
  ...Object.values(IpcEvent.update),
  ...Object.values(IpcEvent.config),
]);

interface IpcEnvelope<T> {
  code: number;
  data: T;
  message?: string;
}

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, ...args)) as
    | IpcEnvelope<T>
    | T;
  if (result && typeof result === "object" && "code" in result) {
    const envelope = result as IpcEnvelope<T>;
    if (envelope.code !== 0) {
      throw new Error(envelope.message || `IPC call failed: ${channel}`);
    }
    return envelope.data;
  }
  return result as T;
}

const electronApi: PlatformApi = {
  analytics: {
    getConsent() {
      return invoke(IPC.analytics.getConsent);
    },
    setConsent(enabled: boolean) {
      return invoke(IPC.analytics.setConsent, enabled);
    },
  },
  browser: {
    createTab(options?: CreateBrowserTabInput): Promise<BrowserTabSnapshot> {
      return invoke(IPC.browser.createTab, options);
    },
    activateTab(tabId: string): Promise<BrowserTabsSnapshot> {
      return invoke(IPC.browser.activateTab, tabId);
    },
    closeTab(tabId: string): Promise<BrowserTabsSnapshot> {
      return invoke(IPC.browser.closeTab, tabId);
    },
    getTabs(): Promise<BrowserTabsSnapshot> {
      return invoke(IPC.browser.getTabs);
    },
    loadURL(tabIdOrUrl: string, url?: string): Promise<void> {
      return invoke(
        IPC.browser.loadURL,
        url === undefined
          ? { tabId: "", url: tabIdOrUrl }
          : { tabId: tabIdOrUrl, url },
      );
    },
    back(tabId?: string): Promise<boolean> {
      return invoke(IPC.browser.back, tabId);
    },
    reload(tabId?: string): Promise<void> {
      return invoke(IPC.browser.reload, tabId);
    },
    show(tabId?: string): Promise<void> {
      return invoke(IPC.browser.show, tabId);
    },
    hide(tabId?: string): Promise<void> {
      return invoke(IPC.browser.hide, tabId);
    },
    home(tabId?: string): Promise<void> {
      return invoke(IPC.browser.home, tabId);
    },
    setBounds(
      tabIdOrRect: string | Electron.Rectangle,
      rect?: Electron.Rectangle,
    ): Promise<void> {
      return invoke(
        IPC.browser.setBounds,
        typeof tabIdOrRect === "string"
          ? { tabId: tabIdOrRect, bounds: rect }
          : { tabId: "", bounds: tabIdOrRect },
      );
    },
    setDeviceMode(
      tabIdOrIsMobile: string | boolean,
      isMobile?: boolean,
    ): Promise<void> {
      return invoke(
        IPC.browser.setUserAgent,
        typeof tabIdOrIsMobile === "string"
          ? { tabId: tabIdOrIsMobile, isMobile: isMobile === true }
          : { tabId: "", isMobile: tabIdOrIsMobile },
      );
    },
    clearCache(): Promise<void> {
      return invoke(IPC.browser.clearCache);
    },
    pluginReady(tabId?: string): Promise<void> {
      return invoke(IPC.browser.pluginReady, tabId);
    },
    showDownloadDialog(
      tabIdOrData: string | Omit<DownloadTask, "id">[],
      data?: Omit<DownloadTask, "id">[],
    ): Promise<void> {
      return invoke(
        IPC.browser.showDownloadDialog,
        typeof tabIdOrData === "string"
          ? { tabId: tabIdOrData, data: data ?? [] }
          : { tabId: "", data: tabIdOrData },
      );
    },
    dismissOverlayDialog(): Promise<void> {
      return invoke(IPC.browser.dismissOverlayDialog);
    },
  },
  app: {
    getEnvPath(): Promise<EnvPath> {
      return invoke(IPC.app.getEnvPath);
    },
    async getPathForFile(file: File): Promise<string> {
      return webUtils.getPathForFile(file);
    },
    getExtensionDir(): Promise<string> {
      return invoke(IPC.app.getExtensionDir);
    },
    getPreferredSystemLanguage(): Promise<string> {
      return invoke(IPC.app.getPreferredSystemLanguage);
    },
    getSharedState(): Promise<BrowserTabsSnapshot> {
      return invoke(IPC.app.getSharedState);
    },
    setSharedState(state: unknown): Promise<void> {
      return invoke(IPC.app.setSharedState, state);
    },
    showBrowserWindow(): Promise<void> {
      return invoke(IPC.app.showBrowserWindow);
    },
    combineToHomePage(
      store?: BrowserTabsSnapshot | BrowserStore,
    ): Promise<void> {
      return invoke(IPC.app.combineToHomePage, store);
    },
    drainShareIntents() {
      return invoke(IPC.app.drainShareIntents);
    },
  },
  dialog: {
    open(options: DialogOpenOptions): Promise<string[]> {
      return invoke(IPC.dialog.open, options);
    },
    save(options: DialogSaveOptions): Promise<string> {
      return invoke(IPC.dialog.save, options);
    },
  },
  shell: {
    open(target: string): Promise<void> {
      return invoke(IPC.shell.open, target);
    },
  },
  contextMenu: {
    show(items: ContextMenuItem[]): Promise<string | null> {
      return invoke(IPC.contextMenu.show, items);
    },
  },
  cli: {
    getStatus() {
      return invoke(IPC.cli.getStatus);
    },
    install(options: CLIInstallOptions) {
      return invoke(IPC.cli.install, options);
    },
  },
  downloadModules: {
    request(request) {
      return invoke(IPC.downloadModules.request, request);
    },
  },
  update: {
    getState() {
      return invoke(IPC.update.getState);
    },
    check() {
      return invoke(IPC.update.check);
    },
    startDownload() {
      return invoke(IPC.update.startDownload);
    },
    install() {
      return invoke(IPC.update.install);
    },
    openLogDirectory() {
      return invoke(IPC.update.openLogDirectory);
    },
    getDiagnosticInfo() {
      return invoke(IPC.update.getDiagnosticInfo);
    },
  },
  on(channel: string, listener: (...args: unknown[]) => void): () => void {
    if (!ALLOWED_IPC_EVENTS.has(channel)) {
      throw new Error(`Disallowed IPC event channel: ${channel}`);
    }
    const wrapped = (_event: Electron.IpcRendererEvent, ...args: unknown[]) => {
      listener(...args);
    };
    ipcRenderer.on(channel, wrapped);
    return () => {
      ipcRenderer.removeListener(channel, wrapped);
    };
  },
};

contextBridge.exposeInMainWorld(apiKey, electronApi);

export { electronApi };
export type { PlatformApi };
