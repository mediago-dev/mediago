import { constants as fsConstants } from "node:fs";
import { access } from "node:fs/promises";
import {
  type ChildProcessWithoutNullStreams,
  execFile,
  spawn,
} from "node:child_process";
import { EventEmitter } from "node:events";
import { createServer as createNetServer } from "node:net";
import path from "node:path";

export interface ServiceRunnerOptions {
  executableName: string;
  executableDir: string;
  preferredPort: number;
  host?: string;
  healthPath?: string;
  healthCheckTimeoutMs?: number;
  healthCheckIntervalMs?: number;
  healthRequestTimeoutMs?: number;
  shutdownTimeoutMs?: number;
  extraArgs?: string[];
  extraEnv?: Record<string, string | undefined>;
}

export interface ServiceRunnerEvents {
  exit: [code: number | null, signal: NodeJS.Signals | null];
  error: [err: Error];
  stdout: [chunk: Buffer];
  stderr: [chunk: Buffer];
}

/**
 * Lightweight child-process supervisor for the bundled Go Core binary.
 * Always probes and binds cleanly on loopback by default, checks execute
 * permissions on POSIX, and tears down the full process tree on stop.
 */
export class ServiceRunner extends EventEmitter<ServiceRunnerEvents> {
  private child: ChildProcessWithoutNullStreams | null = null;
  private ownedPid: number | undefined;
  private stopping: Promise<void> | null = null;
  private readonly binaryPath: string;
  private readonly host: string;
  private readonly port: number;
  private readonly url: string;
  private readonly healthPath: string;
  private readonly healthCheckTimeoutMs: number;
  private readonly healthCheckIntervalMs: number;
  private readonly healthRequestTimeoutMs: number;
  private readonly shutdownTimeoutMs: number;
  private readonly extraArgs: readonly string[];
  private readonly extraEnv: Record<string, string | undefined>;

  constructor(options: ServiceRunnerOptions) {
    super();
    const exeName =
      process.platform === "win32"
        ? `${options.executableName}.exe`
        : options.executableName;
    this.binaryPath = path.resolve(options.executableDir, exeName);
    this.host = options.host ?? "127.0.0.1";
    this.port = options.preferredPort;
    const connectHost = this.host === "0.0.0.0" ? "127.0.0.1" : this.host;
    this.url = `http://${connectHost}:${this.port}`;
    this.healthPath = options.healthPath ?? "/healthy";
    this.healthCheckTimeoutMs = options.healthCheckTimeoutMs ?? 15_000;
    this.healthCheckIntervalMs = options.healthCheckIntervalMs ?? 250;
    this.healthRequestTimeoutMs = Math.min(
      options.healthRequestTimeoutMs ?? 2_000,
      this.healthCheckTimeoutMs,
    );
    this.shutdownTimeoutMs = options.shutdownTimeoutMs ?? 5_000;
    this.extraArgs = Object.freeze([...(options.extraArgs ?? [])]);
    this.extraEnv = { ...options.extraEnv };
  }

  getURL(): string {
    return this.url;
  }

  async start(): Promise<void> {
    if (this.child && this.child.exitCode === null && !this.child.killed) {
      return;
    }
    if (this.ownedPid !== undefined) {
      await this.stop();
    }

    const mode =
      process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK;
    await access(this.binaryPath, mode);

    const free = await isPortFree(this.host, this.port);
    if (!free) {
      throw new Error(
        `Port ${this.port} on ${this.host} is already in use. ` +
          `Another MediaGo instance may be holding it — close it and retry.`,
      );
    }

    const childEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (v !== undefined) childEnv[k] = v;
    }
    for (const [k, v] of Object.entries(this.extraEnv)) {
      if (v === undefined) delete childEnv[k];
      else childEnv[k] = v;
    }
    childEnv.HOST = this.host;
    childEnv.PORT = String(this.port);

    const child = spawn(this.binaryPath, this.extraArgs, {
      detached: process.platform !== "win32",
      env: childEnv,
      stdio: "pipe",
      windowsHide: process.platform === "win32",
    }) as ChildProcessWithoutNullStreams;

    this.child = child;
    this.ownedPid = child.pid ?? undefined;

    child.stdout.on("data", (chunk: Buffer) => this.emit("stdout", chunk));
    child.stderr.on("data", (chunk: Buffer) => this.emit("stderr", chunk));
    child.once("error", (err) => {
      if (this.child === child) {
        this.child = null;
        this.ownedPid = undefined;
      }
      if (this.listenerCount("error") > 0) {
        this.emit("error", err);
      }
    });
    child.once("exit", (code, signal) => {
      if (this.child === child) {
        this.child = null;
        // Clear ownedPid once the child has exited cleanly to avoid PID reuse kills.
        this.ownedPid = undefined;
      }
      this.emit("exit", code, signal);
    });

    try {
      await this.waitForHealthy(child);
    } catch (error) {
      await this.stop().catch(() => undefined);
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  async stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    const pid = this.ownedPid;
    if (pid === undefined) {
      this.child = null;
      return;
    }

    const task = this.terminatePid(pid).finally(() => {
      if (this.ownedPid === pid) {
        this.ownedPid = undefined;
        this.child = null;
      }
      if (this.stopping === task) {
        this.stopping = null;
      }
    });
    this.stopping = task;
    return task;
  }

  private async waitForHealthy(
    child: ChildProcessWithoutNullStreams,
  ): Promise<void> {
    const deadline = Date.now() + this.healthCheckTimeoutMs;
    let lastError: unknown;

    const poll = async (): Promise<void> => {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(
          `Service exited prematurely (code=${child.exitCode}, signal=${child.signalCode})`,
        );
      }
      try {
        const res = await fetch(`${this.url}${this.healthPath}`, {
          signal: AbortSignal.timeout(this.healthRequestTimeoutMs),
        });
        if (res.ok) return;
        lastError = new Error(`Health check returned HTTP ${res.status}`);
      } catch (err) {
        lastError = err;
      }

      if (Date.now() >= deadline) {
        throw new Error(
          `Service failed to become healthy within ${this.healthCheckTimeoutMs}ms: ${
            lastError instanceof Error ? lastError.message : String(lastError)
          }`,
        );
      }
      await delay(this.healthCheckIntervalMs);
      return poll();
    };

    await poll();
  }

  private async terminatePid(pid: number): Promise<void> {
    if (process.platform === "win32") {
      await new Promise<void>((resolve) => {
        execFile("taskkill", ["/pid", String(pid), "/T", "/F"], () =>
          resolve(),
        );
      });
      return;
    }

    signalGroup(pid, "SIGTERM");
    if (await waitForGroupExit(pid, this.shutdownTimeoutMs)) {
      return;
    }
    signalGroup(pid, "SIGKILL");
    await waitForGroupExit(pid, this.shutdownTimeoutMs);
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // Process already exited.
    }
  }
}

function isGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
}

async function waitForGroupExit(
  pid: number,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  const check = async (): Promise<boolean> => {
    if (!isGroupAlive(pid)) return true;
    if (Date.now() >= deadline) return false;
    await delay(100);
    return check();
  };
  return check();
}

function isPortFree(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createNetServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port, host);
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
