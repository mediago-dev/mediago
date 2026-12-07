import { join } from "node:path";
import { win32 } from "node:path/win32";

export const config = {
  APP_NAME: "mediago-core",
  CMD_PATH: "./cmd/server",
  CLI_APP_NAME: "mediago",
  CLI_CMD_PATH: "./cmd/cli",
  BIN_DIR: "./bin",
  DEPS_DIR: join("..", "..", ".deps"),
  WORKSPACE_DIR: join("..", ".."),
  GO_LDFLAGS: "-s -w",
  MAIN_UI_BUILD_DIR: join("..", "ui", "build", "server"),
  MAIN_UI_ASSETS_DIR: join("assets", "web"),
  PLAYER_UI_BUILD_DIR: join("..", "ui", "build", "player"),
  PLAYER_ASSETS_DIR: join("assets", "player"),
};

const platformKey = `${process.platform}-${process.arch}`;
const homeDir =
  process.platform === "win32"
    ? win32.join(process.env.USERPROFILE || "C:\\", ".mediago")
    : join(process.env.HOME || "/home/user", ".mediago");

export const devConfig = {
  gin_mode: "debug",
  log_level: "debug",
  log_dir: `${homeDir}/logs`,
  config_dir: `${homeDir}/data`,
  deps_dir: `${config.DEPS_DIR}/${platformKey}`,
  max_runner: 3,
  local_dir: `${homeDir}/downloads`,
  delete_segments: true,
  proxy: "",
  use_proxy: false,
};
