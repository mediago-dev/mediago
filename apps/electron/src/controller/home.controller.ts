import {
  type BrowserStore,
  type BrowserTabsSnapshot,
  type DownloadModuleRequest,
  type EnvPath,
  IPC,
} from "@mediago/common";
import type { IpcMainInvokeEvent } from "electron";
import type { IpcRegistrar } from "../core/ipc";
import { getPreferredSystemLanguage } from "../core/system-language";
import type BrowserTabManagerService from "../services/browser-tab-manager.service";
import type { DownloaderServer } from "../services/downloader.server";
import type ShareIntentService from "../services/share-intent.service";
import { exePath, workspace } from "../utils";
import { resolveExtensionDir } from "../utils/binaryResolver";
import type ElectronUpdater from "../vendor/ElectronUpdater";
import type BrowserWindow from "../windows/browser.window";
import type MainWindow from "../windows/main.window";

export default class HomeController {
  constructor(
    private readonly mainWindow: MainWindow,
    private readonly browserWindow: BrowserWindow,
    private readonly updater: ElectronUpdater,
    private readonly downloaderServer: DownloaderServer,
    private readonly shareIntentService: ShareIntentService,
    private readonly tabs: BrowserTabManagerService,
  ) {}

  register(ipc: IpcRegistrar): void {
    ipc.handleTrusted(IPC.app.getEnvPath, () => this.getEnvPath());
    ipc.handleTrusted(IPC.app.getExtensionDir, () => this.getExtensionDir());
    ipc.handleTrusted(IPC.app.getPreferredSystemLanguage, () =>
      this.getPreferredSystemLanguage(),
    );
    ipc.handleTrusted(IPC.app.showBrowserWindow, () =>
      this.showBrowserWindow(),
    );
    ipc.handleTrusted(
      IPC.app.combineToHomePage,
      (
        _event: IpcMainInvokeEvent,
        state?: BrowserTabsSnapshot | BrowserStore,
      ) => this.combineToHomePage(state),
    );
    ipc.handleTrusted(IPC.app.getSharedState, () => this.getSharedState());
    ipc.handleTrusted(
      IPC.app.setSharedState,
      (_event: IpcMainInvokeEvent, state: unknown) =>
        this.setSharedState(state),
    );
    ipc.handleTrusted(IPC.app.drainShareIntents, () =>
      this.drainShareIntents(),
    );
    ipc.handleTrusted(
      IPC.downloadModules.request,
      (event: IpcMainInvokeEvent, request: DownloadModuleRequest) =>
        this.requestDownloadModules(event, request),
    );
    ipc.handleTrusted(IPC.update.getState, () => this.getUpdateState());
    ipc.handleTrusted(IPC.update.check, () => this.checkUpdate());
    ipc.handleTrusted(IPC.update.startDownload, () => this.startUpdate());
    ipc.handleTrusted(IPC.update.install, () => this.installUpdate());
    ipc.handleTrusted(IPC.update.openLogDirectory, () =>
      this.openUpdateLogDirectory(),
    );
    ipc.handleTrusted(IPC.update.getDiagnosticInfo, () =>
      this.getUpdateDiagnosticInfo(),
    );
  }

  async getEnvPath(): Promise<EnvPath> {
    const client = this.downloaderServer.getClient();
    const { data: config } = await client.getConfig();
    const coreUrl = (await this.downloaderServer.getURL()) ?? "";
    return {
      binPath: exePath,
      dbPath: "",
      workspace,
      platform: process.platform,
      local: config.local,
      playerUrl: coreUrl ? `${coreUrl}/player/` : "",
      coreUrl,
    };
  }

  async getExtensionDir(): Promise<string> {
    return resolveExtensionDir().extensionDir;
  }

  getPreferredSystemLanguage(): string {
    return getPreferredSystemLanguage();
  }

  async showBrowserWindow(): Promise<void> {
    const client = this.downloaderServer.getClient();
    await client.setConfigKey("openInNewWindow", true);
    this.browserWindow.showWindow();
    this.tabs.reparentActiveView();
  }

  async combineToHomePage(
    state?: BrowserTabsSnapshot | BrowserStore,
  ): Promise<void> {
    if (isTabsSnapshot(state)) this.tabs.restoreSnapshot(state);
    this.browserWindow.hideWindow();
    const client = this.downloaderServer.getClient();
    await client.setConfigKey("openInNewWindow", false);
    this.tabs.reparentActiveView();
  }

  getSharedState(): BrowserTabsSnapshot {
    return this.tabs.getSnapshot();
  }

  setSharedState(state: unknown): BrowserTabsSnapshot {
    return isTabsSnapshot(state)
      ? this.tabs.restoreSnapshot(state)
      : this.tabs.getSnapshot();
  }

  drainShareIntents() {
    return this.shareIntentService.drain();
  }

  getUpdateState() {
    return this.updater.getState();
  }

  requestDownloadModules(
    event: IpcMainInvokeEvent,
    request: DownloadModuleRequest,
  ) {
    if (event.sender !== this.mainWindow.window?.webContents) {
      throw new Error(
        "Download modules can only be managed from MediaGo settings",
      );
    }
    return this.downloaderServer.requestDownloadModules(request);
  }

  checkUpdate() {
    return this.updater.manualUpdate();
  }

  startUpdate() {
    return this.updater.startDownload();
  }

  installUpdate() {
    return this.updater.install();
  }

  openUpdateLogDirectory() {
    return this.updater.openLogDirectory();
  }

  getUpdateDiagnosticInfo() {
    return this.updater.getDiagnosticInfo();
  }
}

function isTabsSnapshot(state: unknown): state is BrowserTabsSnapshot {
  return Boolean(
    state &&
    typeof state === "object" &&
    "tabs" in state &&
    Array.isArray(state.tabs),
  );
}
