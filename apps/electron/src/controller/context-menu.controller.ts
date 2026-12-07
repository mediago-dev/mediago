import { type ContextMenuItem, IPC } from "@mediago/common";
import {
  type IpcMainInvokeEvent,
  Menu,
  type MenuItem,
  type MenuItemConstructorOptions,
} from "electron";
import type { IpcRegistrar } from "../core/ipc";

export default class ContextMenuController {
  register(ipc: IpcRegistrar): void {
    ipc.handleTrusted(
      IPC.contextMenu.show,
      (_event: IpcMainInvokeEvent, items: ContextMenuItem[]) =>
        this.show(items),
    );
  }

  async show(items: ContextMenuItem[]): Promise<string | null> {
    return new Promise((resolve) => {
      let resolved = false;

      const template: Array<MenuItemConstructorOptions | MenuItem> = items.map(
        (item) => {
          if (item.type === "separator") {
            return { type: "separator" as const };
          }
          if (item.role) {
            return {
              label: item.label,
              role: item.role,
            };
          }
          return {
            label: item.label,
            click: () => {
              resolved = true;
              resolve(item.key);
            },
          };
        },
      );

      const menu = Menu.buildFromTemplate(template);
      menu.popup({
        callback: () => {
          if (!resolved) resolve(null);
        },
      });
    });
  }
}
