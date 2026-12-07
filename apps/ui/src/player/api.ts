import axios from "axios";

const API_BASE_URL = import.meta.env.DEV ? "http://127.0.0.1:9900" : "";

export interface VideoItem {
  id: number;
  url: string;
  title: string;
  mimeType: string;
}

function readPlayerApiKey(): string {
  try {
    const fromQuery = new URLSearchParams(window.location.search).get("token");
    if (fromQuery) return fromQuery;
  } catch {
    // ignore
  }
  try {
    const raw = window.localStorage.getItem("appstore-storage");
    if (!raw) return "";
    const parsed = JSON.parse(raw) as { state?: { apiKey?: unknown } };
    return typeof parsed?.state?.apiKey === "string" ? parsed.state.apiKey : "";
  } catch {
    return "";
  }
}

const playerHttp = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10_000,
});

playerHttp.interceptors.request.use((config) => {
  const apiKey = readPlayerApiKey();
  if (apiKey) {
    config.headers.set("X-API-Key", apiKey);
  }
  return config;
});

export function getVideoURL(url: string): string {
  const base = `${API_BASE_URL}${url}`;
  const apiKey = readPlayerApiKey();
  if (!apiKey) return base;
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}token=${encodeURIComponent(apiKey)}`;
}

export const getVideoListKey = "/api/v1/videos";

export async function getVideoList(): Promise<VideoItem[]> {
  const resp = await playerHttp.get<VideoItem[]>(getVideoListKey);
  return resp.data;
}

export async function getVideoById(
  id: number,
  signal?: AbortSignal,
): Promise<VideoItem> {
  const resp = await playerHttp.get<VideoItem>(`/api/v1/videos/${id}`, {
    signal,
  });
  return resp.data;
}
