import type { UpdateState } from "@mediago/common";
import { useEffect } from "react";
import { useBrowserStore } from "../store/browser";
import { useSessionStore } from "../store/session";
import { usePlatform } from "./use-platform";

export function useDesktopEvents() {
  const { browser, on, update } = usePlatform();
  const setUpdateState = useSessionStore((state) => state.setUpdateState);
  const hydrateSnapshot = useBrowserStore((state) => state.hydrateSnapshot);

  useEffect(() => {
    const onPrivacyChanged = () => {
      void browser
        .getTabs()
        .then(hydrateSnapshot)
        .catch(() => undefined);
    };
    const onUpdateStateChanged = (nextState: unknown) => {
      if (nextState) setUpdateState(nextState as UpdateState);
    };

    const unsubPrivacy = on("browser:privacyChanged", onPrivacyChanged);
    const unsubUpdate = on("update:stateChanged", onUpdateStateChanged);
    if (update?.getState) {
      void update
        .getState()
        .then(setUpdateState)
        .catch(() => undefined);
    }

    return () => {
      unsubPrivacy();
      unsubUpdate();
    };
  }, [browser, hydrateSnapshot, on, setUpdateState, update]);
}
