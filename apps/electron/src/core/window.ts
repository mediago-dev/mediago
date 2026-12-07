import {
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  shell,
} from "electron";
import isDev from "electron-is-dev";
import { defaultScheme } from "../constants";
import { resolveWindowIcon } from "./desktop-icons";

export function isTrustedAppUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (isDev) {
      return (
        parsed.protocol === "http:" &&
        (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") &&
        parsed.port === "8500"
      );
    }
    return (
      parsed.protocol === `${defaultScheme}:` && parsed.host === "index.html"
    );
  } catch {
    return false;
  }
}

export default class Window {
  window: BrowserWindow | null = null;
  options: BrowserWindowConstructorOptions;
  url = "";

  constructor(options: BrowserWindowConstructorOptions) {
    const icon = resolveWindowIcon(__dirname);
    const hardened: BrowserWindowConstructorOptions = {
      ...options,
      webPreferences: {
        ...options.webPreferences,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    };
    this.options =
      icon && hardened.icon === undefined ? { ...hardened, icon } : hardened;
  }

  create() {
    if (!this.url) {
      throw new Error("url is required");
    }

    const window = new BrowserWindow(this.options);
    window.webContents.on("will-navigate", (event, targetUrl) => {
      if (!isTrustedAppUrl(targetUrl)) {
        event.preventDefault();
      }
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) {
        void shell.openExternal(url);
      }
      return { action: "deny" };
    });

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
    if (!this.window || this.window.isDestroyed()) return;

    this.window.webContents.send(channel, ...args);
  }
}
