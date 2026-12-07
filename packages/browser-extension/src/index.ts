import { startPageRuntime } from "./runtime";
import { findPageAdapter } from "./site-adapters/registry";

const RUNTIME_CLEANUP_KEY = "__mediagoPageRuntimeCleanup__";

type PageBridge = {
  submitDownloadCandidate?: (candidate: {
    url: string;
    name: string;
    type: string;
  }) => Promise<void> | void;
};

type RuntimeWindow = Window & {
  [RUNTIME_CLEANUP_KEY]?: () => void;
  mediagoPageBridge?: PageBridge;
};

const runtimeWindow = window as RuntimeWindow;
const adapter = findPageAdapter(window.location);

if (adapter && !runtimeWindow[RUNTIME_CLEANUP_KEY]) {
  const stopRuntime = startPageRuntime({
    adapter,
    document,
    transport(candidate) {
      void runtimeWindow.mediagoPageBridge?.submitDownloadCandidate?.(
        candidate,
      );
    },
  });

  const cleanup = () => {
    stopRuntime();
    window.removeEventListener("pagehide", cleanup);
    if (runtimeWindow[RUNTIME_CLEANUP_KEY] === cleanup) {
      delete runtimeWindow[RUNTIME_CLEANUP_KEY];
    }
  };

  runtimeWindow[RUNTIME_CLEANUP_KEY] = cleanup;
  window.addEventListener("pagehide", cleanup, { once: true });
}
