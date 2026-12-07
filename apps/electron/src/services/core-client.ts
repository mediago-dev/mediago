import {
  ErrorEvent,
  EventSource,
  type EventListenerOrEventListenerObject,
  type FetchLike,
} from "eventsource";
import type {
  ApiResponse,
  AppStore,
  BridgeDiscoveryCancellation,
  BridgeDiscoveryCompleteParams,
  BridgeDiscoveryFailureParams,
  BridgeDiscoveryRequest,
  BridgeEventMap,
  ConfigChangedPayload,
  CoreTaskListResponse,
  DiscoveryRequestOptions,
  DownloadTaskWithFile,
  InspectSourcesParams,
  InspectSourcesResponse,
  TaskEventMap,
  TaskEventPayload,
  TaskFailedEventPayload,
} from "@mediago/common";

export interface TypedEventStream<TEventMap extends object> {
  on<K extends keyof TEventMap>(
    event: K,
    listener: (payload: TEventMap[K]) => void,
  ): this;
  off<K extends keyof TEventMap>(
    event: K,
    listener: (payload: TEventMap[K]) => void,
  ): this;
  close(): void;
}

class BaseEventStream<
  TEventMap extends object,
> implements TypedEventStream<TEventMap> {
  private readonly handlers = new Map<keyof TEventMap, Set<Function>>();
  private readonly sourceListeners: Array<{
    type: string;
    listener: EventListenerOrEventListenerObject;
  }> = [];

  constructor(protected readonly source: EventSource) {}

  on<K extends keyof TEventMap>(
    event: K,
    listener: (payload: TEventMap[K]) => void,
  ): this {
    let set = this.handlers.get(event);
    if (!set) {
      set = new Set();
      this.handlers.set(event, set);
    }
    set.add(listener);
    return this;
  }

  off<K extends keyof TEventMap>(
    event: K,
    listener: (payload: TEventMap[K]) => void,
  ): this {
    this.handlers.get(event)?.delete(listener);
    return this;
  }

  protected emit<K extends keyof TEventMap>(
    event: K,
    payload: TEventMap[K],
  ): void {
    for (const listener of this.handlers.get(event) ?? []) {
      (listener as (payload: TEventMap[K]) => void)(payload);
    }
  }

  protected register(
    type: string,
    listener: EventListenerOrEventListenerObject,
  ): void {
    this.source.addEventListener(type, listener);
    this.sourceListeners.push({ type, listener });
  }

  close(): void {
    for (const { type, listener } of this.sourceListeners) {
      this.source.removeEventListener(type, listener);
    }
    this.sourceListeners.length = 0;
    this.source.close();
    this.handlers.clear();
  }
}

class CoreTaskStream extends BaseEventStream<TaskEventMap> {
  constructor(source: EventSource) {
    super(source);
    this.register("open", ((event: Event) => {
      this.emit("open", event);
    }) as EventListenerOrEventListenerObject);
    this.register("error", ((event: ErrorEvent) => {
      this.emit("error", event);
    }) as EventListenerOrEventListenerObject);

    for (const eventName of [
      "download-start",
      "download-success",
      "download-stop",
    ] as const) {
      this.register(eventName, ((event: MessageEvent) => {
        const payload = safeJsonParse<TaskEventPayload>(event.data);
        if (payload) this.emit(eventName, payload);
      }) as EventListenerOrEventListenerObject);
    }

    this.register("download-failed", ((event: MessageEvent) => {
      const payload = safeJsonParse<TaskFailedEventPayload>(event.data);
      if (payload) this.emit("download-failed", payload);
    }) as EventListenerOrEventListenerObject);

    this.register("config-changed", ((event: MessageEvent) => {
      const payload = safeJsonParse<ConfigChangedPayload>(event.data);
      if (payload) this.emit("config-changed", payload);
    }) as EventListenerOrEventListenerObject);
  }
}

class BridgeEventStream extends BaseEventStream<BridgeEventMap> {
  constructor(source: EventSource) {
    super(source);
    this.register("open", ((event: Event) => {
      this.emit("open", event);
    }) as EventListenerOrEventListenerObject);
    this.register("error", ((event: Event) => {
      this.emit("error", event);
    }) as EventListenerOrEventListenerObject);
    this.register("discovery-requested", ((event: MessageEvent) => {
      const parsed = safeJsonParse<Record<string, unknown>>(event.data);
      if (
        parsed &&
        parsed.type === "discovery-requested" &&
        typeof parsed.discoveryId === "string" &&
        parsed.input &&
        typeof parsed.input === "object" &&
        typeof (parsed.input as Record<string, unknown>).url === "string"
      ) {
        this.emit(
          "discovery-requested",
          parsed as unknown as BridgeDiscoveryRequest,
        );
      }
    }) as EventListenerOrEventListenerObject);
    this.register("discovery-cancelled", ((event: MessageEvent) => {
      const parsed = safeJsonParse<Record<string, unknown>>(event.data);
      if (parsed && typeof parsed.discoveryId === "string") {
        this.emit("discovery-cancelled", {
          discoveryId: parsed.discoveryId,
        } satisfies BridgeDiscoveryCancellation);
      }
    }) as EventListenerOrEventListenerObject);
  }
}

export type TaskEventEmitter = TypedEventStream<TaskEventMap>;
export type BridgeEventEmitter = TypedEventStream<BridgeEventMap>;

/**
 * Slim internal HTTP + SSE client for Electron main process -> Go Core.
 */
export class CoreClient {
  private readonly baseURL: string;

  constructor(baseURL: string) {
    this.baseURL = baseURL.replace(/\/$/, "");
  }

  getConfig(): Promise<ApiResponse<AppStore>> {
    return this.request<AppStore>("GET", "/api/config");
  }

  setConfigKey(key: string, value: unknown): Promise<ApiResponse<unknown>> {
    return this.request("PUT", `/api/config/${encodeURIComponent(key)}`, {
      value,
    });
  }

  listTasks(): Promise<ApiResponse<CoreTaskListResponse>> {
    return this.request<CoreTaskListResponse>("GET", "/api/tasks");
  }

  getDownloadTask(id: number): Promise<ApiResponse<DownloadTaskWithFile>> {
    return this.request<DownloadTaskWithFile>("GET", `/api/downloads/${id}`);
  }

  inspectSources(
    params: InspectSourcesParams,
  ): Promise<ApiResponse<InspectSourcesResponse>> {
    return this.request<InspectSourcesResponse>(
      "POST",
      "/api/sources/inspect",
      params,
    );
  }

  streamEvents(): TaskEventEmitter {
    const source = new EventSource(`${this.baseURL}/api/events`);
    return new CoreTaskStream(source);
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<ApiResponse<T>> {
    const response = await fetch(`${this.baseURL}${path}`, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const payload = (await response
      .json()
      .catch(() => null)) as ApiResponse<T> | null;
    if (!response.ok) {
      throw new Error(
        payload?.message ||
          `Core API ${method} ${path} failed (${response.status})`,
      );
    }
    if (!payload) {
      throw new Error(`Core API ${method} ${path} returned empty response`);
    }
    return payload;
  }
}

/**
 * Authenticated Electron-only bridge client for browser discovery jobs.
 */
export class MediaGoBridgeClient {
  private readonly baseURL: string;
  private readonly token: string;
  private readonly requestTimeoutMs = 10_000;

  constructor(options: { baseURL: string; token: string }) {
    if (!options.token) {
      throw new Error("Electron bridge token is required");
    }
    this.baseURL = options.baseURL.replace(/\/$/, "");
    this.token = options.token;
  }

  connect(): BridgeEventEmitter {
    const authorizedFetch: FetchLike = async (url, init) => {
      return fetch(url, {
        ...init,
        headers: {
          ...init.headers,
          Authorization: `Bearer ${this.token}`,
        },
      }) as ReturnType<FetchLike>;
    };
    const source = new EventSource(`${this.baseURL}/api/bridge/events`, {
      fetch: authorizedFetch,
      maxBufferSize: 1 << 20,
    });
    return new BridgeEventStream(source);
  }

  markStarted(
    discoveryId: string,
    options: DiscoveryRequestOptions = {},
  ): Promise<void> {
    return this.request(discoveryId, "start", undefined, options);
  }

  complete(
    discoveryId: string,
    params: BridgeDiscoveryCompleteParams,
    options: DiscoveryRequestOptions = {},
  ): Promise<void> {
    return this.request(discoveryId, "complete", params, options);
  }

  fail(
    discoveryId: string,
    params: BridgeDiscoveryFailureParams,
    options: DiscoveryRequestOptions = {},
  ): Promise<void> {
    return this.request(discoveryId, "fail", params, options);
  }

  private async request(
    discoveryId: string,
    action: "start" | "complete" | "fail",
    body:
      | BridgeDiscoveryCompleteParams
      | BridgeDiscoveryFailureParams
      | undefined,
    options: DiscoveryRequestOptions,
  ): Promise<void> {
    const controller = new AbortController();
    const timeoutMs = Math.min(
      35_000,
      Math.max(1_000, options.timeoutMs ?? this.requestTimeoutMs),
    );
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const abort = () => controller.abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    if (options.signal?.aborted) controller.abort();

    try {
      const response = await fetch(
        `${this.baseURL}/api/bridge/discoveries/${encodeURIComponent(discoveryId)}/${action}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.token}`,
            "Content-Type": "application/json",
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        throw new Error(
          `Electron bridge request failed with HTTP ${response.status}`,
        );
      }
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
    }
  }
}

function safeJsonParse<T>(raw: unknown): T | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
