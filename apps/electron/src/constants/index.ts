import { dirname, resolve } from "node:path";
import { app } from "electron";

export const appData = app.getPath("appData");
export const exePath = dirname(app.getPath("exe"));

export enum Platform {
  Windows = "win32",
  MacOS = "darwin",
  Linux = "linux",
}

export const isMac = process.platform === Platform.MacOS;
export const isWin = process.platform === Platform.Windows;
export const isLinux = process.platform === Platform.Linux;

if (!process.env.APP_NAME) {
  throw new Error("APP_NAME is not defined in environment variables");
}

export const appName = process.env.APP_NAME;
// Keep portable builds self-contained inside PORTABLE_EXECUTABLE_DIR/data.
export const workspace = process.env.PORTABLE_EXECUTABLE_DIR
  ? resolve(process.env.PORTABLE_EXECUTABLE_DIR, "data")
  : resolve(appData, appName);
export const defaultScheme = appName;
export const PERSIST_WEBVIEW = "persist:webview";
export const PRIVACY_WEBVIEW = "webview";
export const db = resolve(workspace, "app.db");
export const logDir = resolve(workspace, "logs");

export const mobileUA = `Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Mobile Safari/537.36`;
