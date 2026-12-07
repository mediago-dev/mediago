import "./bootstrap-share-intent";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { Toaster } from "./components/ui/toast";
import { syncAppLanguage } from "./i18n/app-language";
import { analyticsConsent } from "./services/analytics-consent";
import { registerPwaServiceWorker } from "./services/pwa";
import { useAppStore } from "./store/app";
import { isWeb } from "./utils";
import "./i18n";
import "./globals.css";

if (isWeb) registerPwaServiceWorker();

const application = (
  <ErrorBoundary>
    <BrowserRouter>
      <Toaster>
        <App />
      </Toaster>
    </BrowserRouter>
  </ErrorBoundary>
);

async function startApplication() {
  await analyticsConsent.initialize();
  try {
    await syncAppLanguage(useAppStore.getState().language);
  } catch {
    // Keep the language selected during i18n initialization.
  }

  createRoot(document.getElementById("root") as HTMLElement).render(
    import.meta.env.DEV ? <StrictMode>{application}</StrictMode> : application,
  );
}

void startApplication();
