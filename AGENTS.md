# Repository Guidelines

## Project Structure & Module Organization

MediaGo is a pnpm/turborepo monorepo registered in `one.manifest.toml`.

- **Apps (`apps/`)**:
  - `apps/core` — Go (Gin + SQLite/GORM) backend for download orchestration, conversion, SSE events, MCP, and CLI (`mediago-core` & `mediago`). Embeds Web UI (`assets/web`) and Player UI (`assets/player`) for production builds.
  - `apps/electron` — Electron desktop main process (explicit composition without DI, isolated preload bridges, embedded Core lifecycle via `ServiceRunner`).
  - `apps/ui` — Shared React 19 frontend (Vite 8, Base UI, Tailwind CSS 4, Zustand, SWR, i18next) supporting three build targets via `APP_TARGET`: `electron` (port `8500`), `server` (port `8501`), and `player` (port `8556`).
- **Packages (`packages/`)**:
  - `packages/common` — Shared types, Core API contracts, IPC channel constants, sniff rules, and i18n resources.
  - `packages/electron-preload` — Two isolated preload bundles: the trusted app bridge (`.` — unwraps IPC envelopes and returns unsubscribe closures) and the restricted browser-tab bridge (`./browser-view`).
  - `packages/browser-extension` — In-page download candidate button runtime injected into desktop browser tabs and shared with the Chromium extension.
  - `packages/mediago-extension` — Manifest V3 Chromium browser extension (React 19 + Vite + CRXJS).
  - `packages/tooling` — Centralized repository automation (bootstrap, Core build, Electron packaging, runtime dependency provisioning, GitHub release workflows, One CLI verification).
- **Documentation & Assets**: Public VitePress site in `docs/`, repository images in `images/`, container build in `Dockerfile` & `docker-compose.yml`.

## Tooling and Script Placement

Repository automation is centralized in `packages/tooling`.

- Do not create app-local or package-local `scripts/` directories.
- Put build, development, release, migration, code-generation, and verification entrypoints under `packages/tooling/src/<domain>/` and invoke them from `mise.toml`, `Taskfile.yml`, or package scripts.
- Before adding a new tooling entrypoint, search `packages/tooling` and extend an existing domain module when practical.
- Keep product runtime code in its owning app or package; this rule applies to repository automation and one-off executable tooling, not application features.

## Documentation Site Safety

`docs/` is the production VitePress source directory. Its contents are packaged and deployed to the public documentation site.

- Never create agent planning or working artifacts anywhere under `docs/`. This includes `docs/plans/`, `docs/superpowers/`, design or implementation plans, audit reports, task logs, handoff notes, scratch Markdown, generated prompts, and session notes.
- Only add or edit files under `docs/` when they are intentional public documentation, documentation assets, VitePress source/configuration, or tests required for the documentation site.
- Store persistent internal planning artifacts under `.agents/plans/`. Store disposable artifacts in the system temporary directory.
- This rule overrides any skill, tool, or template that defaults to writing plans under `docs/` or `docs/plans/`.
- Before finishing a task that touches documentation, inspect `git status --short -- docs` and remove accidental internal artifacts without deleting legitimate documentation content.

## Build and Development Commands

Use One CLI 0.1.24 or newer. On a new clone, review `mise.toml`, run `one mise trust`, `one mise install`, then `one setup`.

- **Local development (native One CLI Process Compose)**:
  - `one dev` — Starts all surfaces as independent Process Compose services (Core Web on `:9900`, Electron UI on `:8500`, Web UI on `:8501`, Electron main process). Desktop Electron spawns its own Core on `127.0.0.1:39719`.
  - `one dev:electron` — Electron UI (`:8500`) + Electron main process.
  - `one dev:web` — Core Web (`:9900`) + Web UI (`:8501`).
  - `one dev:player` — Standalone Player UI (`:8556`).
  - `one dev:extension` — Chromium browser extension HMR build.
- **Builds & checks**:
  - `one build -p core`, `one build -p electron`, `one build -p docs`, `one build -p extension`, and `one build:docker`.
  - `one check` runs `oxlint`, `oxfmt --check`, `turbo type:check`, `go vet ./...`, and `pnpm one:verify`.
  - CI and release workflows continue to invoke `Taskfile.yml` directly.
- After changing project scripts or workspace structure, run `one init mise`, review the diff, and run `pnpm one:verify`. Keep `pnpm format` as the formatting command before commits.

## Coding Style & Naming Conventions

Target modern TypeScript with ES modules, two-space indentation, UTF-8, and LF endings per `.editorconfig`. Components, hooks, and services adopt PascalCase (e.g. `UserPreferencesPanel.tsx`). Utilities and helpers stay camelCase, and constants use SCREAMING_SNAKE_CASE. Always run `pnpm format` before committing; reserve comments for clarifying complex logic.

## UI Interaction and Cursor Semantics

Mouse cursors must communicate what an element will do. Define cursor behavior in shared UI primitives whenever possible so every consumer inherits it.

| Interaction                                                                      | Cursor                                    |
| -------------------------------------------------------------------------------- | ----------------------------------------- |
| Enabled buttons, links, menu items, select options, toggles, and clickable cards | pointer                                   |
| Disabled or unavailable controls                                                 | not-allowed                               |
| Editable text                                                                    | text                                      |
| Draggable content                                                                | grab, changing to grabbing while dragging |
| Horizontal or vertical resize handles                                            | col-resize or row-resize                  |
| Work continuing in the background                                                | progress                                  |
| Blocking work where the UI cannot accept input                                   | wait                                      |
| Non-interactive content                                                          | default                                   |

Do not use `cursor-default` on an enabled interactive element. Avoid `pointer-events: none` on disabled controls when it prevents the `not-allowed` cursor from being shown; use native `disabled`, `aria-disabled`, or the component library's disabled state to block the action. Cursor styling does not replace semantic HTML, keyboard interaction, focus states, or accessible names.

## Validation Guidelines

The repository does not currently maintain automated test suites. Validate changes with `one check`, `pnpm one:verify`, and the relevant application build. CI retains lint, formatting, type checks, `go vet`, builds, and security scans.

## Commit & Pull Request Guidelines

Follow Conventional Commits (e.g. `feat(ui): add download queue UI` or `fix(core): validate download folder paths`). Staged changes are checked by Husky + `lint-staged` (`oxlint --fix` + `oxfmt --write`). Pull requests should summarize the change, link issues with `Closes #123`, note local validation results (`one check`), and attach screenshots or recordings for UI updates. Call out new environment variables, migrations, or follow-up tasks so reviewers can reproduce the setup quickly.
