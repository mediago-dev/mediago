import Store from "electron-store";
import { workspace } from "../utils";

interface WindowBoundsStore {
  mainBounds?: Partial<Electron.Rectangle>;
  browserBounds?: Partial<Electron.Rectangle>;
}

export default class ElectronStore extends Store<WindowBoundsStore> {
  constructor() {
    super({
      name: "window-state",
      cwd: workspace,
      defaults: {},
    });
  }
}
