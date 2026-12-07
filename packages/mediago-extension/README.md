# @mediago/extension

Manifest V3 Chromium browser extension (React 19 + Tailwind CSS 4 + Vite + CRXJS) that sniffs downloadable media sources and hands them off to MediaGo Desktop or self-hosted Docker.

Sniffing rules and page-card adapters are shared via `@mediago/common` and `@mediago/browser-extension`.

## Delivery Modes

- **`desktop-http`**: Sends tasks directly to a local MediaGo Desktop Core (`http://127.0.0.1:39719/api/downloads`).
- **`desktop-schema`**: Opens a review-only deep link (`mediago-community://share?...`) in MediaGo Desktop.
- **`docker-http`**: Sends tasks to a user-configured MediaGo server URL (`http://` or `https://`) with `X-API-Key`.

## Security Model

- Sensitive extension messages (`GET_SETTINGS`, `SAVE_SETTINGS`, `IMPORT_SOURCES`, `GET_SOURCES`, `CLEAR_SOURCES`, `TEST_CONNECTION`) are restricted to privileged extension UI pages (`sender.tab === undefined`).
- Content scripts only read non-sensitive page-action settings (`GET_PAGE_ACTION_CONFIG`) and submit candidates to the popup.
- Automatic background HLS inspection strips `Cookie`, `Authorization`, and `Proxy-Authorization` headers before calling `/api/sources/inspect`.

## Development & Packaging

Run from the repository root with One CLI:

```bash
one dev:extension     # Live-reloading MV3 dev build to dist/
one build:extension   # Production build to dist/
one pack:extension    # Package release/mediago-extension-v<version>.zip
```

Load `packages/mediago-extension/dist/` as an unpacked extension from `chrome://extensions` (or `edge://extensions`).
