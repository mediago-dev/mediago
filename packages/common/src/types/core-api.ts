import type { DownloadStatus, DownloadType, HLSVariantInfo } from "./index";

export interface ApiResponse<T> {
  success: boolean;
  code: number;
  message: string;
  data: T;
}

export interface CoreTask {
  id: string;
  type: DownloadType;
  url: string;
  name: string;
  outputPath?: string;
  artifactPaths?: string[];
  status: DownloadStatus;
  percent?: number;
  speed?: string;
  isLive?: boolean;
  startedAt?: string;
  error?: string;
}

export interface CoreTaskListResponse {
  tasks: CoreTask[];
  total: number;
}

export interface InspectSourceInput {
  proxyMode?: "inherit" | "direct" | "custom";
  proxyUrl?: string;
  id: string;
  url: string;
  headers?: string[];
}

export type HLSVariantInspection = HLSVariantInfo;

export interface SourceInspection {
  id: string;
  url: string;
  playlistType: "master" | "media" | "unknown";
  maxQuality?: string;
  variants: HLSVariantInfo[];
  errorCode?: "invalid_url" | "not_hls" | "fetch_failed" | "response_too_large";
  error?: string;
}

export interface InspectSourcesParams {
  sources: InspectSourceInput[];
}

export interface InspectSourcesResponse {
  sources: SourceInspection[];
}

export type DiscoveryMode = "auto" | "browser" | "inspect";

export type DiscoveryStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface CreateDiscoveryParams {
  url: string;
  mode?: DiscoveryMode;
  timeoutMs?: number;
  useSessionCookies?: boolean;
}

export type CreateDiscoveryInput = CreateDiscoveryParams;

export type DiscoverySourceType =
  | "m3u8"
  | "bilibili"
  | "direct"
  | "mediago"
  | "youtube"
  | "xiaohongshu";

export interface DiscoverySource {
  id: string;
  url: string;
  pageUrl: string;
  title: string;
  type: DiscoverySourceType;
  playlistType?: "master" | "media" | "unknown";
  maxQuality?: string;
  variants?: HLSVariantInfo[];
  detectedAt: string;
}

export interface DiscoveryJob {
  id: string;
  input: CreateDiscoveryParams;
  status: DiscoveryStatus;
  sources: DiscoverySource[];
  partial: boolean;
  errorCode?: string;
  error?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  expiresAt: string;
}

export interface DiscoveryExecutorStatus {
  available: boolean;
  activeDiscoveryId?: string;
  queued: number;
}

export interface DiscoveryRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface CreateDiscoveryDownloadsParams {
  proxyMode?: "inherit" | "direct" | "custom";
  proxyUrl?: string;
  sourceIds: string[];
  folder?: string;
  names?: Record<string, string>;
  variantUrls?: Record<string, string>;
  startDownload?: boolean;
}

export interface BridgeDiscoverySource extends DiscoverySource {
  headers?: string[];
}

export interface BridgeDiscoveryRequest {
  type: "discovery-requested";
  discoveryId: string;
  input: Required<
    Pick<
      CreateDiscoveryParams,
      "url" | "mode" | "timeoutMs" | "useSessionCookies"
    >
  >;
}

export interface BridgeDiscoveryCancellation {
  type?: "discovery-cancelled";
  discoveryId: string;
}

export interface BridgeDiscoveryCompleteParams {
  sources: BridgeDiscoverySource[];
  partial: boolean;
}

export interface BridgeDiscoveryFailureParams {
  errorCode: string;
  error: string;
  sources?: BridgeDiscoverySource[];
  partial?: boolean;
}

export interface TaskEventPayload {
  id: string;
}

export interface TaskFailedEventPayload {
  id: string;
  error: string;
  errorCode?:
    | "dependency_missing"
    | "download_failed"
    | "douyin_session_required"
    | "douyin_details_unavailable";
  dependency?: string;
}

export interface ConfigChangedPayload {
  key: string;
  value: unknown;
}

export interface TaskEventMap {
  "download-start": TaskEventPayload;
  "download-success": TaskEventPayload;
  "download-failed": TaskFailedEventPayload;
  "download-stop": TaskEventPayload;
  "config-changed": ConfigChangedPayload;
  open: Event;
  error: Event;
}

export interface BridgeEventMap {
  "discovery-requested": BridgeDiscoveryRequest;
  "discovery-cancelled": BridgeDiscoveryCancellation;
  open: Event;
  error: Event;
}
