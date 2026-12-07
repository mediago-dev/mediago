import fs from "node:fs/promises";
import {
  type DialogOpenOptions,
  type DialogSaveOptions,
  IPC,
} from "@mediago/common";
import { dialog, type IpcMainInvokeEvent } from "electron";
import { i18n } from "../core/i18n";
import type { IpcRegistrar } from "../core/ipc";
import type MainWindow from "../windows/main.window";

export default class DialogController {
  constructor(private readonly mainWindow: MainWindow) {}

  register(ipc: IpcRegistrar): void {
    ipc.handleTrusted(
      IPC.dialog.open,
      (_event: IpcMainInvokeEvent, options: DialogOpenOptions) =>
        this.open(options),
    );
    ipc.handleTrusted(
      IPC.dialog.save,
      (_event: IpcMainInvokeEvent, options: DialogSaveOptions) =>
        this.save(options),
    );
  }

  async open(options: DialogOpenOptions): Promise<string[]> {
    const window = this.mainWindow.window;
    if (!window) return Promise.reject(i18n.t("noMainWindow"));

    const properties: Electron.OpenDialogOptions["properties"] =
      options.type === "directory" ? ["openDirectory"] : ["openFile"];
    if (options.multiple) {
      properties.push("multiSelections");
    }

    const result = await dialog.showOpenDialog(window, {
      properties,
      filters: options.filters,
    });

    if (result.canceled) return [];

    if (options.readContent && options.type === "file") {
      return Promise.all(
        result.filePaths.map((filePath) => fs.readFile(filePath, "utf-8")),
      );
    }

    return result.filePaths;
  }

  async save(options: DialogSaveOptions): Promise<string> {
    const window = this.mainWindow.window;
    if (!window) return Promise.reject(i18n.t("noMainWindow"));

    const result = await dialog.showSaveDialog(window, {
      defaultPath: options.defaultPath,
      filters: options.filters,
    });

    if (result.canceled || !result.filePath) return "";

    await fs.writeFile(result.filePath, options.content, "utf-8");
    return result.filePath;
  }
}
