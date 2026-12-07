# MediaGo Core

Go (Gin + SQLite/GORM) backend for MediaGo's download queue, media conversion, source discovery, SSE event streaming, built-in MCP endpoint, and `mediago` CLI.

## Features

- **Download engines**: M3U8/HLS (`N_m3u8DL-RE`), Bilibili (`BBDown`), YouTube/social (`yt-dlp` + `deno`), direct files (`aria2c`), and `mediago` engine.
- **Persistence**: SQLite (`WAL` mode + `busy_timeout`) via GORM, resetting interrupted tasks cleanly on startup.
- **Real-time updates**: Server-Sent Events at `GET /api/events`.
- **Embedded UIs**: Production builds embed both the Web UI (`assets/web`) and Player UI (`assets/player`) via `//go:embed`.
- **Security**: Defaults to loopback `127.0.0.1`, supports `--enable-auth` API key protection, constant-time auth comparison, origin-restricted CORS, SSRF guards on media inspection, and strict path confinement for local video playback and conversion.
- **Agent discovery & MCP**: HTTP/CLI/MCP endpoints for HLS inspection and desktop browser-backed media discovery.

## Development

Run commands from the repository root with One CLI:

```bash
# Prepare workspace and pinned runtime binaries
one setup

# Start Core Web (:9900) + Web UI (:8501)
one dev:web

# Compile development binary (fast, skips embedded UI build)
one build -p core

# Run Go vet
one core:check

# Build production Docker image (binds 0.0.0.0:8899 with --enable-auth)
one build:docker
```

## Runtime Flags & Environment

- `--host` / `HOST`: Bind address (defaults to `127.0.0.1`; pass `--host=0.0.0.0` in containers)
- `--port` / `PORT`: Listen port (defaults to `8899`; Desktop uses `39719`, Web dev uses `9900`)
- `--enable-auth`: Require API key authentication on API, SSE, and video playback endpoints
- `--db-path`, `--config-dir`, `--log-dir`, `--local-dir`, `--deps-dir`, `--log-level`

## Layout

```
apps/core/
├── assets/          go:embed directories (web/, player/)
├── cmd/
│   ├── server/      mediago-core HTTP/SSE/MCP server entrypoint
│   └── cli/         mediago CLI entrypoint
└── internal/
    ├── api/         Gin router, middleware, DTOs, handlers
    ├── app/         Runtime wiring, thread-safe config store
    ├── core/        Download queue, schema-driven runner, PTY/exec management
    ├── db/          SQLite setup, models, repositories
    ├── discovery/   HLS inspection & desktop browser discovery bridge
    ├── mcp/         Built-in MCP server route
    ├── mediahttp/   SSRF-hardened HTTP client
    ├── modules/     Download module update manager
    ├── service/     Download, conversion, favorite, Docker proxy services
    └── video/       Local video library and safe file streaming
```
