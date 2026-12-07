import { resolve } from "node:path";
import { AppTheme, IpcEvent, resolveAppLanguage } from "@mediago/common";
import {
  app,
  type Input,
  Menu,
  nativeImage,
  nativeTheme,
  Tray,
  type WebContents,
} from "electron";
import TrayIcon from "../assets/tray.ico";
import TrayIconPng from "../assets/tray.png";
import TrayIconPng2x from "../assets/tray@2x.png";
import TrayTemplate from "../assets/trayTemplate.png";
import TrayTemplate2x from "../assets/trayTemplate@2x.png";
import { db, isMac, logDir } from "./constants";
import AnalyticsController from "./controller/analytics.controller";
import CLIController from "./controller/cli.controller";
import ContextMenuController from "./controller/context-menu.controller";
import DialogController from "./controller/dialog.controller";
import HomeController from "./controller/home.controller";
import ShellController from "./controller/shell.controller";
import WebviewController from "./controller/webview.controller";
import { installApplicationMenu as installNativeApplicationMenu } from "./core/application-menu";
import { i18n } from "./core/i18n";
import { createIpcRegistrar } from "./core/ipc";
import ProtocolService from "./core/protocol";
import { getPreferredSystemLanguage } from "./core/system-language";
import { getBrowserRefreshShortcut } from "./services/browser-refresh-shortcut";
import BrowserTabManagerService from "./services/browser-tab-manager.service";
import { CLIInstaller } from "./services/cli-installer";
import { DiscoveryExecutorService } from "./services/discovery-executor.service";
import { DownloaderServer } from "./services/downloader.server";
import GoConfigCache from "./services/go-config-cache";
import OverlayDialogService from "./services/overlay-dialog.service";
import ShareIntentService from "./services/share-intent.service";
import { SniffingHelper } from "./services/sniffing-helper.service";
import ElectronDevtools from "./vendor/ElectronDevtools";
import ElectronLogger from "./vendor/ElectronLogger";
import ElectronStore from "./vendor/ElectronStore";
import ElectronUpdater from "./vendor/ElectronUpdater";
import BrowserWindowService from "./windows/browser.window";
import MainWindow from "./windows/main.window";

export interface ElectronAppDeps {
  mainWindow: MainWindow;
  browserWindow: BrowserWindowService;
  protocol: ProtocolService;
  updater: ElectronUpdater;
  devTools: ElectronDevtools;
  downloaderServer: DownloaderServer;
  browserTabs: BrowserTabManagerService;
  overlayDialogService: OverlayDialogService;
  configCache: GoConfigCache;
  logger: ElectronLogger;
  shareIntentService: ShareIntentService;
  controllers: Array<{
    register(ipc: ReturnType<typeof createIpcRegistrar>): void;
  }>;
}

export function createElectronApp(): ElectronApp {
  const logger = new ElectronLogger();
  const store = new ElectronStore();
  const configCache = new GoConfigCache();
  const protocol = new ProtocolService();
  const devTools = new ElectronDevtools(logger);
  const shareIntentService = new ShareIntentService();
  const discoveryExecutor = new DiscoveryExecutorService();
  const downloaderServer = new DownloaderServer(logger, discoveryExecutor);
  const mainWindow = new MainWindow(
    logger,
    store,
    configCache,
    downloaderServer,
  );
  const browserWindow = new BrowserWindowService(store, configCache);
  const updater = new ElectronUpdater(logger, mainWindow);
  const overlayDialogService = new OverlayDialogService(
    mainWindow,
    browserWindow,
    logger,
  );
  const sniffingHelper = new SniffingHelper(logger, downloaderServer);
  const browserTabs = new BrowserTabManagerService(
    mainWindow,
    logger,
    browserWindow,
    configCache,
    sniffingHelper,
    discoveryExecutor,
  );
  const cliInstaller = new CLIInstaller();

  const controllers = [
    new AnalyticsController(),
    new CLIController(cliInstaller),
    new ContextMenuController(),
    new DialogController(mainWindow),
    new HomeController(
      mainWindow,
      browserWindow,
      updater,
      downloaderServer,
      shareIntentService,
      browserTabs,
    ),
    new ShellController(),
    new WebviewController(browserTabs, sniffingHelper, overlayDialogService),
  ];

  return new ElectronApp({
    mainWindow,
    browserWindow,
    protocol,
    updater,
    devTools,
    downloaderServer,
    browserTabs,
    overlayDialogService,
    configCache,
    logger,
    shareIntentService,
    controllers,
  });
}

export default class ElectronApp {
  private tray?: Tray;
  private externalPresentationPending = false;
  private readonly shortcutBoundContents = new WeakSet<WebContents>();

  private readonly mainWindow: MainWindow;
  private readonly browserWindow: BrowserWindowService;
  private readonly protocol: ProtocolService;
  private readonly updater: ElectronUpdater;
  private readonly devTools: ElectronDevtools;
  private readonly downloaderServer: DownloaderServer;
  private readonly browserTabs: BrowserTabManagerService;
  private readonly overlayDialogService: OverlayDialogService;
  private readonly configCache: GoConfigCache;
  private readonly logger: ElectronLogger;
  private readonly shareIntentService: ShareIntentService;
  private readonly controllers: ElectronAppDeps["controllers"];

  constructor(deps: ElectronAppDeps) {
    this.mainWindow = deps.mainWindow;
    this.browserWindow = deps.browserWindow;
    this.protocol = deps.protocol;
    this.updater = deps.updater;
    this.devTools = deps.devTools;
    this.downloaderServer = deps.downloaderServer;
    this.browserTabs = deps.browserTabs;
    this.overlayDialogService = deps.overlayDialogService;
    this.configCache = deps.configCache;
    this.logger = deps.logger;
    this.shareIntentService = deps.shareIntentService;
    this.controllers = deps.controllers;
  }

  private registerIpcHandlers(): void {
    const ipc = createIpcRegistrar({
      logger: this.logger,
      getTrustedWebContents: () => [
        this.mainWindow.window?.webContents,
        this.browserWindow.window?.webContents,
        this.overlayDialogService.getWebContents(),
      ],
      isUserBrowserWebContents: (sender) =>
        this.browserTabs.isUserWebContents(sender),
    });

    for (const controller of this.controllers) {
      controller.register(ipc);
    }
  }

  private async serviceInit(): Promise<void> {
    this.mainWindow.init();
    this.bindMainWindowBrowserShortcuts();
    void this.overlayDialogService.init().catch((err) => {
      this.logger.error("[OverlayDialog] Failed to initialize:", err);
    });
    this.browserTabs.reparentActiveView();
  }

  private readonly installApplicationMenu = () => {
    installNativeApplicationMenu({
      reloadVisibleBrowser: (ignoreCache) =>
        this.browserTabs.reloadActiveVisibleTab(ignoreCache),
    });
  };

  private bindMainWindowBrowserShortcuts(): void {
    const webContents = this.mainWindow.window?.webContents;
    if (!webContents || this.shortcutBoundContents.has(webContents)) return;
    this.shortcutBoundContents.add(webContents);
    webContents.on("before-input-event", (event, input: Input) => {
      const shortcut = getBrowserRefreshShortcut(input);
      if (
        !shortcut ||
        !this.browserTabs.reloadActiveVisibleTab(shortcut === "force-reload")
      ) {
        return;
      }
      event.preventDefault();
    });
  }

  handleExternalCommandLine(
    commandLine: readonly string[],
    present = true,
  ): boolean {
    const result = this.shareIntentService.handleCommandLine(commandLine);
    return this.acceptExternalInvocation(result.handled, present);
  }

  handleSecondInstance(
    commandLine: readonly string[],
    present = true,
  ): boolean {
    const handled = this.handleExternalCommandLine(commandLine, present);
    if (!handled && present) this.mainWindow.showWindow();
    return handled;
  }

  handleExternalUrl(url: string, present = true): boolean {
    const result = this.shareIntentService.handleProtocolUrl(url);
    return this.acceptExternalInvocation(result.handled, present);
  }

  presentPendingExternalInvocations() {
    if (!this.externalPresentationPending) return;
    this.externalPresentationPending = false;
    this.mainWindow.showWindow();
    if (this.shareIntentService.hasPending()) {
      this.mainWindow.send(IpcEvent.app.shareIntentAvailable);
    }
  }

  private acceptExternalInvocation(handled: boolean, present: boolean) {
    if (!handled) return false;
    this.externalPresentationPending = true;
    if (present) this.presentPendingExternalInvocations();
    return true;
  }

  private async vendorInit() {
    await this.devTools.init();
  }

  async init(): Promise<void> {
    this.protocol.create();
    this.registerIpcHandlers();
    this.installApplicationMenu();

    await this.vendorInit();

    app.on("activate", (_event, hasVisibleWindows) => {
      if (hasVisibleWindows) return;
      if (this.mainWindow.window) {
        this.mainWindow.showWindow();
        return;
      }
      this.mainWindow.init();
      this.bindMainWindowBrowserShortcuts();
      this.browserTabs.reparentActiveView();
    });

    try {
      this.initTray();
    } catch (err) {
      this.logger.error("[ElectronApp] Failed to initialize system tray:", err);
    }
    i18n.on("languageChanged", () => {
      this.installApplicationMenu();
      this.refreshTrayMenu();
    });

    // Start Go download service; errors are non-fatal so UI can still surface them.
    let updaterConfig = { allowBeta: false, autoUpgrade: true };
    try {
      await this.downloaderServer.start({
        logDir,
        dbPath: db,
      });

      const client = this.downloaderServer.getClient();
      const { data: config } = await client.getConfig();
      this.configCache.seed(config);
      updaterConfig = {
        allowBeta: Boolean(config.allowBeta),
        autoUpgrade: config.autoUpgrade !== false,
      };

      nativeTheme.themeSource = (config.theme || "system") as AppTheme;
      void i18n.changeLanguage(
        resolveAppLanguage(config.language, getPreferredSystemLanguage()),
      );
    } catch (err) {
      this.logger.error("[ElectronApp] Failed to start Go core service:", err);
    }

    // Initialize browser tabs AFTER configCache is seeded so privacy/proxy/blockAds apply immediately.
    this.browserTabs.init();
    this.updater.init(updaterConfig);

    // Forward Go config changes → cache + platform side effects + UI windows.
    this.downloaderServer.on(
      "config-changed",
      (key: string, value: unknown) => {
        this.configCache.update(key, value);

        this.mainWindow.send("config:changed", { key, value });
        this.browserWindow.send("config:changed", { key, value });

        const handlers: Record<string, (v: unknown) => void> = {
          theme: (v) => {
            nativeTheme.themeSource = v as AppTheme;
          },
          useProxy: (v) => {
            this.browserTabs.setProxy(
              Boolean(v),
              this.configCache.get("proxy"),
            );
          },
          proxy: (v) => {
            this.browserTabs.setProxy(
              Boolean(this.configCache.get("useProxy")),
              String(v ?? ""),
            );
          },
          blockAds: (v) => {
            this.browserTabs.setBlocking(Boolean(v));
          },
          privacy: (v) => {
            this.browserTabs.setDefaultSession(Boolean(v));
          },
          language: (v) => {
            void i18n.changeLanguage(
              resolveAppLanguage(v as string, getPreferredSystemLanguage()),
            );
          },
          allowBeta: (v) => {
            this.updater.changeAllowBeta(Boolean(v));
          },
          autoUpgrade: (v) => {
            this.updater.changeAutoUpgrade(Boolean(v));
          },
          audioMuted: (v) => {
            this.browserTabs.setAudioMuted(Boolean(v));
          },
        };
        handlers[key]?.(value);
      },
    );

    await this.serviceInit();
    this.presentPendingExternalInvocations();
  }

  async shutdown(): Promise<void> {
    this.updater.destroy();
    this.overlayDialogService.destroy();
    this.browserTabs.destroy();
    await this.downloaderServer.stop();
  }

  initTray() {
    let trayIcon;
    if (process.platform === "win32") {
      trayIcon = nativeImage.createFromPath(resolve(__dirname, TrayIcon));
    } else {
      const oneX = isMac ? TrayTemplate : TrayIconPng;
      const twoX = isMac ? TrayTemplate2x : TrayIconPng2x;
      trayIcon = nativeImage.createEmpty();
      trayIcon.addRepresentation({
        scaleFactor: 1,
        dataURL: nativeImage
          .createFromPath(resolve(__dirname, oneX))
          .toDataURL(),
      });
      trayIcon.addRepresentation({
        scaleFactor: 2,
        dataURL: nativeImage
          .createFromPath(resolve(__dirname, twoX))
          .toDataURL(),
      });
    }
    if (isMac) {
      trayIcon.setTemplateImage(true);
    }

    const tray = new Tray(trayIcon);
    tray.setToolTip("Media Go");
    tray.addListener("click", () => {
      this.mainWindow.showWindow();
    });
    this.tray = tray;
    this.refreshTrayMenu();
  }

  private refreshTrayMenu() {
    if (!this.tray) return;
    const contextMenu = Menu.buildFromTemplate([
      {
        label: i18n.t("showMainWindow"),
        click: () => this.mainWindow.showWindow(),
      },
      {
        label: i18n.t("exitApp", { applicationName: app.name }),
        role: "quit",
      },
    ]);
    this.tray.setContextMenu(contextMenu);
  }
}
