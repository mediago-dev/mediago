import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import fs from "node:fs/promises";
import path, { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readMacOSDevelopmentRuntimeManifest } from "@mediago/tooling/electron/macos-development-runtime";
import { loadProfileEnv } from "@mediago/tooling/env";
import electron from "electron";
import copy from "rollup-plugin-copy";
import { defineConfig } from "tsdown";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const projectRoot = path.resolve(__dirname, "../..");
loadProfileEnv(projectRoot);
const isDev = process.env.NODE_ENV === "development";
const appRoot = path.resolve(projectRoot, "apps/electron/app");
const packageJsonPath = path.resolve(appRoot, "package.json");
const pkg = JSON.parse(await fs.readFile(packageJsonPath, "utf-8"));
const devHost = process.env.MEDIAGO_DEV_HOST || "127.0.0.1";
const rendererDevServerUrl = `http://${devHost}:8500/`;

async function resolveElectronExecutable(): Promise<string> {
  if (!isDev || process.platform !== "darwin") return String(electron);

  const cacheRoot = path.resolve(projectRoot, ".task/electron-dev");
  let runtime;
  try {
    runtime = await readMacOSDevelopmentRuntimeManifest(cacheRoot);
    await fs.access(runtime.executablePath);
  } catch (error) {
    throw new Error(
      "The signed macOS development runtime is missing. Start Electron through one dev:electron or one dev. " +
        formatError(error),
    );
  }
  return runtime.executablePath;
}

async function waitForRendererDevServer(
  url = rendererDevServerUrl,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(1_000),
      });
      if (response.status < 500) return;
      lastError = new Error("HTTP " + response.status);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error(
    "Renderer development server did not become ready at " +
      url +
      ". " +
      formatError(lastError),
  );
}

const electronExecutable = await resolveElectronExecutable();

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class ElectronApp {
  process: ChildProcessWithoutNullStreams | null = null;
  private generation = 0;

  private async start(generation: number) {
    await waitForRendererDevServer();
    if (generation !== this.generation) return;

    const args = [
      "--inspect=5858",
      "--trace-deprecation",
      path.resolve(__dirname, "./build/index.js"),
    ];

    const proc = spawn(electronExecutable, args);
    this.process = proc;

    proc.stdout.on("data", (data) => {
      process.stdout.write(String(data));
    });

    proc.stderr.on("data", (data) => {
      process.stderr.write(String(data));
    });

    proc.once("exit", () => {
      if (this.process === proc) {
        this.process = null;
      }
    });
  }

  restart() {
    const generation = ++this.generation;
    this.killProcess();
    void this.start(generation).catch((error: unknown) => {
      process.stderr.write(
        "[electron-dev] failed to start Electron: " +
          (error instanceof Error
            ? (error.stack ?? error.message)
            : String(error)) +
          "\n",
      );
    });
  }

  kill() {
    this.generation += 1;
    this.killProcess();
  }

  private killProcess() {
    const proc = this.process;
    if (!proc?.pid) return;
    this.process = null;

    if (process.platform === "win32") {
      try {
        proc.kill();
      } catch {
        // Already exited.
      }
      return;
    }

    try {
      proc.kill("SIGTERM");
    } catch {
      return;
    }

    const forceKillTimer = setTimeout(() => {
      if (proc.exitCode === null && proc.signalCode === null) {
        try {
          proc.kill("SIGKILL");
        } catch {
          // Already exited.
        }
      }
    }, 3_000);
    forceKillTimer.unref?.();
    proc.once("exit", () => clearTimeout(forceKillTimer));
  }
}

const app = new ElectronApp();

if (isDev) {
  const handleExit = (signal?: NodeJS.Signals) => {
    app.kill();
    if (signal) process.exit(0);
  };
  process.once("SIGINT", () => handleExit("SIGINT"));
  process.once("SIGTERM", () => handleExit("SIGTERM"));
  process.once("exit", () => handleExit());
}

export default defineConfig({
  outDir: "build",
  dts: false,
  fixedExtension: false,
  shims: true,
  deps: {
    alwaysBundle: [/.*/],
    onlyBundle: false,
    neverBundle: ["electron"],
  },
  minify: !isDev,
  sourcemap: isDev,
  define: {
    "process.env.NODE_ENV": JSON.stringify(
      process.env.NODE_ENV || "production",
    ),
    "process.env.APP_TARGET": JSON.stringify(
      process.env.APP_TARGET || "electron",
    ),
    "process.env.APP_VERSION": JSON.stringify(pkg.version),
    "process.env.APP_NAME": JSON.stringify(process.env.APP_NAME),
  },
  loader: {
    ".jpg": "asset",
    ".png": "asset",
    ".ico": "asset",
  },
  hooks: {
    "build:done": () => {
      if (isDev) {
        app.restart();
      }
    },
  },
  plugins: [
    isDev &&
      copy({
        targets: [{ src: "./dev-app-update.yml", dest: "build" }],
      }),
  ],
});
