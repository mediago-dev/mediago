const moduleIds = [
  "yt-dlp",
  "N_m3u8DL-RE",
  "BBDown",
  "aria2",
  "deno",
  "ffmpeg",
  "mediago",
] as const;
export type DownloadModuleId = (typeof moduleIds)[number];
export type DownloadModuleRequest = {
  moduleId?: DownloadModuleId;
} & (
  | { action: "status" | "check" | "restore" | "update" }
  | { action: "install"; version: string }
);

export interface DownloadModule {
  id: DownloadModuleId;
  version: string;
  packageVersion?: string;
  source: "bundled" | "manual";
  canUpdate: boolean;
  canRestore?: boolean;
  /** A check includes the module's managed runtime on this server. */
  checksDependencies?: boolean;
  updateResult?: "updated" | "current" | "partial" | "checkFailed";
  latestVersion?: string;
  updateAvailable: boolean;
  phase: "idle" | "checking" | "installing" | "error";
  progress: number;
  error?: string;
  /** Earliest retry time for a GitHub rate limit, in Unix milliseconds. */
  retryAt?: number;
  availability?: "unsupported";
}

export interface DownloadModuleStatus {
  modules: DownloadModule[];
}

export function downloadModulePath(
  action: DownloadModuleRequest["action"],
  moduleId: DownloadModuleId = "yt-dlp",
): string {
  switch (action) {
    case "status":
      return "/modules";
    case "update":
      if (moduleId !== "yt-dlp")
        throw new Error("Unknown download module operation");
      return "/modules/yt-dlp/update";
    case "check":
    case "install":
    case "restore":
      if (!moduleIds.includes(moduleId))
        throw new Error("Unknown download module");
      return `/modules/${moduleId}/${action}`;
    default:
      throw new Error("Unknown download module operation");
  }
}
