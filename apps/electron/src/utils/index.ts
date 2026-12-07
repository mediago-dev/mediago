import { createRequire } from "node:module";

export * from "../constants";
export { error, type IpcResponse, success } from "./ipcResponse";

export function noop() {}

export function formatHeaders(headers: Record<string, string>): string {
  if (!headers) return "";
  return Object.entries(headers)
    .map(([key, value]) => `${key}:${value}`)
    .join("\n");
}

const require = createRequire(import.meta.url);
export const preloadUrl = require.resolve("@mediago/electron-preload");
export const browserViewPreloadUrl =
  require.resolve("@mediago/electron-preload/browser-view");
export const pluginUrl = require.resolve("@mediago/browser-extension");
