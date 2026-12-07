import { IPC, type DownloadTask } from "@mediago/common";
import { contextBridge, ipcRenderer } from "electron";

/**
 * Minimal preload exclusively for untrusted third-party web pages loaded inside
 * MediaGo's embedded browser tabs. Never expose privileged shell, dialog, cli,
 * app, update, or arbitrary IPC channels here.
 */
const pageBridge = {
  async submitDownloadCandidate(
    candidate: Pick<DownloadTask, "url" | "name" | "type">,
  ): Promise<void> {
    if (
      !candidate ||
      typeof candidate !== "object" ||
      typeof candidate.url !== "string" ||
      typeof candidate.name !== "string" ||
      typeof candidate.type !== "string"
    ) {
      return;
    }
    await ipcRenderer.invoke(IPC.browser.showDownloadDialog, [
      {
        url: candidate.url,
        name: candidate.name,
        type: candidate.type,
      },
    ]);
  },
};

contextBridge.exposeInMainWorld("mediagoPageBridge", pageBridge);
