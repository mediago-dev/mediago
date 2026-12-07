import {
  type DownloadModule,
  type DownloadModuleId,
  type DownloadModuleStatus,
} from "@mediago/common";
import type { TFunction } from "i18next";
import { Check, RefreshCw, Undo2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import {
  InfoTip,
  InfoTipContent,
  InfoTipTrigger,
} from "@/components/ui/info-tip";
import { Progress } from "@/components/ui/progress";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { usePlatform } from "@/hooks/use-platform";
import { cn } from "@/utils";
import { legacyYtDlpStatus, manageLegacyYtDlp } from "./legacy-yt-dlp";
import { SettingCard } from "./setting-fields";

type ModuleAction =
  | { action: "check" | "restore" | "update" }
  | { action: "install"; version: string };

type ModuleRequestState = {
  pending?: ModuleAction["action"];
  error?: string;
};

// Earlier Core versions only send this text for GitHub rate limits.
const GITHUB_RATE_LIMIT_MESSAGE = "GitHub release request limit reached";

function isBusy(module: DownloadModule) {
  return module.phase === "checking" || module.phase === "installing";
}

function describeError(reason: unknown, t: TFunction) {
  const detail = reason instanceof Error ? reason.message : String(reason);
  if (detail.includes("MODULES_UNSUPPORTED")) return t("moduleServerUpgrade");
  if (detail.includes("MODULE_UPDATE_FAILED")) return t("moduleUpdateFailed");
  if (detail.includes(GITHUB_RATE_LIMIT_MESSAGE)) return t("moduleRateLimited");
  return detail;
}

function DownloadModuleRow({
  module,
  request,
  run,
}: {
  module: DownloadModule;
  request?: ModuleRequestState;
  run: (action: ModuleAction) => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const pendingAction = request?.pending;
  const name =
    module.id === "mediago"
      ? t("moduleMediaGoEngine")
      : module.id === "ffmpeg"
        ? "FFmpeg"
        : module.id;
  const ytDlp = module.id === "yt-dlp";
  const busy = pendingAction !== undefined || isBusy(module);
  const latest = module.latestVersion;
  const checking =
    module.phase === "checking" ||
    (module.phase !== "installing" &&
      (pendingAction === "check" || pendingAction === "update"));
  // Earlier grouped servers check only the primary executable until Update.
  const primaryOnlyCheck =
    ytDlp &&
    !module.checksDependencies &&
    module.phase === "idle" &&
    !!latest &&
    !module.updateResult;
  let installLabel: string | undefined;
  if (module.updateAvailable || primaryOnlyCheck) {
    if (ytDlp) installLabel = t("update");
    else if (latest)
      installLabel = t("moduleInstallVersion", { version: latest });
  }
  const [displayedInstallLabel, setDisplayedInstallLabel] =
    useState(installLabel);
  // Core clears the install candidate during a recheck. Keep the previous
  // offer in its disabled button until the check yields a new result.
  if (!checking && displayedInstallLabel !== installLabel) {
    setDisplayedInstallLabel(installLabel);
  }
  let updateError = module.error;
  if (
    updateError &&
    (module.retryAt || updateError.includes(GITHUB_RATE_LIMIT_MESSAGE))
  ) {
    updateError = module.retryAt
      ? t("moduleRateLimitedUntil", {
          time: new Date(module.retryAt).toLocaleTimeString(
            i18n.resolvedLanguage,
            {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            },
          ),
        })
      : t("moduleRateLimited");
    if (module.updateResult === "partial")
      updateError = `${t("moduleUpdatePartial")} ${updateError}`;
  } else if (ytDlp && updateError) {
    updateError = t(
      module.updateResult === "partial"
        ? "moduleUpdatePartial"
        : module.updateResult === "checkFailed"
          ? "updateCheckFailed"
          : "moduleUpdateFailed",
    );
  }

  const errorText = request?.error || (checking ? undefined : updateError);
  let detailText: string | undefined;
  let statusText: string | undefined;
  if (errorText) detailText = errorText;
  else if (!module.canUpdate) detailText = t("moduleReadOnly");
  else if (checking) statusText = t("moduleChecking");
  else if (module.availability === "unsupported")
    detailText = t("modulePlatformUnavailable");
  else if (!busy && module.phase === "idle") {
    if (primaryOnlyCheck) detailText = t("moduleDependencyCheckOnUpdate");
    else if (module.updateResult === "updated")
      statusText = t("moduleUpdateComplete");
    else if (
      !module.updateAvailable &&
      (module.updateResult === "current" || (!ytDlp && latest))
    )
      statusText = t("moduleUpToDate");
  }

  const version =
    module.packageVersion || module.version || t("moduleVersionUnavailable");
  const source = t(
    module.source === "manual" ? "moduleManual" : "moduleBundled",
  );
  const versionInfo = `${version} · ${source}`;
  const canRestore =
    module.canUpdate && (module.canRestore || module.source === "manual");

  return (
    <li className="flex min-w-0 items-center justify-between gap-3 py-2">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold leading-5" title={name}>
          {name}
        </p>
        <div className="flex h-6 min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span
            className="min-w-0 truncate tabular-nums"
            title={
              module.packageVersion && module.version
                ? `${versionInfo} (${module.version})`
                : versionInfo
            }
          >
            {versionInfo}
          </span>
          {canRestore && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="min-w-6 max-w-[45%] shrink-0 gap-1 px-1 text-muted-foreground hover:text-foreground"
                    aria-label={`${t("moduleRestore")} · ${name}`}
                    disabled={busy}
                    onClick={() => void run({ action: "restore" })}
                  />
                }
              >
                <Undo2 aria-hidden="true" className="size-3.5" />
                <span className="hidden truncate @xs/settings:inline">
                  {t("moduleRestore")}
                </span>
              </TooltipTrigger>
              <TooltipContent>{t("moduleRestore")}</TooltipContent>
            </Tooltip>
          )}
        </div>
      </div>
      <div className="flex min-w-0 max-w-[45%] flex-col items-end justify-center gap-1 text-xs leading-4 text-muted-foreground">
        {module.canUpdate && displayedInstallLabel && (
          <Button
            type="button"
            size="sm"
            className="max-w-full"
            title={displayedInstallLabel}
            aria-label={`${displayedInstallLabel} · ${name}`}
            disabled={busy || !installLabel}
            onClick={() => {
              if (ytDlp) void run({ action: "update" });
              else if (latest) void run({ action: "install", version: latest });
            }}
          >
            <span className="truncate">{displayedInstallLabel}</span>
          </Button>
        )}
        {detailText ? (
          <span
            role={errorText ? "alert" : "status"}
            className={cn("max-w-full", errorText && "text-destructive")}
          >
            <InfoTip>
              <InfoTipTrigger
                type="button"
                className="block max-w-full truncate rounded-sm text-end underline decoration-dotted underline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
              >
                {detailText}
              </InfoTipTrigger>
              <InfoTipContent
                align="end"
                aria-label={t("viewDetails")}
                className="wrap-anywhere whitespace-pre-wrap"
              >
                {detailText}
              </InfoTipContent>
            </InfoTip>
          </span>
        ) : module.phase === "installing" ? (
          <div
            role="status"
            className="flex w-24 max-w-full items-center gap-2"
          >
            <Progress
              value={module.progress}
              aria-label={t("downloadingUpdate")}
              className="h-1.5 min-w-0 flex-1"
            />
            <span className="shrink-0 tabular-nums">{module.progress}%</span>
          </div>
        ) : statusText ? (
          <span
            role="status"
            className="inline-flex max-w-full items-center gap-1"
            title={statusText}
          >
            {!checking && (
              <Check aria-hidden="true" className="size-3.5 shrink-0" />
            )}
            <span className="truncate">{statusText}</span>
          </span>
        ) : null}
      </div>
    </li>
  );
}

export function DownloadModulesCard() {
  const { t } = useTranslation();
  const { downloadModules } = usePlatform();
  const [requests, setRequests] = useState<
    Partial<Record<DownloadModuleId, ModuleRequestState>>
  >({});
  const [batchStarted, setBatchStarted] = useState(false);

  function canRun(module: DownloadModule) {
    return module.canUpdate && !isBusy(module) && !requests[module.id]?.pending;
  }

  function getStatus() {
    return downloadModules.request({ action: "status" });
  }

  const { data, error, isLoading, mutate } = useSWR<DownloadModuleStatus>(
    "download-modules",
    getStatus,
    {
      refreshInterval: (status) => (status?.modules.some(isBusy) ? 800 : 0),
      shouldRetryOnError: false,
    },
  );
  const deno = data?.modules.find((item) => item.id === "deno");
  const modules = (data?.modules ?? [])
    .filter((module) => module.id !== "deno")
    .map((module) =>
      module.id === "yt-dlp" && deno ? legacyYtDlpStatus(module, deno) : module,
    );
  const checkableModules = modules.filter(canRun);
  // A successful request starts a Core job. Polling reports when the checks finish.
  const checkingAll =
    batchStarted &&
    modules.some(
      (module) =>
        requests[module.id]?.pending === "check" || module.phase === "checking",
    );
  if (batchStarted && !checkingAll) setBatchStarted(false);

  async function submitComponent(
    moduleId: DownloadModuleId,
    action: ModuleAction,
  ) {
    const status = await downloadModules.request({ moduleId, ...action });
    const changed = status.modules.find((item) => item.id === moduleId);
    if (!changed) throw new Error("MODULES_UNSUPPORTED");
    // Another row may have started or completed since this request was sent.
    await mutate(
      (current?: DownloadModuleStatus) =>
        current
          ? {
              modules: current.modules.map((item) =>
                item.id === moduleId ? changed : item,
              ),
            }
          : status,
      { revalidate: false },
    );
    return changed;
  }

  async function run(module: DownloadModule, action: ModuleAction) {
    if (!canRun(module)) return;
    const moduleId = module.id;
    setRequests((current) => ({
      ...current,
      [moduleId]: { pending: action.action },
    }));
    let requestError: string | undefined;
    try {
      // Previous Core versions expose the runtime separately.
      if (moduleId === "yt-dlp" && deno && action.action !== "install") {
        const primary = data?.modules.find((item) => item.id === "yt-dlp");
        if (!primary) throw new Error("MODULES_UNSUPPORTED");
        await manageLegacyYtDlp(
          primary,
          deno,
          action.action,
          getStatus,
          submitComponent,
        );
      } else {
        await submitComponent(moduleId, action);
      }
    } catch (reason) {
      // A request may have reached Core even when its response was lost.
      void mutate().catch(() => undefined);
      requestError = describeError(reason, t);
    } finally {
      setRequests((current) => {
        const next = { ...current };
        if (requestError) next[moduleId] = { error: requestError };
        else delete next[moduleId];
        return next;
      });
    }
  }

  async function checkAll() {
    if (checkingAll || !checkableModules.length) return;
    setBatchStarted(true);
    await Promise.all(
      checkableModules.map((module) => run(module, { action: "check" })),
    );
  }

  const checkLabel = t("checkUpdate");
  return (
    <SettingCard
      title={t("downloadModulesTitle")}
      headerAction={
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="shadow-none"
          aria-label={`${t("downloadModulesTitle")} · ${checkLabel}`}
          title={checkLabel}
          aria-busy={checkingAll}
          disabled={checkingAll || !checkableModules.length}
          onClick={() => void checkAll()}
        >
          <RefreshCw
            aria-hidden="true"
            className={cn(
              "size-3.5",
              checkingAll && "animate-spin motion-reduce:animate-none",
            )}
          />
          <span className="hidden @2xs/card-header:inline">{checkLabel}</span>
        </Button>
      }
    >
      {isLoading && (
        <p className="py-3 text-sm text-muted-foreground" role="status">
          {t("loading")}
        </p>
      )}
      {error && (
        <div className="flex items-center justify-between gap-3 border-t py-3 text-sm first:border-t-0">
          <p role="alert" className="min-w-0 break-words text-destructive">
            {describeError(error, t)}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void mutate()}
          >
            {t("retryUpdateCheck")}
          </Button>
        </div>
      )}
      {modules.length > 0 && (
        <ul role="list" className="divide-y divide-border/60">
          {modules.map((module) => (
            <DownloadModuleRow
              key={module.id}
              module={module}
              request={requests[module.id]}
              run={(action) => run(module, action)}
            />
          ))}
        </ul>
      )}
    </SettingCard>
  );
}
