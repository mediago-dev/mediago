# @mediago/electron

Electron desktop main process for MediaGo.

## Responsibilities

- **Lifecycle & Core Supervision**: Launches and supervises the bundled `mediago-core` Go binary on `127.0.0.1:39719` (`src/services/service-runner.ts`) and connects over HTTP + SSE (`src/services/core-client.ts`).
- **Explicit Composition**: Services, windows, and IPC controllers are assembled directly in `createElectronApp()` (`src/app.ts`) without reflection or DI containers.
- **Security Isolation**:
  - All app windows enforce `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, and navigation guards.
  - Central IPC registration (`src/core/ipc.ts`) validates every sender against trusted MediaGo app windows; untrusted user browser tabs receive only the restricted `@mediago/electron-preload/browser-view` candidate handoff bridge.
- **In-app Browser & Sniffing**: Multi-tab `WebContentsView` manager with HLS sniffing, ad blocking, mobile emulation, and agent media discovery.
- **Native Desktop Integration**: System tray, menus, protocol deep links (`mediago-community://`), native notifications, and `electron-updater`.

## Development

Run from the repository root with One CLI:

```bash
one setup             # Install workspace and pinned runtime tools
one dev               # Desktop + Web surfaces via Process Compose
one dev:electron      # Electron renderer + main process only
one build -p electron # Production build (Core + UI + Extension + Main)
one pack -p electron  # Unpacked distributable directory
one release:electron  # Full platform installers (.dmg / .exe / .deb)
```

On macOS, `one dev:electron` prepares and ad-hoc signs a cached development Electron bundle in `.task/electron-dev` (required for `UNNotification` in Electron 42+), fast-skipping re-verification when the cached binary metadata is unchanged.
