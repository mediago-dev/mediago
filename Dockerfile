# syntax=docker/dockerfile:1.7
# Build context: repository root
#   docker build -t mediago .

# ===== Stage 1: Runtime Dependency Downloader (cached independently of app source) =====
FROM --platform=$BUILDPLATFORM node:24.14.1-bookworm-slim AS deps-downloader

RUN apt-get update && apt-get install -y --no-install-recommends unzip ca-certificates && rm -rf /var/lib/apt/lists/*

ARG TARGETARCH
RUN if [ "$TARGETARCH" = "amd64" ]; then \
      echo "linux-x64" > /tmp/deps-platform; \
    else \
      echo "linux-${TARGETARCH}" > /tmp/deps-platform; \
    fi

WORKDIR /src
COPY packages/tooling/manifests/runtime-deps.json packages/tooling/manifests/runtime-deps.json
COPY packages/tooling/src/runtime-deps/ packages/tooling/src/runtime-deps/

# Download third-party tools for TARGET platform (omit mediago; Stage 3 rebuilds it from source).
RUN node packages/tooling/src/runtime-deps/download.ts \
      --tools N_m3u8DL-RE,BBDown,aria2,yt-dlp,deno \
      --platform "$(cat /tmp/deps-platform)"

# ===== Stage 2: Node Builder (runs natively on build machine) =====
FROM --platform=$BUILDPLATFORM node:24.14.1-bookworm-slim AS node-builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN npm install --global pnpm@11.23.0

WORKDIR /src

# Install dependencies — copy workspace manifests first for layer caching
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc* ./
COPY apps/ui/package.json apps/ui/package.json
COPY apps/core/package.json apps/core/package.json
COPY apps/electron/package.json apps/electron/package.json
COPY packages/browser-extension/package.json packages/browser-extension/package.json
COPY packages/electron-preload/package.json packages/electron-preload/package.json
COPY packages/mediago-extension/package.json packages/mediago-extension/package.json
COPY packages/common/package.json packages/common/package.json
COPY packages/tooling/package.json packages/tooling/package.json
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile

# Copy source files and root configs needed by UI builds
COPY tsconfig*.json turbo.json .env* ./
COPY apps/ui/ apps/ui/
COPY apps/electron/app/package.json apps/electron/app/package.json
COPY packages/common/ packages/common/
COPY packages/tooling/ packages/tooling/

# Build both Web UI and Player UI (embedded into Go Core binary)
ENV NODE_ENV=production
RUN pnpm exec turbo run build:server build:player -F @mediago/ui

# ===== Stage 3: Go Builder =====
FROM --platform=$BUILDPLATFORM golang:1.27.4-bookworm AS go-builder

ARG TARGETOS
ARG TARGETARCH

WORKDIR /src

# Cache Go module downloads
COPY apps/core/go.mod apps/core/go.sum apps/core/
RUN --mount=type=cache,target=/go/pkg/mod \
    cd apps/core && go mod download

# Copy Go source and built UI assets for go:embed
COPY apps/core/ apps/core/
COPY --from=node-builder /src/apps/ui/build/player apps/core/assets/player/
COPY --from=node-builder /src/apps/ui/build/server apps/core/assets/web/

# Build Go core binary (cross-compile, no CGO)
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    cd apps/core && \
    CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath -ldflags="-s -w" -o /out/mediago-core ./cmd/server

# Rebuild the separately maintained download engine from checksum-pinned source.
COPY packages/tooling/src/runtime-deps/rebuild-mediago.go /src/rebuild-mediago.go
COPY --from=deps-downloader /src/.deps/ /out/deps/
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    GOTOOLCHAIN=go1.27.4 go run /src/rebuild-mediago.go \
    --output /out/deps/linux-$(if [ "$TARGETARCH" = "amd64" ]; then echo x64; else echo "$TARGETARCH"; fi)/mediago \
    --platform linux-${TARGETARCH}

RUN mkdir -p /out/runtime-deps && \
    cp /out/deps/linux-*/* /out/runtime-deps/ && \
    chmod +x /out/runtime-deps/*

# ===== Stage 4: Runtime Native Libraries & FFmpeg =====
FROM debian:trixie-slim AS runtime-libraries
RUN apt-get update && \
    apt-get install -y --no-install-recommends libicu76 zlib1g ca-certificates curl xz-utils && \
    mkdir -p /runtime-libraries/var/lib/dpkg/status.d && \
    cp --parents -a /usr/lib/*-linux-gnu/libicudata.so.76* \
      /usr/lib/*-linux-gnu/libicui18n.so.76* /usr/lib/*-linux-gnu/libicuuc.so.76* \
      /usr/lib/*-linux-gnu/libz.so.1* /runtime-libraries/ && \
    dpkg-query --status libicu76 > /runtime-libraries/var/lib/dpkg/status.d/libicu76 && \
    dpkg-query --status zlib1g > /runtime-libraries/var/lib/dpkg/status.d/zlib1g

COPY packages/tooling/src/runtime-deps/install-docker-ffmpeg.sh /tmp/install-docker-ffmpeg.sh
RUN sh /tmp/install-docker-ffmpeg.sh /runtime-libraries

# ===== Stage 5: Runtime =====
FROM gcr.io/distroless/cc-debian13:latest

COPY --from=runtime-libraries /runtime-libraries/ /

WORKDIR /app
COPY --from=go-builder /out/mediago-core /usr/local/bin/mediago-core
COPY --from=go-builder /out/runtime-deps/ /app/deps/
COPY packages/tooling/manifests/runtime-deps.json /app/deps/runtime-deps.json
COPY THIRD_PARTY_NOTICES.md /app/THIRD_PARTY_NOTICES.md
EXPOSE 8899
VOLUME ["/app/mediago"]
# Core is PID1 and receives SIGTERM directly. Bind 0.0.0.0 explicitly in container mode.
ENTRYPOINT ["/usr/local/bin/mediago-core", "--host=0.0.0.0", "--port=8899", "--enable-auth", "--db-path=/app/mediago/data/mediago.db", "--config-dir=/app/mediago/data", "--log-dir=/app/mediago/logs", "--local-dir=/app/mediago/downloads", "--deps-dir=/app/deps"]
