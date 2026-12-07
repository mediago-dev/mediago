import { type DownloadTask, IpcEvent } from "@mediago/common";
import { shell, type WebContents, WebContentsView } from "electron";
import isDev from "electron-is-dev";
import { isTrustedAppUrl } from "../core/window";
import { defaultScheme, preloadUrl } from "../utils";
import type ElectronLogger from "../vendor/ElectronLogger";
import type BrowserWindow from "../windows/browser.window";
import type MainWindow from "../windows/main.window";

export default class OverlayDialogService {
  private view: WebContentsView | null = null;
  private attachedWindow: Electron.BrowserWindow | null = null;
  private visible = false;
  private ready = false;
  private pendingData: Omit<DownloadTask, "id">[] | null = null;

  private readonly url = isDev
    ? "http://localhost:8500/download-dialog"
    : `${defaultScheme}://index.html/download-dialog`;

  constructor(
    private readonly mainWindow: MainWindow,
    private readonly browserWindow: BrowserWindow,
    private readonly logger: ElectronLogger,
  ) {}

  getWebContents(): WebContents | null {
    if (!this.view || this.view.webContents.isDestroyed()) return null;
    return this.view.webContents;
  }

  async init(): Promise<void> {
    this.view = new WebContentsView({
      webPreferences: {
        preload: preloadUrl,
        transparent: true,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });

    this.view.setBackgroundColor("#00000000");

    this.view.webContents.on("will-navigate", (event, targetUrl) => {
      if (!isTrustedAppUrl(targetUrl)) {
        event.preventDefault();
      }
    });
    this.view.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        void shell.openExternal(url);
      }
      return { action: "deny" };
    });

    this.view.webContents.on("dom-ready", () => {
      this.ready = true;
      if (this.pendingData) {
        this.view?.webContents.send(
          IpcEvent.browser.showOverlayDialog,
          this.pendingData,
        );
        this.pendingData = null;
      }
    });

    if (isDev && process.env.OPEN_DEVTOOLS === "true") {
      this.view.webContents.openDevTools({ mode: "detach" });
    }

    await this.view.webContents.loadURL(this.url);
  }

  private get targetWindow(): Electron.BrowserWindow | null {
    if (this.browserWindow.window && !this.browserWindow.window.isDestroyed()) {
      return this.browserWindow.window;
    }
    if (this.mainWindow.window && !this.mainWindow.window.isDestroyed()) {
      return this.mainWindow.window;
    }
    return null;
  }

  show(data: Omit<DownloadTask, "id">[]): void {
    const hostWindow = this.targetWindow;
    if (!this.view || !hostWindow) {
      this.logger.error("[OverlayDialog] view or window not available");
      return;
    }

    if (this.visible) {
      if (this.attachedWindow && this.attachedWindow !== hostWindow) {
        this.hide();
      } else {
        if (this.ready) {
          this.view.webContents.send(IpcEvent.browser.showOverlayDialog, data);
        } else {
          this.pendingData = data;
        }
        return;
      }
    }

    const { width, height } = hostWindow.getContentBounds();
    this.view.setBounds({ x: 0, y: 0, width, height });

    hostWindow.contentView.addChildView(this.view);
    this.attachedWindow = hostWindow;
    this.visible = true;

    hostWindow.on("resize", this.onResize);
    hostWindow.once("closed", this.onAttachedWindowClosed);

    if (this.ready) {
      this.view.webContents.send(IpcEvent.browser.showOverlayDialog, data);
    } else {
      this.pendingData = data;
    }
  }

  hide(): void {
    if (!this.view || !this.visible) return;

    const hostWindow = this.attachedWindow;
    this.attachedWindow = null;
    this.visible = false;

    if (hostWindow && !hostWindow.isDestroyed()) {
      hostWindow.removeListener("resize", this.onResize);
      hostWindow.removeListener("closed", this.onAttachedWindowClosed);
      hostWindow.contentView.removeChildView(this.view);
    }
  }

  destroy(): void {
    this.hide();
    if (this.view && !this.view.webContents.isDestroyed()) {
      this.view.webContents.close();
    }
    this.view = null;
    this.ready = false;
    this.pendingData = null;
  }

  private readonly onResize = () => {
    if (
      !this.view ||
      !this.attachedWindow ||
      this.attachedWindow.isDestroyed() ||
      !this.visible
    ) {
      return;
    }
    const { width, height } = this.attachedWindow.getContentBounds();
    this.view.setBounds({ x: 0, y: 0, width, height });
  };

  private readonly onAttachedWindowClosed = () => {
    this.attachedWindow = null;
    this.visible = false;
  };
}
