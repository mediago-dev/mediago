import {
  DownloadType,
  extractFirstHttpUrl,
  matchDownloadType,
  type DownloadTask,
} from "@mediago/common";
import {
  SMART_DOWNLOAD_TYPE,
  type DownloadFormItem,
  type DownloadFormType,
} from "@/store/download-dialog";

const FILE_OR_MAGNET_URL_RE = /^(?:file:\/\/.+|magnet:\?.+)/i;

export function resolveDownloadUrl(value: string): string | undefined {
  const text = value.trim();
  return FILE_OR_MAGNET_URL_RE.test(text) ? text : extractFirstHttpUrl(text);
}

export const DEFAULT_DOWNLOAD_FORM_VALUES: DownloadFormItem = {
  downloadTarget: "local",
  proxyMode: "inherit",
  proxyUrl: "",
  batch: false,
  batchList: "",
  folder: "",
  headers: "",
  name: "",
  type: SMART_DOWNLOAD_TYPE,
  url: "",
};

type DownloadInput = Pick<DownloadTask, "url" | "name" | "folder"> & {
  batchLine?: string;
};

export interface BatchDownloadRow extends DownloadInput {
  batchLine: string;
  folder: string;
  line: number;
  valid: boolean;
}

export interface DownloadSourceInspection extends DownloadInput {
  mode: "smart" | "hls-only";
}

export function createDownloadFormValues(
  values: DownloadFormItem = {},
): DownloadFormItem {
  const merged = { ...DEFAULT_DOWNLOAD_FORM_VALUES, ...values };
  return {
    ...merged,
    downloadTarget:
      values.origin === "docker" ? "docker" : merged.downloadTarget,
    // Xiaohongshu remains an internal compatibility type, but the form has a
    // single user-facing yt-dlp option. The concrete type is restored from the
    // submitted URL by resolveDownloadTaskType.
    type:
      merged.type === DownloadType.xiaohongshu
        ? DownloadType.youtube
        : merged.type,
  };
}

function resolveDownloadTaskType(
  selectedType: DownloadFormType,
  url: string,
): DownloadType | undefined {
  if (selectedType === SMART_DOWNLOAD_TYPE) return matchDownloadType(url);
  if (
    selectedType !== DownloadType.youtube &&
    selectedType !== DownloadType.xiaohongshu
  ) {
    return selectedType;
  }
  return matchDownloadType(url) === DownloadType.xiaohongshu
    ? DownloadType.xiaohongshu
    : DownloadType.youtube;
}

// The hidden id input registers with `valueAsNumber`, so react-hook-form turns
// its empty DOM value into NaN. Treat NaN/undefined as "no task id" so the
// overlay dialog (new task, `isEdit` layout) falls back to task creation
// instead of PUT /api/downloads/NaN ("invalid id").
export function resolveEditTaskId(id: number | undefined): number | undefined {
  return typeof id === "number" && Number.isFinite(id) ? id : undefined;
}

export function parseBatchDownloadRows(text: string): BatchDownloadRow[] {
  return text
    .split(/\r?\n/)
    .map((value, index) => ({ value: value.trim(), line: index + 1 }))
    .filter(({ value }) => value.length > 0)
    .map(({ line, value }) => {
      if (value.includes("\t")) {
        const [rawSource = "", rawName = "", rawFolder = ""] = value
          .split(/\t+/)
          .map((part) => part.trim());
        const url = resolveDownloadUrl(rawSource);
        if (url) {
          return {
            batchLine: value,
            line,
            url,
            name: rawName,
            folder: rawFolder,
            valid: true,
          };
        }
      }

      const firstSpace = value.search(/\s/);
      const source = firstSpace === -1 ? value : value.slice(0, firstSpace);
      const rest = firstSpace === -1 ? "" : value.slice(firstSpace).trim();
      const fileOrMagnet = FILE_OR_MAGNET_URL_RE.test(source);
      if (fileOrMagnet || /^https?\\?:\/\//i.test(source)) {
        const url = resolveDownloadUrl(source);
        if (url) {
          let name = "";
          let folder = "";
          const quotedMatch = /^"([^"]+)"(?:\s+(.+))?$/.exec(rest);
          if (quotedMatch) {
            name = quotedMatch[1].trim();
            folder = (quotedMatch[2] ?? "").trim();
          } else if (rest) {
            const parts = rest.split(/\s+/);
            if (parts.length === 1) {
              name = parts[0];
            } else if (parts.length === 2) {
              [name, folder] = parts;
            } else {
              name = rest;
            }
          }
          return { batchLine: value, line, url, name, folder, valid: true };
        }
      }

      const url = fileOrMagnet ? undefined : extractFirstHttpUrl(value);
      return {
        batchLine: value,
        line,
        url: url ?? source,
        name: "",
        folder: "",
        valid: Boolean(url),
      };
    });
}

export function planDownloadSubmission(
  values: DownloadFormItem,
  target: "local" | "docker",
  isEdit: boolean,
  hlsValidationFailed = false,
) {
  const proxy =
    target === "docker"
      ? {}
      : {
          proxyMode: values.proxyMode ?? "inherit",
          proxyUrl:
            values.proxyMode === "custom" ? values.proxyUrl?.trim() : "",
        };
  const selectedType = values.type ?? SMART_DOWNLOAD_TYPE;
  const validateHls = selectedType === DownloadType.m3u8 && !values.batch;
  const inputs: DownloadInput[] = values.batch
    ? parseBatchDownloadRows(values.batchList ?? "")
    : [
        {
          url: resolveDownloadUrl(values.url ?? "") ?? "",
          name: values.name ?? "",
          folder: values.folder,
        },
      ];
  const tasks: Omit<DownloadTask, "id">[] = [];
  const inspections: DownloadSourceInspection[] = [];
  for (const { url, name, folder, batchLine } of inputs) {
    const type = resolveDownloadTaskType(selectedType, url);
    // A failed explicit HLS check takes precedence over the filename when
    // the user switches to smart download from the validation dialog.
    const needsDiscovery =
      !type || (hlsValidationFailed && type === DownloadType.m3u8);
    if (
      !isEdit &&
      /^https?:\/\//i.test(url.trim()) &&
      (needsDiscovery || validateHls)
    ) {
      inspections.push({
        url,
        name,
        folder,
        batchLine,
        mode: validateHls ? "hls-only" : "smart",
      });
    } else {
      tasks.push({
        ...proxy,
        url,
        name,
        folder: values.batch ? folder || undefined : folder,
        headers: values.batch ? values.headers || undefined : values.headers,
        type: type ?? DownloadType.direct,
      });
    }
  }
  return { tasks, inspections };
}
