import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import path from "node:path";
import {
  type ApiResponse,
  type DownloadModuleRequest,
  type DownloadModuleStatus,
  type DownloadProgress,
  DownloadStatus,
  downloadModulePath,
} from "@mediago/common";
import {
  resolveCoreBinaries,
  resolveDepsBinaries,
} from "../utils/binaryResolver";
import type ElectronLogger from "../vendor/ElectronLogger";
import {
  CoreClient,
  MediaGoBridgeClient,
  type TaskEventEmitter,
} from "./core-client";
import type { DiscoveryExecutorService } from "./discovery-executor.service";
import { ServiceRunner } from "./service-runner";

export interface DownloadServiceOptions {
  logDir: string;
  dbPath: string;
}

interface DownloaderStartOperation {
  bridgeToken: string;
  promise: Promise<void>;
  runner: ServiceRunner;
  started: boolean;
}

export class DownloaderServer extends EventEmitter {
  private serverUrl = "";
  private bridgeToken = "";
  private client: CoreClient | null = null;
  private runner: ServiceRunner | null = null;
  private events: TaskEventEmitter | null = null;
  private discoveryStarted = false;
  private startOperation: DownloaderStartOperation | null = null;
  private stopping: Promise<void> | null = null;
  private shutdownFailed = false;
  private pollingTimer: ReturnType<typeof setInterval> | null = null;
  private pollingInFlight = false;
  private pollingEpoch = 0;

  constructor(
    private readonly logger: ElectronLogger,
    private readonly discoveryExecutor: DiscoveryExecutorService,
  ) {
    super();
  }

  start(opts: DownloadServiceOptions): Promise<void> {
    if (this.stopping) {
      return Promise.reject(new Error("DownloaderServer is stopping"));
    }
    if (this.shutdownFailed) {
      return Promise.reject(
        new Error("DownloaderServer cannot restart after shutdown failure"),
      );
    }
    if (this.startOperation) return this.startOperation.promise;
    if (this.runner) return Promise.resolve();

    let runner: ServiceRunner;
    const bridgeToken = randomBytes(32).toString("hex");
    try {
      const core = resolveCoreBinaries();
      const deps = resolveDepsBinaries();
      runner = new ServiceRunner({
        executableName: "mediago-core",
        executableDir: path.dirname(core.coreBin),
        preferredPort: 39719,
        host: "127.0.0.1",
        extraEnv: {
          MEDIAGO_ELECTRON_BRIDGE_TOKEN: bridgeToken,
        },
        extraArgs: [
          `-log-level=info`,
          `-log-dir=${opts.logDir}`,
          `-deps-dir=${deps.depsDir}`,
          `-db-path=${opts.dbPath}`,
          `-config-dir=${path.dirname(opts.dbPath)}`,
        ],
      });
    } catch (error) {
      return Promise.reject(error);
    }

    runner.on("error", (error) => {
      this.logger.error("MediaGo Core process error:", error);
    });
    runner.on("stderr", (chunk) => {
      const text = chunk.toString("utf8").trim();
      if (text) this.logger.warn("[mediago-core stderr]", text);
    });
    runner.on("exit", (code, signal) => {
      if (this.runner === runner && !this.stopping) {
        this.logger.error(
          `MediaGo Core exited unexpectedly (code=${code}, signal=${signal})`,
        );
        this.stopPolling();
        this.events?.close();
        this.events = null;
        this.client = null;
        this.runner = null;
        this.serverUrl = "";
        this.bridgeToken = "";
      }
    });

    this.runner = runner;
    const operation = {
      bridgeToken,
      runner,
      started: false,
    } as DownloaderStartOperation;
    operation.promise = this.startRunner(operation);
    this.startOperation = operation;
    void operation.promise.then(
      () => this.clearStartOperation(operation),
      () => this.clearStartOperation(operation),
    );
    return operation.promise;
  }

  private async startRunner(operation: DownloaderStartOperation) {
    const { runner } = operation;
    try {
      await runner.start();
    } catch (error) {
      if (this.runner === runner) this.runner = null;
      throw error;
    }

    operation.started = true;
    if (this.runner !== runner) return;

    this.serverUrl = runner.getURL();
    this.bridgeToken = operation.bridgeToken;

    this.logger.info("Downloader server started at:", this.serverUrl);

    this.client = new CoreClient(this.serverUrl);
    this.discoveryExecutor.start(
      new MediaGoBridgeClient({
        baseURL: this.serverUrl,
        token: operation.bridgeToken,
      }),
    );
    this.discoveryStarted = true;
    this.events = this.client.streamEvents();
    const events = this.events;

    events.on("download-start", (payload) => {
      this.emit("download-start", payload.id);
      this.startPolling();
    });

    events.on("download-success", (payload) => {
      this.emit("download-success", payload.id);
      void this.stopPollingIfIdle();
    });

    events.on("download-failed", (payload) => {
      this.emit(
        "download-failed",
        payload.id,
        payload.error,
        payload.errorCode,
        payload.dependency,
      );
      void this.stopPollingIfIdle();
    });

    events.on("download-stop", (payload) => {
      this.emit("download-stop", payload.id);
      void this.stopPollingIfIdle();
    });

    events.on("config-changed", (payload) => {
      this.emit("config-changed", payload.key, payload.value);
    });
  }

  private clearStartOperation(operation: DownloaderStartOperation) {
    if (this.startOperation === operation) this.startOperation = null;
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping;

    this.stopPolling();
    const events = this.events;
    this.events = null;
    this.client = null;
    const runner = this.runner;
    this.runner = null;
    this.serverUrl = "";
    this.bridgeToken = "";
    const discoveryStop = this.discoveryStarted
      ? this.discoveryExecutor.stop()
      : Promise.resolve();
    this.discoveryStarted = false;

    let closeFailed = false;
    let closeError: unknown;
    try {
      events?.close();
    } catch (error) {
      closeFailed = true;
      closeError = error;
    }

    if (!runner) {
      return discoveryStop
        .then(() => {
          if (closeFailed) throw closeError;
        })
        .catch((error) => {
          this.shutdownFailed = true;
          throw error;
        });
    }

    const startOperation =
      this.startOperation?.runner === runner ? this.startOperation : null;
    const stopping = this.stopRunner(
      runner,
      startOperation,
      closeFailed,
      closeError,
      discoveryStop,
    );
    this.stopping = stopping;
    void stopping.then(
      () => {
        if (this.stopping === stopping) this.stopping = null;
      },
      () => {
        this.shutdownFailed = true;
        if (this.stopping === stopping) this.stopping = null;
      },
    );
    return stopping;
  }

  private async stopRunner(
    runner: ServiceRunner,
    startOperation: DownloaderStartOperation | null,
    closeFailed: boolean,
    closeError: unknown,
    discoveryStop: Promise<void>,
  ) {
    if (startOperation) {
      try {
        await startOperation.promise;
      } catch {
        // ServiceRunner.start already cleans up its own failed start.
      }
    }

    let runnerStopFailed = false;
    let runnerStopError: unknown;
    if (!startOperation || startOperation.started) {
      try {
        await runner.stop();
      } catch (error) {
        runnerStopFailed = true;
        runnerStopError = error;
      }
    }

    let discoveryStopFailed = false;
    let discoveryStopError: unknown;
    try {
      await discoveryStop;
    } catch (error) {
      discoveryStopFailed = true;
      discoveryStopError = error;
    }

    if (runnerStopFailed) throw runnerStopError;
    if (discoveryStopFailed) throw discoveryStopError;
    if (closeFailed) throw closeError;
  }

  getClient(): CoreClient {
    if (!this.client) {
      throw new Error("DownloaderServer not started");
    }
    return this.client;
  }

  async requestDownloadModules(
    request: DownloadModuleRequest,
  ): Promise<DownloadModuleStatus> {
    if (!this.serverUrl || !this.bridgeToken)
      throw new Error("MediaGo Core is unavailable");
    const modulePath = downloadModulePath(request.action, request.moduleId);
    const response = await fetch(`${this.serverUrl}/api/bridge${modulePath}`, {
      method: request.action === "status" ? "GET" : "POST",
      headers: {
        Authorization: `Bearer ${this.bridgeToken}`,
        "Content-Type": "application/json",
      },
      body:
        request.action === "install"
          ? JSON.stringify({ version: request.version })
          : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(35_000),
    });
    if (response.status === 404) throw new Error("MODULES_UNSUPPORTED");
    const envelope = (await response
      .json()
      .catch(() => null)) as ApiResponse<DownloadModuleStatus> | null;
    if (!response.ok)
      throw new Error(envelope?.message || `HTTP ${response.status}`);
    if (!envelope?.success || !Array.isArray(envelope.data?.modules))
      throw new Error("MODULES_UNSUPPORTED");
    return envelope.data;
  }

  async getURL() {
    return this.serverUrl;
  }

  private startPolling() {
    this.pollingEpoch += 1;
    if (this.pollingTimer) return;
    this.pollingTimer = setInterval(() => {
      if (!this.client || this.pollingInFlight) return;
      this.pollingInFlight = true;

      void this.client
        .listTasks()
        .then(({ data }) => {
          const tasks: DownloadProgress[] = data.tasks
            .filter((task) => task.status === DownloadStatus.Downloading)
            .map((task) => ({
              id: Number(task.id),
              type: task.type,
              percent: String(task.percent ?? 0),
              speed: task.speed || "",
              isLive: task.isLive || false,
              startedAt: task.startedAt,
              status: task.status,
            }));

          if (tasks.length > 0) {
            this.emit("download-progress", tasks);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          this.pollingInFlight = false;
        });
    }, 1000);
  }

  private stopPolling() {
    if (this.pollingTimer) {
      clearInterval(this.pollingTimer);
      this.pollingTimer = null;
    }
  }

  private async stopPollingIfIdle() {
    if (!this.client) return;
    const epoch = this.pollingEpoch;
    try {
      const { data } = await this.client.listTasks();
      if (epoch !== this.pollingEpoch) return;
      const hasActive = data.tasks.some(
        (task) => task.status === DownloadStatus.Downloading,
      );
      if (!hasActive) {
        this.stopPolling();
      }
    } catch {
      // ignore
    }
  }
}
