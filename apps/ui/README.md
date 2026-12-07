# @mediago/ui

Shared React 19 frontend for MediaGo, built with Vite 8, Base UI, Tailwind CSS 4, Zustand, SWR, and i18next.

## Build Targets (`APP_TARGET`)

A single codebase powers all three browser surfaces:

| `APP_TARGET` | Dev Port | Output Directory  | Purpose                                                                      |
| ------------ | -------- | ----------------- | ---------------------------------------------------------------------------- |
| `electron`   | `8500`   | `build/electron/` | Desktop renderer loaded inside Electron `BrowserWindow` / overlay            |
| `server`     | `8501`   | `build/server/`   | Self-hosted Web UI embedded in Go Core (`apps/core/assets/web`)              |
| `player`     | `8556`   | `build/player/`   | Video playback UI (Video.js) embedded in Go Core (`apps/core/assets/player`) |

## Communication

- **Data & Real-time Events**: Direct HTTP (`axios`) + Server-Sent Events (`/api/events`) to Go Core (`apps/core`).
- **Desktop Capabilities**: Thin `usePlatform()` hook returning `@mediago/electron-preload` (`PlatformApi`) in desktop mode and no-op/HTTP stubs in web mode.

## Development

Run from the repository root with One CLI:

```bash
one dev             # Desktop + Web surfaces via Process Compose
one dev:electron    # Electron renderer (:8500) + Electron main
one dev:web         # Web UI (:8501) + Go Core (:9900)
one dev:player      # Standalone Player UI (:8556)
one check           # Lint, format check, type check, go vet
```
