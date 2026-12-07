import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import "@/globals.css";
import { ErrorBoundary } from "@/components/error-boundary";
import { playerI18n, playerI18nReady, playerLanguage } from "./i18n";
import PlayerApp from "./player-app";

function applyColorScheme(dark: boolean): void {
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

function syncSystemColorScheme(): void {
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  applyColorScheme(Boolean(media?.matches));
  media?.addEventListener("change", (event) => applyColorScheme(event.matches));
}

syncSystemColorScheme();
document.documentElement.lang = playerLanguage;
void playerI18nReady.then(() => {
  document.title = playerI18n.t("pageTitle");
});

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <ErrorBoundary>
        <I18nextProvider i18n={playerI18n}>
          <PlayerApp />
        </I18nextProvider>
      </ErrorBoundary>
    </StrictMode>,
  );
}
