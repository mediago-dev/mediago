import { BrowserWindow, type BrowserWindowConstructorOptions } from "electron";
import isDev from "electron-is-dev";
import { resolveWindowIcon } from "./desktop-icons";

export default class Window {
  window: BrowserWindow | null = null;
  options: BrowserWindowConstructorOptions;
  url: string;

  constructor(options: BrowserWindowConstructorOptions) {
    const icon = resolveWindowIcon(__dirname);
    this.options =
      icon && options.icon === undefined ? { ...options, icon } : options;
  }

  create() {
    if (!this.url) {
      throw new Error("url is required");
    }

    const window = new BrowserWindow(this.options);
    void window.loadURL(this.url);

    window.once("ready-to-show", this.readyToShow);
    window.once("closed", () => {
      this.window = null;
    });

    return window;
  }

  readyToShow = () => {
    if (!this.window) return;

    this.window.show();

    if (isDev && process.env.OPEN_DEVTOOLS === "true") {
      this.window.webContents.openDevTools();
    }
  };

  send(channel: string, ...args: unknown[]) {
    if (!this.window) return;

    this.window.webContents.send(channel, ...args);
  }
}
