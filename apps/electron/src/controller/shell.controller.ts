import fs from "node:fs/promises";
import path from "node:path";
import { IPC } from "@mediago/common";
import { type IpcMainInvokeEvent, shell } from "electron";
import type { IpcRegistrar } from "../core/ipc";

export default class ShellController {
  register(ipc: IpcRegistrar): void {
    ipc.handleTrusted(
      IPC.shell.open,
      (_event: IpcMainInvokeEvent, target: string) => this.open(target),
    );
  }

  async open(target: string): Promise<void> {
    const trimmed = typeof target === "string" ? target.trim() : "";
    if (!trimmed || trimmed.includes("\0")) {
      throw new Error("Invalid target");
    }

    if (/^https?:\/\//i.test(trimmed)) {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Unsupported URL scheme");
      }
      await shell.openExternal(parsed.href);
      return;
    }

    // Reject UNC / network share paths to prevent accidental SMB credential leaks.
    if (/^(\\\\|\/\/)/.test(trimmed)) {
      throw new Error("Network share paths are not supported");
    }

    const resolved = await fs.realpath(path.resolve(trimmed));
    const info = await fs.stat(resolved);
    if (info.isDirectory()) {
      const errorMessage = await shell.openPath(resolved);
      if (errorMessage) {
        throw new Error(errorMessage);
      }
      return;
    }

    if (info.isFile()) {
      // Reveal files in the OS file manager instead of executing arbitrary binaries.
      shell.showItemInFolder(resolved);
      return;
    }

    throw new Error("Target path is not a file or directory");
  }
}
