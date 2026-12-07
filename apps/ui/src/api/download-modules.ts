import {
  downloadModulePath,
  type DownloadModuleRequest,
  type DownloadModuleStatus,
} from "@mediago/common";
import axios from "axios";
import { http } from "@/utils/http";

export async function requestDownloadModulesViaHttp(
  request: DownloadModuleRequest,
): Promise<DownloadModuleStatus> {
  const path = "/api" + downloadModulePath(request.action, request.moduleId);
  let status: DownloadModuleStatus;
  try {
    status =
      request.action === "status"
        ? await http.get(path)
        : await http.post(
            path,
            request.action === "install" ? { version: request.version } : {},
          );
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) {
      throw Object.assign(new Error("MODULES_UNSUPPORTED"), { cause: error });
    }
    throw error;
  }
  if (!Array.isArray(status?.modules)) {
    throw new Error("MODULES_UNSUPPORTED");
  }
  return status;
}
