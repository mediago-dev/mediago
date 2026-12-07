import { chmodSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createCurrentPlatformBuildArgs,
  type CurrentPlatformBuildMode,
} from "./build-args";
import { config, devConfig } from "./config";
import { replaceEmbeddedAssets } from "./embedded-assets";
import { getExeExt, mkdir, runCommand } from "./utils";

function readAppVersion(): string {
  return (
    JSON.parse(
      readFileSync(join("..", "electron", "app", "package.json"), "utf8"),
    ) as { version: string }
  ).version;
}

/**
 * Start the Go Core development server without rebuilding production UI bundles.
 */
export async function dev() {
  console.log("Starting MediaGo Core development server...");
  const args = [
    "run",
    "-tags",
    "dev",
    "-work",
    config.CMD_PATH,
    `-log-level=${devConfig.log_level}`,
    `-log-dir=${devConfig.log_dir}`,
    `-config-dir=${devConfig.config_dir}`,
    `-max-runner=${devConfig.max_runner.toString()}`,
    `-local-dir=${devConfig.local_dir}`,
    `-delete-segments=${devConfig.delete_segments.toString()}`,
    `-proxy=${devConfig.proxy}`,
    `-use-proxy=${devConfig.use_proxy.toString()}`,
    `-deps-dir=${devConfig.deps_dir}`,
  ];
  await runCommand("go", args, { description: "Start development server" });
}

/** Build both server and player UI bundles via Turbo and copy them for go:embed. */
export async function buildEmbeddedUIs() {
  console.log("Building embedded Web & Player UI bundles...");
  await runCommand(
    "pnpm",
    [
      "exec",
      "turbo",
      "run",
      "build:server",
      "build:player",
      "-F",
      "@mediago/ui",
    ],
    {
      cwd: config.WORKSPACE_DIR,
      env: { NODE_ENV: "production" },
      description: "Build embedded Web and Player UI",
    },
  );

  const surfaces = [
    {
      label: "main Web UI",
      buildDirectory: config.MAIN_UI_BUILD_DIR,
      targetDirectory: config.MAIN_UI_ASSETS_DIR,
    },
    {
      label: "Player UI",
      buildDirectory: config.PLAYER_UI_BUILD_DIR,
      targetDirectory: config.PLAYER_ASSETS_DIR,
    },
  ];

  for (const surface of surfaces) {
    if (!existsSync(surface.buildDirectory)) {
      throw new Error(
        `Expected ${surface.label} build output at ${surface.buildDirectory} but it was not found`,
      );
    }
    replaceEmbeddedAssets(surface.buildDirectory, surface.targetDirectory);
    console.log(`Copied ${surface.label} -> ${surface.targetDirectory}`);
  }
}

async function buildCurrentPlatformBinary(
  name: string,
  commandPath: string,
  ldflags: string | undefined,
  mode: CurrentPlatformBuildMode,
) {
  const output = join(config.BIN_DIR, name + getExeExt());
  await runCommand(
    "go",
    createCurrentPlatformBuildArgs({
      commandPath,
      ldflags,
      mode,
      output,
    }),
    { description: `Compile ${name} for current platform` },
  );
  if (process.platform !== "win32") {
    chmodSync(output, 0o755);
  }
  return output;
}

async function buildCurrentPlatform(mode: CurrentPlatformBuildMode) {
  console.log(`Compiling MediaGo Core (${mode})...`);

  if (mode === "production") {
    await buildEmbeddedUIs();
  }
  mkdir(config.BIN_DIR);

  const versionFlag = `-X main.version=${readAppVersion()}`;
  const serverLdflags = mode === "production" ? config.GO_LDFLAGS : undefined;
  const cliLdflags =
    mode === "production" ? `${config.GO_LDFLAGS} ${versionFlag}` : versionFlag;

  const [serverOutput, cliOutput] = await Promise.all([
    buildCurrentPlatformBinary(
      config.APP_NAME,
      config.CMD_PATH,
      serverLdflags,
      mode,
    ),
    buildCurrentPlatformBinary(
      config.CLI_APP_NAME,
      config.CLI_CMD_PATH,
      cliLdflags,
      mode,
    ),
  ]);

  console.log(`Core service compiled -> ${serverOutput}`);
  console.log(`CLI compiled -> ${cliOutput}`);
}

export async function devBuild() {
  await buildCurrentPlatform("development");
}

export async function productionBuild() {
  await buildCurrentPlatform("production");
}
