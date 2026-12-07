import type { PlatformApi } from "@mediago/common";
import type { IpcListener } from "./utils";

/**
 * Electron platform adapter.
 * Delegates to window.electron exposed by @mediago/electron-preload,
 * which centrally unwraps IPC envelopes and returns unsubscribe closures from on().
 */
export const electronPlatformAdapter: PlatformApi =
  (typeof window !== "undefined" && (window.electron as PlatformApi)) ||
  ({} as PlatformApi);

export const electronIpcAdapter: IpcListener = {
  on: (eventName, func) => window.electron?.on?.(eventName, func) ?? (() => {}),
};
