import {
  type CLIInstallOptions,
  type CLIInstallStatus,
  IPC,
} from "@mediago/common";
import type { IpcMainInvokeEvent } from "electron";
import type { IpcRegistrar } from "../core/ipc";
import type { CLIInstaller } from "../services/cli-installer";

export default class CLIController {
  constructor(private readonly installer: CLIInstaller) {}

  register(ipc: IpcRegistrar): void {
    ipc.handleTrusted(IPC.cli.getStatus, () => this.getStatus());
    ipc.handleTrusted(
      IPC.cli.install,
      (_event: IpcMainInvokeEvent, options: CLIInstallOptions) =>
        this.install(options),
    );
  }

  getStatus(): Promise<CLIInstallStatus> {
    return this.installer.getStatus();
  }

  install(options: CLIInstallOptions): Promise<CLIInstallStatus> {
    return this.installer.install(options);
  }
}
