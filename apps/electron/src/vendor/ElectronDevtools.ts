import isDev from "electron-is-dev";
import type ElectronLogger from "./ElectronLogger";

export default class DevToolsService {
  constructor(private readonly logger: ElectronLogger) {}

  async init() {
    if (!isDev || !process.env.LOAD_DEVTOOLS) {
      return;
    }

    try {
      this.logger.debug("Loading devtools");
      const {
        default: install,
        REACT_DEVELOPER_TOOLS,
        REDUX_DEVTOOLS,
      } = await import("electron-devtools-installer");
      await install([REDUX_DEVTOOLS, REACT_DEVELOPER_TOOLS]);
      this.logger.debug("Devtools loaded");
    } catch (err: unknown) {
      this.logger.error("Failed to load devtools", err);
    }
  }
}
