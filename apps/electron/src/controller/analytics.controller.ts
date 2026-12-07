import { join } from "node:path";
import { type AnalyticsConsent, IPC, IpcEvent } from "@mediago/common";
import { app, BrowserWindow, type IpcMainInvokeEvent } from "electron";
import type { IpcRegistrar } from "../core/ipc";
import { AnalyticsConsentStore } from "../services/analytics-consent-store";
import { workspace } from "../constants";

export default class AnalyticsController {
  private consentStore: AnalyticsConsentStore | null = null;

  private get store(): AnalyticsConsentStore {
    if (!this.consentStore) {
      // Shared with the NSIS page on standard installs; self-contained in portable builds.
      const dir = process.env.PORTABLE_EXECUTABLE_DIR
        ? join(workspace, "analytics-consent")
        : join(app.getPath("appData"), "MediaGo", "analytics-consent");
      this.consentStore = new AnalyticsConsentStore(dir);
    }
    return this.consentStore;
  }

  register(ipc: IpcRegistrar): void {
    ipc.handleTrusted(IPC.analytics.getConsent, () => this.getConsent());
    ipc.handleTrusted(
      IPC.analytics.setConsent,
      (event: IpcMainInvokeEvent, enabled: boolean) =>
        this.setConsent(event, enabled),
    );
  }

  getConsent(): AnalyticsConsent {
    return this.store.get();
  }

  setConsent(_event: IpcMainInvokeEvent, enabled: boolean): AnalyticsConsent {
    const consent = this.store.set(enabled);
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(IpcEvent.app.analyticsConsentChanged, consent);
      }
    }
    return consent;
  }
}
