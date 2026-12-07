# Contributing to MediaGo

Thanks for your interest in hacking on MediaGo! This doc covers everything you need to get a local dev build running. For user-facing usage, see the main [README](./README.md).

## Prerequisites

- **One CLI** ≥ 0.1.24 — [official downloads](https://github.com/1cli-team/one-cli/releases).
  `mise.toml` pins the tools used by One tasks. Run `one mise trust` after reviewing the configuration, then `one mise install` to install those versions without changing your global tool selections.
- **Node.js** ≥ 24.14.1 — install from [nodejs.org](https://nodejs.org/)
- **pnpm** 11.23.0 — activated from the repository's `packageManager` field
- **Go** ≥ 1.27.4 — install from [go.dev](https://go.dev/dl/)
- **Task** ≥ 3.51.1 and < 4.0.0 — used for CI/packaging workflows

## Clone & install

```shell
git clone https://github.com/mediago-dev/mediago.git
cd mediago
one mise trust
one mise install
one setup
one dev
```

`one setup` installs both the Node workspace and the pinned runtime binaries listed in `packages/tooling/manifests/runtime-deps.json`. Running `pnpm install` alone installs Node packages, but not `ffmpeg`, `BBDown`, `yt-dlp`, or the other runtime binaries.

## Repository layout

MediaGo is a pnpm + Turborepo monorepo with two delivery products (Desktop and self-hosted Docker Web) plus a browser extension sharing the same Go Core backend:

```
apps/
  core/                  Go backend with embedded Web and Player UIs + mediago CLI
  electron/              Electron desktop main process
  ui/                    Shared React 19 frontend (electron / server / player targets)
packages/
  common/                Cross-platform types, Core API contracts, sniff rules, i18n
  browser-extension/     In-page download button runtime
  electron-preload/      Isolated Electron preload bridges (app + browser-view)
  mediago-extension/     Chromium browser extension (Manifest V3)
  tooling/               Shared bootstrap, build, release, verification, and Vite tooling
docs/                    Public VitePress site (zh / en / it / jp)
Dockerfile               Multi-stage production Docker build
```

Deeper engineering guidelines live in [`AGENTS.md`](./AGENTS.md).

## Everyday commands (One CLI)

One CLI runs local development through native Process Compose, giving each service its own controllable pane and log stream:

```shell
one run                        # List available tasks
one setup                      # Node packages and pinned runtime tools
one dev                        # Desktop + Web (Core :9900, Electron UI :8500, Web UI :8501, Electron main)
one dev:electron               # Electron desktop only
one dev:web                    # Core Web (:9900) + Web UI (:8501)
one dev:player                 # Standalone Player UI (:8556)
one dev:extension              # Chromium browser extension (HMR)
one docs:dev                   # VitePress documentation dev server
one build -p core              # Compile Go Core dev binary
one build -p electron          # Production build for Electron + Core + Extension
one build -p docs              # Build VitePress documentation
one build:docker               # Build local MediaGo Docker image
one pack -p electron           # Unpacked desktop directory
one release:electron           # Full Electron distributables (.exe / .dmg / .deb)
one check                      # Lint, format check, type check, go vet, and One verification
one dev --dry-run -o json      # Preview Process Compose DAG without running
pnpm one:verify                # Verify task plans and mise.toml synchronization
```

After changing project scripts or workspace dependencies, run `one init mise`, review the diff, and run `pnpm one:verify`. CI and release workflows continue to invoke `Taskfile.yml` directly (`task ci:quality`, `task ci:desktop:release`, etc.).

## Commit style

This repo uses [Conventional Commits](https://www.conventionalcommits.org/). Typical shapes:

```
feat(ui): add dark-mode toggle to settings page
fix(core): resume m3u8 downloads after process restart
refactor(extension): split options hook per card
chore(deps): bump axios from 1.19.0 to 1.20.0
```

Commits run `lint-staged` automatically (`oxlint --fix` + `oxfmt --write` on staged files).

## Pull requests

- Open PRs against the `master` branch.
- Keep each PR focused — one feature / fix per PR if possible.
- Include a short "why" in the description and confirm `one check` passes locally.
- Attach screenshots or recordings for UI changes.

Thanks for contributing!
