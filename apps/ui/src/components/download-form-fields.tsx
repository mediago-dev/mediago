import { DownloadType } from "@mediago/common";
import { ChevronDown } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
  useRef,
} from "react";
import { Controller, type UseFormReturn, useWatch } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";

import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { isWeb } from "@/environment";
import { usePlatform } from "@/hooks/use-platform";
import { downloadFormSelector, useConfigStore } from "@/store/config";
import {
  SMART_DOWNLOAD_TYPE,
  type DownloadFormItem,
  type DownloadFormType,
} from "@/store/download-dialog";
import { cn } from "@/utils";
import { BatchDownloadField } from "./batch-download-field";
import { DownloadProxyFields } from "./download-network-fields";
import { resolveDownloadUrl } from "./download-form-logic";

const DOWNLOAD_TYPE_OPTIONS = [
  { value: SMART_DOWNLOAD_TYPE, labelKey: "smartDownload" },
  { value: DownloadType.m3u8, labelKey: "streamMedia" },
  { value: DownloadType.bilibili, labelKey: "bilibiliMedia" },
  { value: DownloadType.youtube, labelKey: "youtubeMedia" },
  { value: DownloadType.direct, labelKey: "direct" },
  { value: DownloadType.mediago, labelKey: "mediagoMedia" },
] as const;

interface FormRowProps {
  children: ReactNode;
  error?: string;
  errorId?: string;
  htmlFor: string;
  label: ReactNode;
  required?: boolean;
}

function FormRow({
  children,
  error,
  errorId,
  htmlFor,
  label,
  required,
}: FormRowProps) {
  return (
    <div className="grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-start sm:gap-x-4 sm:gap-y-0">
      <label
        htmlFor={htmlFor}
        className="flex min-h-8 items-center text-sm font-medium"
      >
        {label}
        {required ? (
          <span aria-hidden="true" className="ml-1 text-destructive">
            *
          </span>
        ) : null}
      </label>
      <div className="min-w-0 space-y-2">
        {children}
        {error ? (
          <p id={errorId} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

interface DownloadFormFieldsProps {
  advancedOpen: boolean;
  form: UseFormReturn<DownloadFormItem>;
  formId: string;
  isEdit: boolean;
  onAdvancedOpenChange: (open: boolean) => void;
  onShowTextMenu: () => void;
  videoFolders: string[];
}

export function DownloadFormFields({
  advancedOpen,
  form,
  formId,
  isEdit,
  onAdvancedOpenChange,
  onShowTextMenu,
  videoFolders,
}: DownloadFormFieldsProps) {
  const { t } = useTranslation();
  const { app } = usePlatform();
  const pasteRequest = useRef(0);
  const { setLastDownloadTypes, setLastIsBatch } = useConfigStore(
    useShallow(downloadFormSelector),
  );
  const isBatch = useWatch({ control: form.control, name: "batch" });
  const selectedType = useWatch({ control: form.control, name: "type" });

  function cancelPendingPaste() {
    pasteRequest.current++;
  }

  function pasteVideoLink(event: ClipboardEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    if (input.selectionStart !== 0 || input.selectionEnd !== input.value.length)
      return;
    const text = event.clipboardData.getData("text/plain");
    const url = resolveDownloadUrl(text);
    if (!url || url === text) return;

    event.preventDefault();
    if (!document.execCommand("insertText", false, url)) {
      form.setValue("url", url, { shouldDirty: true, shouldValidate: true });
    }
  }

  async function pasteIfEmpty(event: MouseEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    if (!event.isTrusted || input.value !== "" || !navigator.clipboard) return;

    const request = ++pasteRequest.current;
    const text = await navigator.clipboard.readText().catch(() => "");
    if (
      text &&
      request === pasteRequest.current &&
      document.hasFocus() &&
      document.activeElement === input &&
      input.value === ""
    ) {
      // Insert in this turn to keep the focus check and Chromium's undoable edit together.
      const value =
        input.name === "url" ? (resolveDownloadUrl(text) ?? text) : text;
      document.execCommand("insertText", false, value);
    }
  }

  const pasteHandlers =
    !isWeb && !isEdit
      ? {
          onDoubleClick: pasteIfEmpty,
          onBlurCapture: cancelPendingPaste,
          onInputCapture: cancelPendingPaste,
        }
      : undefined;

  return (
    <>
      {!isEdit ? (
        <FormRow htmlFor={`${formId}-single-mode`} label={t("downloadMode")}>
          <Controller
            control={form.control}
            name="batch"
            render={({ field }) => {
              const batchMode = Boolean(field.value);
              const selectMode = (nextBatchMode: boolean) => {
                field.onChange(nextBatchMode);
                setLastIsBatch(nextBatchMode);
              };

              return (
                <div
                  role="group"
                  aria-label={t("downloadMode")}
                  className="grid grid-cols-2 rounded-md bg-surface-subtle p-1"
                >
                  <button
                    id={`${formId}-single-mode`}
                    type="button"
                    aria-pressed={!batchMode}
                    onClick={() => selectMode(false)}
                    className={cn(
                      "h-[30px] rounded-sm px-2.5 text-sm font-medium text-muted-foreground outline-none transition-[background-color,color,box-shadow] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/15",
                      !batchMode &&
                        "bg-surface-raised text-foreground shadow-sm",
                    )}
                  >
                    {t("singleDownload")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={batchMode}
                    onClick={() => selectMode(true)}
                    className={cn(
                      "h-[30px] rounded-sm px-2.5 text-sm font-medium text-muted-foreground outline-none transition-[background-color,color,box-shadow] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/15",
                      batchMode &&
                        "bg-surface-raised text-foreground shadow-sm",
                    )}
                  >
                    {t("batchDownload")}
                  </button>
                </div>
              );
            }}
          />
        </FormRow>
      ) : null}

      <FormRow
        errorId={`${formId}-type-error`}
        htmlFor={`${formId}-type`}
        label={t("videoType")}
        required
        error={form.formState.errors.type?.message}
      >
        <Controller
          control={form.control}
          name="type"
          rules={{ required: t("pleaseSelectVideoType") }}
          render={({ field }) => (
            <Select
              items={DOWNLOAD_TYPE_OPTIONS.map((option) => ({
                value: option.value,
                label: t(option.labelKey),
              }))}
              value={field.value}
              disabled={isEdit}
              onValueChange={(value) => {
                const type = value as DownloadFormType;
                if (
                  type === DownloadType.bilibili &&
                  form.getValues("proxyMode") === "direct"
                ) {
                  form.setValue("proxyMode", "inherit");
                }
                field.onChange(type);
                setLastDownloadTypes(type);
              }}
            >
              <SelectTrigger
                id={`${formId}-type`}
                className="w-full"
                aria-invalid={Boolean(form.formState.errors.type)}
                aria-describedby={
                  form.formState.errors.type
                    ? `${formId}-type-error`
                    : undefined
                }
              >
                <SelectValue placeholder={t("pleaseSelectVideoType")} />
              </SelectTrigger>
              <SelectContent>
                {DOWNLOAD_TYPE_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {t(option.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        />
      </FormRow>

      {isBatch && !isEdit ? (
        <FormRow
          errorId={`${formId}-batch-list-error`}
          htmlFor={`${formId}-batch-list`}
          label={t("videoLink")}
          required
          error={form.formState.errors.batchList?.message}
        >
          <BatchDownloadField
            form={form}
            formId={formId}
            onShowTextMenu={onShowTextMenu}
          />
        </FormRow>
      ) : null}

      {!isBatch || isEdit ? (
        <FormRow
          errorId={`${formId}-url-error`}
          htmlFor={`${formId}-url`}
          label={t("videoLink")}
          required
          error={form.formState.errors.url?.message}
        >
          <Input
            id={`${formId}-url`}
            placeholder={t("pleaseEnterOnlineVideoUrlOrDragM3U8Here")}
            onContextMenu={onShowTextMenu}
            onPaste={pasteVideoLink}
            {...pasteHandlers}
            aria-invalid={Boolean(form.formState.errors.url)}
            aria-describedby={
              form.formState.errors.url ? `${formId}-url-error` : undefined
            }
            {...form.register("url", {
              onBlur: () => {
                const value = form.getValues("url") ?? "";
                const url = resolveDownloadUrl(value);
                if (url && url !== value)
                  form.setValue("url", url, { shouldDirty: true });
              },
              validate: (value) => {
                if (isBatch && !isEdit) return true;
                if (!value?.trim()) return t("pleaseEnterOnlineVideoUrl");
                return resolveDownloadUrl(value)
                  ? true
                  : t("pleaseEnterCorrectVideoLink");
              },
            })}
            onDragOver={(event: DragEvent<HTMLInputElement>) => {
              if (!isWeb) event.preventDefault();
            }}
            onDrop={async (event: DragEvent<HTMLInputElement>) => {
              if (isWeb) return;
              const file = event.dataTransfer.files[0];
              if (!file) return;
              event.preventDefault();
              const filePath = await app.getPathForFile(file).catch(() => "");
              if (!filePath) return;
              const normalized = filePath.replace(/\\/g, "/");
              const encoded = normalized
                .split("/")
                .map((segment, index) =>
                  index === 0 && /^[a-zA-Z]:$/.test(segment)
                    ? segment
                    : encodeURIComponent(segment),
                )
                .join("/");
              const fileUrl = encoded.startsWith("/")
                ? `file://${encoded}`
                : `file:///${encoded}`;
              form.setValue("url", fileUrl, {
                shouldDirty: true,
                shouldValidate: true,
              });
            }}
          />
        </FormRow>
      ) : null}

      {!isBatch ? (
        <FormRow
          errorId={`${formId}-name-error`}
          htmlFor={`${formId}-name`}
          label={t("videoName")}
          required={
            selectedType !== DownloadType.bilibili &&
            selectedType !== SMART_DOWNLOAD_TYPE
          }
          error={form.formState.errors.name?.message}
        >
          <Input
            id={`${formId}-name`}
            placeholder={t("pleaseEnterVideoName")}
            onContextMenu={onShowTextMenu}
            {...pasteHandlers}
            aria-invalid={Boolean(form.formState.errors.name)}
            aria-describedby={
              form.formState.errors.name ? `${formId}-name-error` : undefined
            }
            {...form.register("name", {
              validate: (value) =>
                isBatch ||
                selectedType === DownloadType.bilibili ||
                selectedType === SMART_DOWNLOAD_TYPE ||
                value?.trim()
                  ? true
                  : t("pleaseEnterCorrectFormInfo"),
            })}
          />
        </FormRow>
      ) : null}

      <details
        open={advancedOpen}
        onToggle={(event) => onAdvancedOpenChange(event.currentTarget.open)}
        className="group border-t border-border/70 pt-1"
      >
        <summary className="flex h-8 cursor-pointer list-none items-center justify-between rounded-md px-1 text-sm font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/15 [&::-webkit-details-marker]:hidden">
          <span>{t("moreSettings")}</span>
          <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-4 pt-3">
          <DownloadProxyFields form={form} formId={formId} />
          {!isBatch ? (
            <FormRow htmlFor={`${formId}-folder`} label={t("folder")}>
              <Input
                id={`${formId}-folder`}
                list={`${formId}-folder-options`}
                placeholder={t("pleaseInputVideoFolder")}
                {...form.register("folder")}
              />
              <datalist id={`${formId}-folder-options`}>
                {videoFolders.map((folder) => (
                  <option key={folder} value={folder} />
                ))}
              </datalist>
            </FormRow>
          ) : null}

          {selectedType === DownloadType.m3u8 ||
          selectedType === DownloadType.mediago ||
          selectedType === SMART_DOWNLOAD_TYPE ||
          isBatch ? (
            <FormRow
              htmlFor={`${formId}-headers`}
              label={t("additionalHeaders")}
            >
              <Textarea
                id={`${formId}-headers`}
                rows={4}
                placeholder="Origin: https://example.com"
                onContextMenu={onShowTextMenu}
                aria-describedby={`${formId}-headers-help`}
                {...form.register("headers")}
              />
              <p
                id={`${formId}-headers-help`}
                className="text-xs leading-relaxed text-muted-foreground"
              >
                {t("additionalHeadersHelp")}
              </p>
            </FormRow>
          ) : null}
        </div>
      </details>
    </>
  );
}
