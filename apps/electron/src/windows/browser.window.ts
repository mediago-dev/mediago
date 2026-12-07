import isDev from "electron-is-dev";
import Window from "../core/window";
import type GoConfigCache from "../services/go-config-cache";
import { defaultScheme, preloadUrl } from "../utils";
import type ElectronStore from "../vendor/ElectronStore";

export default class BrowserWindow extends Window {
  url = isDev
    ? "http://localhost:8500/browser"
    : `${defaultScheme}://index.html/browser`;

  constructor(
    private readonly store: ElectronStore,
    private readonly configCache: GoConfigCache,
  ) {
    super({
      width: 1100,
      minWidth: 600,
      height: 680,
      minHeight: 680,
      show: false,
      frame: true,
      webPreferences: {
        preload: preloadUrl,
        spellcheck: false,
      },
    });

    this.configCache.onDidChange("openInNewWindow", this.handleNewWindowsVal);
  }

  handleNewWindowsVal = (newValue: unknown) => {
    if (!this.window) return;

    if (newValue === false && !this.window.isDestroyed()) {
      const win = this.window;
      this.window = null;
      win.close();
    }
  };

  handleResize = () => {
    if (!this.window) return;

    const { width, height } = this.window.getBounds();
    this.store.set("browserBounds", { width, height });
  };

  showWindow = () => {
    if (!this.window || this.window.isDestroyed()) {
      this.window = this.create();
      this.window.on("resized", this.handleResize);
      const browserBounds = this.store.get("browserBounds");
      if (browserBounds) {
        this.window.setBounds(browserBounds);
      }
      return;
    }

    if (this.window.isMinimized()) this.window.restore();
    if (!this.window.isVisible()) this.window.show();
    this.window.focus();
  };

  hideWindow = () => {
    if (!this.window) return;

    const win = this.window;
    this.window = null;
    if (!win.isDestroyed()) {
      win.close();
    }
  };
}
