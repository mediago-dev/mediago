import { ipcMain, type IpcMainInvokeEvent, type WebContents } from "electron";
import { error, success } from "../utils";
import type ElectronLogger from "../vendor/ElectronLogger";
import { isTrustedAppUrl } from "./window";

export interface IpcRegistrarOptions {
  logger: ElectronLogger;
  getTrustedWebContents: () => Array<WebContents | null | undefined>;
  isUserBrowserWebContents: (sender: WebContents) => boolean;
}

export interface IpcRegistrar {
  /** Register an IPC handler strictly restricted to trusted MediaGo UI windows. */
  handleTrusted<TArgs extends unknown[], TResult>(
    channel: string,
    handler: (
      event: IpcMainInvokeEvent,
      ...args: TArgs
    ) => Promise<TResult> | TResult,
  ): void;
  /**
   * Register an IPC handler callable from trusted MediaGo UI windows OR a
   * registered user-browsed WebContentsView tab (exclusively for candidate handoff).
   */
  handleWithPageBridge<TArgs extends unknown[], TResult>(
    channel: string,
    handler: (
      event: IpcMainInvokeEvent,
      ...args: TArgs
    ) => Promise<TResult> | TResult,
  ): void;
}

export function createIpcRegistrar(options: IpcRegistrarOptions): IpcRegistrar {
  const { logger, getTrustedWebContents, isUserBrowserWebContents } = options;

  const isTrustedSender = (event: IpcMainInvokeEvent): boolean => {
    const trusted = getTrustedWebContents();
    if (!trusted.includes(event.sender)) return false;
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame) return false;
    return isTrustedAppUrl(frame.url);
  };

  const bind = <TArgs extends unknown[], TResult>(
    channel: string,
    allowPageBridge: boolean,
    handler: (
      event: IpcMainInvokeEvent,
      ...args: TArgs
    ) => Promise<TResult> | TResult,
  ) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        const trusted = isTrustedSender(event);
        const pageBridgeAllowed =
          allowPageBridge && isUserBrowserWebContents(event.sender);
        if (!trusted && !pageBridgeAllowed) {
          logger.warn(`Rejected unauthorized IPC [${channel}]`);
          return error("Unauthorized IPC sender");
        }
        const result = await handler(event, ...(args as TArgs));
        return success(result as Record<string, unknown>);
      } catch (e: unknown) {
        logger.error(`process ipc [${channel}] failed: `, e);
        return error(e instanceof Error ? e.message : String(e));
      }
    });
  };

  return {
    handleTrusted: (channel, handler) => bind(channel, false, handler),
    handleWithPageBridge: (channel, handler) => bind(channel, true, handler),
  };
}
