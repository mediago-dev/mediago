import type { PlatformApi } from "@mediago/common";
import { isWeb } from "@/environment";
import { electronIpcAdapter, electronPlatformAdapter } from "./electron";
import { webPlatformStubs } from "./platform-stubs";
import type { IpcListener } from "./utils";

const hasElectronPreload =
  typeof window !== "undefined" && Boolean(window.electron);

export const platformApi: PlatformApi =
  isWeb || !hasElectronPreload ? webPlatformStubs : electronPlatformAdapter;

export const platformEventListener: IpcListener =
  isWeb || !hasElectronPreload ? { on: () => () => {} } : electronIpcAdapter;

export type { IpcListener } from "./utils";
