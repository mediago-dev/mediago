import type { ExtensionMessage, ExtensionResponse } from "../shared/types";
import { importSources, probe } from "./mediago-client";
import { createPageActionHandler, type PageActionHandler } from "./page-action";
import { enrichSourcesWithPageCookies } from "./page-cookies";
import { loadSettings, loadTabSources, saveSettings } from "./storage";
import { tabSourceService, type TabSourceService } from "./tab-sources";

function isOwnExtensionSender(sender: chrome.runtime.MessageSender): boolean {
  return !chrome.runtime?.id || sender.id === chrome.runtime.id;
}

/**
 * Only extension UI pages (popup, options) — which have no `sender.tab` —
 * may access settings (including apiKey), sniffed sources, or download imports.
 */
function assertPrivilegedSender(sender: chrome.runtime.MessageSender): void {
  if (!isOwnExtensionSender(sender) || sender.tab !== undefined) {
    throw new Error("Unauthorized extension sender");
  }
}

async function handle(
  message: ExtensionMessage,
  sender: chrome.runtime.MessageSender,
  sourceService: TabSourceService,
  pageActionHandler: PageActionHandler,
): Promise<ExtensionResponse> {
  switch (message.type) {
    case "ADD_CURRENT_PAGE_TO_POPUP":
    case "ADD_PAGE_CANDIDATE_TO_POPUP": {
      return pageActionHandler(sender, message);
    }
    case "GET_PAGE_ACTION_CONFIG": {
      if (!isOwnExtensionSender(sender)) {
        throw new Error("Unauthorized extension sender");
      }
      const settings = await loadSettings();
      return {
        type: "PAGE_ACTION_CONFIG",
        config: {
          language: settings.language,
          pageQuickActionEnabled: settings.pageQuickActionEnabled,
        },
      };
    }
    case "GET_SOURCES": {
      assertPrivilegedSender(sender);
      const sources = await loadTabSources(message.tabId);
      return { type: "SOURCES", sources };
    }
    case "CLEAR_SOURCES": {
      assertPrivilegedSender(sender);
      await sourceService.clear(message.tabId);
      return { type: "OK" };
    }
    case "GET_SETTINGS": {
      assertPrivilegedSender(sender);
      const settings = await loadSettings();
      return { type: "SETTINGS", settings };
    }
    case "SAVE_SETTINGS": {
      assertPrivilegedSender(sender);
      await saveSettings(message.settings);
      return { type: "OK" };
    }
    case "TEST_CONNECTION": {
      assertPrivilegedSender(sender);
      const settings = await loadSettings();
      const status = await probe(
        message.mode,
        message.serverUrl,
        message.apiKey || undefined,
        settings.language === "system" ? undefined : settings.language,
      );
      return { type: "STATUS", status };
    }
    case "IMPORT_SOURCES": {
      assertPrivilegedSender(sender);
      const settings = await loadSettings();
      const sources =
        settings.mode !== "desktop-schema" && settings.downloadNow
          ? await enrichSourcesWithPageCookies(message.sources)
          : message.sources;
      const result = await importSources(settings, sources);
      return {
        type: "IMPORT_RESULT",
        ok: result.ok,
        count: result.count,
        error: result.error,
      };
    }
  }
}

export function registerMessageRouter(
  sourceService: TabSourceService = tabSourceService,
  pageActionHandler: PageActionHandler = createPageActionHandler(sourceService),
): void {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    void handle(
      message as ExtensionMessage,
      sender,
      sourceService,
      pageActionHandler,
    )
      .then(sendResponse)
      .catch((err) => {
        const messageType = (message as { type?: unknown } | null)?.type;
        if (
          messageType === "ADD_CURRENT_PAGE_TO_POPUP" ||
          messageType === "ADD_PAGE_CANDIDATE_TO_POPUP"
        ) {
          sendResponse({
            type: "PAGE_ACTION_RESULT",
            ok: false,
            error: "INTERNAL_ERROR",
          });
          return;
        }
        sendResponse({
          type: "IMPORT_RESULT",
          ok: false,
          count: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return true;
  });
}
