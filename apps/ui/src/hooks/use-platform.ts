import type { PlatformApi } from "@mediago/common";
import { platformApi, type IpcListener } from "./adapters";

/**
 * Provides Electron IPC methods + platform event listeners.
 * Preload centrally unwraps `{ code, data, message }` envelopes and throws on error.
 * Go SSE events (download/config) are handled separately by api/events.ts.
 */
export function usePlatform(): PlatformApi {
  return platformApi;
}

export type { IpcListener };
