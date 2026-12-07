import type { DownloadFailedEvent } from "@mediago/common";

const NOTIFICATION_FAILURE_WARNING = "Download failure notification failed";
const REVALIDATION_FAILURE_WARNING = "Download task revalidation failed";

export interface DownloadFailureCollaborators {
  translate: (
    key:
      | "dependencyMissing"
      | "unknownError"
      | "douyinSessionRequired"
      | "douyinDetailsUnavailable",
    options?: { dependency: string },
  ) => string;
  notify: (message: string) => void;
  revalidate: () => unknown;
  protocolWarning: (message: string) => void;
}

export function handleDownloadFailure(
  event: DownloadFailedEvent,
  collaborators: DownloadFailureCollaborators,
): void {
  const { translate, notify, protocolWarning, revalidate } = collaborators;
  const { dependency, error, errorCode } = event.data;
  let message = error;
  if (errorCode === "dependency_missing" && dependency) {
    message = translate("dependencyMissing", { dependency });
  } else if (errorCode === "douyin_session_required") {
    message = translate("douyinSessionRequired");
  } else if (errorCode === "douyin_details_unavailable") {
    message = translate("douyinDetailsUnavailable");
  } else if (!message.trim()) {
    message = translate("unknownError");
  }

  try {
    notify(message);
  } catch {
    protocolWarning(NOTIFICATION_FAILURE_WARNING);
  }

  try {
    Promise.resolve(revalidate()).catch(() => {
      protocolWarning(REVALIDATION_FAILURE_WARNING);
    });
  } catch {
    protocolWarning(REVALIDATION_FAILURE_WARNING);
  }
}
