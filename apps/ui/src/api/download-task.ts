import type {
  DownloadTask,
  DownloadTaskPagination,
  DownloadTaskResponse,
  Video,
} from "@mediago/common";
import { useAppStore } from "@/store/app";
import { http } from "@/utils";

const DOWNLOAD_TASKS_ENDPOINT = "/api/downloads";

export const getDownloadTasks = (
  p: DownloadTaskPagination,
): Promise<DownloadTaskResponse> => {
  const { local } = useAppStore.getState();
  return http.get(DOWNLOAD_TASKS_ENDPOINT, {
    params: {
      current: p.current,
      pageSize: p.pageSize,
      filter: p.filter,
      localPath: local,
    },
  });
};

export const createDownloadTasks = (
  tasks: Omit<DownloadTask, "id">[],
  startDownload?: boolean,
): Promise<Video[]> =>
  http.post(DOWNLOAD_TASKS_ENDPOINT, { tasks, startDownload });

export const startDownload = (id: number): Promise<void> => {
  const { local, deleteSegments } = useAppStore.getState();
  return http.post(`${DOWNLOAD_TASKS_ENDPOINT}/${id}/start`, {
    localPath: local,
    deleteSegments,
  });
};

export const stopDownload = (id: number): Promise<void> =>
  http.post(`${DOWNLOAD_TASKS_ENDPOINT}/${id}/stop`);

export const deleteDownloadTask = (id: number): Promise<void> =>
  http.delete(`${DOWNLOAD_TASKS_ENDPOINT}/${id}`);

export const editDownloadTask = (
  id: number,
  data: Partial<DownloadTask>,
): Promise<Video> => http.put(`${DOWNLOAD_TASKS_ENDPOINT}/${id}`, data);

export const getDownloadLog = (
  id: number,
): Promise<{ id: number; log: string }> =>
  http.get(`${DOWNLOAD_TASKS_ENDPOINT}/${id}/logs`);

export const getDownloadFolders = (): Promise<string[]> =>
  http.get(`${DOWNLOAD_TASKS_ENDPOINT}/folders`);

export const exportDownloadList = (): Promise<string> =>
  http.get(`${DOWNLOAD_TASKS_ENDPOINT}/export`);
