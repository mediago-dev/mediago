import {
  DownloadStatus,
  type DownloadCreatedEvent,
  type DownloadEvent,
  type DownloadFailedEvent,
  type DownloadProgress,
  type DownloadStoppedEvent,
  type DownloadSuccessEvent,
  type DownloadTaskResponse,
} from "@mediago/common";
import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "@/components/ui/toast";
import { useSWRConfig } from "swr";
import { onDownloadEvent } from "@/api/events";
import { useDownloadStore } from "@/store/download";
import {
  handleDownloadFailure,
  type DownloadFailureCollaborators,
} from "./download-failure-handler";

const DOWNLOAD_EVENT_SIDE_EFFECT_WARNING = "Download event side effect failed";

type DownloadEventCallback = (_event: null, data: DownloadEvent) => void;

export type DownloadEventSubscriber = (
  callback: DownloadEventCallback,
) => () => void;

export interface DownloadEventCollaborators {
  translate: DownloadFailureCollaborators["translate"];
  notify: (message: string) => void;
  revalidateTasks: () => unknown;
  updateProgress: (progress: DownloadProgress[]) => unknown;
  clearTaskProgress?: (id: number) => void;
  protocolWarning: (message: string) => void;
}

const isStartEvent = (
  event: DownloadEvent,
): event is DownloadEvent<{ id: number }> => event.type === "start";
const isSuccessEvent = (event: DownloadEvent): event is DownloadSuccessEvent =>
  event.type === "success";
const isFailedEvent = (event: DownloadEvent): event is DownloadFailedEvent =>
  event.type === "failed";
const isStoppedEvent = (event: DownloadEvent): event is DownloadStoppedEvent =>
  event.type === "stopped";
const isCreatedEvent = (event: DownloadEvent): event is DownloadCreatedEvent =>
  event.type === "created";
const isProgressEvent = (
  event: DownloadEvent,
): event is DownloadEvent<DownloadProgress[]> => event.type === "progress";

function extractTaskId(data: unknown): number | undefined {
  if (!data || typeof data !== "object" || !("id" in data)) return undefined;
  const id = Number((data as { id: unknown }).id);
  return Number.isFinite(id) ? id : undefined;
}

function runDownloadEventSideEffect(
  effect: () => unknown,
  protocolWarning: (message: string) => void,
) {
  try {
    Promise.resolve(effect()).catch(() => {
      protocolWarning(DOWNLOAD_EVENT_SIDE_EFFECT_WARNING);
    });
  } catch {
    protocolWarning(DOWNLOAD_EVENT_SIDE_EFFECT_WARNING);
  }
}

function handleDownloadEvent(
  event: DownloadEvent,
  collaborators: DownloadEventCollaborators,
) {
  if (isFailedEvent(event)) {
    const taskId = extractTaskId(event.data);
    if (taskId !== undefined) collaborators.clearTaskProgress?.(taskId);
    handleDownloadFailure(event, {
      translate: collaborators.translate,
      notify: collaborators.notify,
      revalidate: collaborators.revalidateTasks,
      protocolWarning: collaborators.protocolWarning,
    });
    return;
  }

  if (
    isStartEvent(event) ||
    isSuccessEvent(event) ||
    isStoppedEvent(event) ||
    isCreatedEvent(event)
  ) {
    if (!isCreatedEvent(event)) {
      const taskId = extractTaskId(event.data);
      if (taskId !== undefined) collaborators.clearTaskProgress?.(taskId);
    }
    runDownloadEventSideEffect(
      collaborators.revalidateTasks,
      collaborators.protocolWarning,
    );
    return;
  }

  if (isProgressEvent(event)) {
    runDownloadEventSideEffect(
      () => collaborators.updateProgress(event.data),
      collaborators.protocolWarning,
    );
  }
}

export function registerDownloadEventSubscription(
  subscribe: DownloadEventSubscriber,
  collaborators: DownloadEventCollaborators,
): () => void {
  return subscribe((_event, data) => {
    handleDownloadEvent(data, collaborators);
  });
}

function isDownloadTasksCacheKey(key: unknown): boolean {
  return (
    typeof key === "object" &&
    key !== null &&
    "key" in key &&
    key.key === "api/tasks/local"
  );
}

export function applyProgressToTaskCache(
  current: DownloadTaskResponse | undefined,
  progress: DownloadProgress[],
): DownloadTaskResponse | undefined {
  if (!current) return current;

  const progressById = new Map(progress.map((item) => [item.id, item]));
  let changed = false;
  const list = current.list.map((item) => {
    const progressItem = progressById.get(item.id);
    if (!progressItem) return item;
    const status = DownloadStatus.Downloading;
    const isLive = item.isLive === true || progressItem.isLive;
    if (item.status === status && item.isLive === isLive) return item;
    changed = true;
    return { ...item, status, isLive };
  });

  return changed ? { ...current, list } : current;
}

function logDownloadEventWarning(message: string) {
  // The UI has no logger facade; warnings remain fixed and payload-free.
  // eslint-disable-next-line no-console
  console.warn(message);
}

export function useDownloadEvents() {
  const { t } = useTranslation();
  const { mutate } = useSWRConfig();
  const setEvents = useDownloadStore((state) => state.setEvents);
  const removeEvent = useDownloadStore((state) => state.removeEvent);
  const revalidateTasks = useCallback(
    () => mutate(isDownloadTasksCacheKey),
    [mutate],
  );
  const updateProgress = useCallback(
    (progress: DownloadProgress[]) => {
      setEvents(
        progress.map((item) => ({
          percent: item.percent,
          speed: item.speed,
          id: item.id,
          isLive: item.isLive,
          startedAt: item.startedAt,
        })),
      );
      return mutate<DownloadTaskResponse>(
        isDownloadTasksCacheKey,
        (current) => applyProgressToTaskCache(current, progress),
        { revalidate: false },
      );
    },
    [mutate, setEvents],
  );

  useEffect(
    () =>
      registerDownloadEventSubscription(onDownloadEvent, {
        translate: (key, options) => t(key, options),
        notify: (message) => toast.add({ title: message, type: "error" }),
        revalidateTasks,
        updateProgress,
        clearTaskProgress: removeEvent,
        protocolWarning: logDownloadEventWarning,
      }),
    [removeEvent, revalidateTasks, t, updateProgress],
  );
}
