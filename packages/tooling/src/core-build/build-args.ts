export type CurrentPlatformBuildMode = "development" | "production";

export function createCurrentPlatformBuildArgs(options: {
  commandPath: string;
  ldflags?: string;
  mode: CurrentPlatformBuildMode;
  output: string;
}): string[] {
  const args = ["build"];
  if (options.mode === "development") {
    args.push("-tags", "dev");
  } else {
    args.push("-trimpath");
  }
  if (options.ldflags && options.ldflags.trim().length > 0) {
    args.push("-ldflags", options.ldflags.trim());
  }
  args.push("-o", options.output, options.commandPath);
  return args;
}
