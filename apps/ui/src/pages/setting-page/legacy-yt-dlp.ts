import type {
  DownloadModule,
  DownloadModuleId,
  DownloadModuleStatus,
} from "@mediago/common";

// Older servers have separate check/install endpoints for the two executables.
export function legacyYtDlpStatus(
  primary: DownloadModule,
  runtime: DownloadModule,
): DownloadModule {
  const members = [primary, runtime];
  const installing = members.filter((part) => part.phase === "installing");
  const error = primary.error || runtime.error;
  let phase = primary.phase;
  if (installing.length) phase = "installing";
  else if (members.some((part) => part.phase === "checking"))
    phase = "checking";
  else if (error) phase = "error";
  const current = members.every(
    (part) =>
      part.phase === "idle" && part.latestVersion && !part.updateAvailable,
  );
  return {
    ...primary,
    phase,
    error,
    retryAt: Math.max(primary.retryAt ?? 0, runtime.retryAt ?? 0) || undefined,
    checksDependencies: true,
    updateAvailable: members.some((part) => part.updateAvailable),
    progress: installing.length
      ? Math.min(...installing.map((part) => part.progress))
      : primary.progress,
    availability: primary.availability ?? runtime.availability,
    canRestore: members.some(
      (part) => part.canUpdate && part.source === "manual",
    ),
    updateResult: current ? "current" : undefined,
  };
}

type LegacyAction =
  | { action: "check" | "restore" }
  | { action: "install"; version: string };

export async function manageLegacyYtDlp(
  primary: DownloadModule,
  runtime: DownloadModule,
  action: "check" | "update" | "restore",
  status: () => Promise<DownloadModuleStatus>,
  submit: (
    id: DownloadModuleId,
    action: LegacyAction,
  ) => Promise<DownloadModule>,
) {
  const members = [primary, runtime];
  if (action !== "restore" && members.some((part) => !part.canUpdate))
    throw new Error("MODULES_UNSUPPORTED");
  const results = await Promise.allSettled(
    members
      .filter((part) => part.canUpdate)
      .map(async (part) => {
        if (action === "restore") {
          if (part.source === "manual") await submit(part.id, { action });
          return;
        }
        let checked = await submit(part.id, { action: "check" });
        if (action === "check") return;
        // Core gives release checks a 30-second deadline.
        const deadline = Date.now() + 45_000;
        while (checked.phase === "checking") {
          if (Date.now() >= deadline) throw new Error("MODULE_UPDATE_FAILED");
          await new Promise((resolve) => setTimeout(resolve, 800));
          const snapshot = await status();
          const next = snapshot.modules.find((item) => item.id === part.id);
          if (!next) throw new Error("MODULES_UNSUPPORTED");
          checked = next;
        }
        if (
          checked.error ||
          checked.availability === "unsupported" ||
          !checked.latestVersion
        ) {
          throw new Error("MODULE_UPDATE_FAILED");
        }
        if (checked.updateAvailable)
          await submit(part.id, {
            action: "install",
            version: checked.latestVersion,
          });
      }),
  );
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
}
