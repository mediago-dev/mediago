# CLAUDE.md

See [`AGENTS.md`](./AGENTS.md) for the authoritative repository guidelines, project layout, One CLI workflows, documentation site safety rules, cursor semantics, and validation requirements.

## Quick Architecture Reference

- **Two delivery products sharing Go Core (`apps/core`)**:
  1. **Desktop (`apps/electron` + `apps/ui`)**: Electron main process starts `mediago-core` on `127.0.0.1:39719` via `apps/electron/src/services/service-runner.ts` and talks to it through `apps/electron/src/services/core-client.ts`. Preload (`packages/electron-preload`) exposes an unwrapped `PlatformApi` to trusted app windows and a separate minimal `mediagoPageBridge` to user web tabs.
  2. **Self-hosted Docker Web (`apps/core` + `apps/ui`)**: Go Core runs directly (`--host=0.0.0.0 --port=8899 --enable-auth`) and serves both the embedded Web UI (`apps/ui/build/server`) and embedded Player UI (`apps/ui/build/player`).
- **UI multi-target build (`apps/ui`)**: Controlled by `APP_TARGET=electron | server | player`. Uses React 19, Vite 8, Base UI, Tailwind CSS 4, Zustand, SWR, and SSE (`/api/events`).
- **Dev ports**: Electron UI `8500`, Web UI `8501`, Player UI `8556`, Web Core `9900`, Desktop Core `39719`.
- **Daily commands**: `one setup`, `one dev`, `one dev:electron`, `one dev:web`, `one dev:player`, `one check`, `one build -p core|electron|docs|extension`, `one build:docker`, `pnpm format`, `pnpm one:verify`.
