import fs from "node:fs/promises";
import path from "node:path";
import { loadProfileEnv } from "@mediago/tooling/env";
import {
  createDependencyChunks,
  mediaGoBuildMetadataPlugin,
} from "@mediago/tooling/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import tailwindcss from "@tailwindcss/vite";

const projectRoot = path.resolve(import.meta.dirname, "../..");
loadProfileEnv(projectRoot);
const appRoot = path.resolve(projectRoot, "apps/electron/app");
const target = process.env.APP_TARGET || "electron";
const isWeb = target === "server";
const isPlayer = target === "player";

const packageJsonPath = path.resolve(appRoot, "package.json");
const pkg = JSON.parse(await fs.readFile(packageJsonPath, "utf-8"));

function playerHtmlEntryPlugin(): Plugin {
  let outDir = path.resolve(import.meta.dirname, "build/player");

  return {
    name: "mediago-player-html-entry",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (
          req.url === "/" ||
          req.url === "/player" ||
          req.url === "/player/"
        ) {
          req.url = "/player.html";
        }
        next();
      });
    },
    async closeBundle() {
      const sourcePath = path.join(outDir, "player.html");
      const targetPath = path.join(outDir, "index.html");
      try {
        await fs.rename(sourcePath, targetPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
          throw error;
        }
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  base: isPlayer ? "/player/" : "/",
  publicDir: isPlayer ? false : "public",
  cacheDir: isPlayer
    ? "node_modules/.vite-player"
    : isWeb
      ? "node_modules/.vite-server"
      : "node_modules/.vite-electron",
  server: {
    host: process.env.MEDIAGO_DEV_HOST || "127.0.0.1",
    port: isPlayer ? 8556 : isWeb ? 8501 : 8500,
    strictPort: true,
  },
  plugins: [
    mediaGoBuildMetadataPlugin({
      version: pkg.version,
      target,
      telemetryId: process.env.APP_TD_APPID,
    }),
    ...(isPlayer ? [playerHtmlEntryPlugin()] : []),
    react(),
    tailwindcss(),
  ],
  envDir: projectRoot,
  envPrefix: [],
  build: {
    outDir: isPlayer
      ? "build/player"
      : isWeb
        ? "build/server"
        : "build/electron",
    emptyOutDir: true,
    rollupOptions: {
      input: isPlayer
        ? path.resolve(import.meta.dirname, "player.html")
        : undefined,
      output: {
        manualChunks: createDependencyChunks(
          isPlayer
            ? {
                videojs: ["video.js", "@videojs/themes"],
                vendor: ["react-dom", "react/"],
              }
            : {
                zustand: ["zustand", "immer"],
                vendor: ["react-dom", "react-router-dom", "react/"],
              },
        ),
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
});
