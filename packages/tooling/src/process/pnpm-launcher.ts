import fs from "node:fs/promises";
import path from "node:path";

export type PnpmProbeResult =
  | { isFile: boolean; realPath: string; shimTarget?: string }
  | undefined;

type PlatformPath = typeof path.posix;

function platformPath(platform: NodeJS.Platform): PlatformPath {
  return platform === "win32" ? path.win32 : path.posix;
}

function isJavaScriptEntrypoint(
  filename: string,
  pathApi: PlatformPath,
): boolean {
  return pathApi.isAbsolute(filename) && /\.(?:[cm]?js)$/i.test(filename);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

function isPnpmSelfUpdateEntrypoint(
  shimPath: string,
  entrypoint: string,
  pathApi: PlatformPath,
): boolean {
  const shimDirectory = pathApi.dirname(shimPath);
  const pnpmHome =
    pathApi.basename(shimDirectory).toLowerCase() === "bin"
      ? pathApi.dirname(shimDirectory)
      : shimDirectory;
  const relative = pathApi.relative(pnpmHome, entrypoint);
  if (!relative || pathApi.isAbsolute(relative)) return false;

  const segments = relative.split(pathApi.sep);
  const names =
    pathApi === path.win32
      ? segments.map((segment) => segment.toLowerCase())
      : segments;
  const version = segments[2];
  const suffix = names.slice(3).join("/");
  const toolsEntrypoint =
    names[0] === ".tools" &&
    names[1] === "pnpm" &&
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(
      version ?? "",
    ) &&
    [
      "node_modules/pnpm/bin/pnpm.cjs",
      "node_modules/pnpm/bin/pnpm.mjs",
      "bin/pnpm.cjs",
      "bin/pnpm.mjs",
    ].includes(suffix);
  const isolatedGlobalEntrypoint =
    names[0] === "global" &&
    names[1] === "v11" &&
    /^[0-9A-Za-z][0-9A-Za-z._-]{0,127}$/.test(segments[2] ?? "") &&
    [
      "node_modules/pnpm/bin/pnpm.cjs",
      "node_modules/pnpm/bin/pnpm.mjs",
    ].includes(suffix);
  const isolatedStoreEntrypoint =
    names[0] === "store" &&
    names[1] === "v11" &&
    names[2] === "links" &&
    names[3] === "@" &&
    names[4] === "pnpm" &&
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(
      segments[5] ?? "",
    ) &&
    /^[0-9a-f]{64}$/i.test(segments[6] ?? "") &&
    [
      "node_modules/pnpm/bin/pnpm.cjs",
      "node_modules/pnpm/bin/pnpm.mjs",
    ].includes(names.slice(7).join("/"));
  return toolsEntrypoint || isolatedGlobalEntrypoint || isolatedStoreEntrypoint;
}

async function resolveJavaScriptEntrypoint(
  candidate: string,
  pathApi: PlatformPath,
  probe: (candidate: string) => Promise<PnpmProbeResult>,
): Promise<string | undefined> {
  const shim = await probe(candidate);
  if (!shim?.isFile || !pathApi.isAbsolute(shim.realPath)) return undefined;
  if (isJavaScriptEntrypoint(shim.realPath, pathApi)) return shim.realPath;

  if (shim.shimTarget) {
    const target = pathApi.isAbsolute(shim.shimTarget)
      ? shim.shimTarget
      : pathApi.resolve(pathApi.dirname(shim.realPath), shim.shimTarget);
    if (isJavaScriptEntrypoint(target, pathApi)) {
      const declaredEntrypoint = await probe(target);
      if (
        declaredEntrypoint?.isFile &&
        isJavaScriptEntrypoint(declaredEntrypoint.realPath, pathApi) &&
        isPnpmSelfUpdateEntrypoint(
          shim.realPath,
          declaredEntrypoint.realPath,
          pathApi,
        )
      ) {
        return declaredEntrypoint.realPath;
      }
    }
  }

  const directories = [
    pathApi.dirname(shim.realPath),
    pathApi.dirname(candidate),
  ];
  const adjacentCandidates = directories.flatMap((directory) => [
    pathApi.join(directory, "node_modules", "pnpm", "bin", "pnpm.cjs"),
    pathApi.join(directory, "node_modules", "pnpm", "bin", "pnpm.mjs"),
    pathApi.join(directory, "node_modules", "corepack", "dist", "pnpm.js"),
    pathApi.join(
      directory,
      "..",
      "lib",
      "node_modules",
      "pnpm",
      "bin",
      "pnpm.cjs",
    ),
    pathApi.join(
      directory,
      "..",
      "lib",
      "node_modules",
      "pnpm",
      "bin",
      "pnpm.mjs",
    ),
  ]);
  for (const adjacentCandidate of new Set(adjacentCandidates)) {
    // oxlint-disable-next-line no-await-in-loop -- Stops at first valid entrypoint.
    const adjacent = await probe(adjacentCandidate);
    if (
      adjacent?.isFile &&
      isJavaScriptEntrypoint(adjacent.realPath, pathApi)
    ) {
      return adjacent.realPath;
    }
  }
  return undefined;
}

export async function resolvePnpmEntrypoint(options: {
  environment: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  probe: (candidate: string) => Promise<PnpmProbeResult>;
}): Promise<string> {
  const pathApi = platformPath(options.platform);
  const npmExecPath = options.environment.npm_execpath;
  if (npmExecPath) {
    if (!pathApi.isAbsolute(npmExecPath)) {
      throw new Error(`npm_execpath must be absolute: ${npmExecPath}`);
    }
    const entrypoint = await resolveJavaScriptEntrypoint(
      npmExecPath,
      pathApi,
      options.probe,
    );
    if (!entrypoint) {
      throw new Error(
        `npm_execpath must resolve to a regular .js, .cjs, or .mjs pnpm entrypoint: ${npmExecPath}`,
      );
    }
    return entrypoint;
  }

  const directories = [
    ...(options.environment.PATH ?? "").split(pathApi.delimiter),
    options.environment.PNPM_HOME,
  ].filter(
    (directory): directory is string =>
      Boolean(directory) && pathApi.isAbsolute(directory as string),
  );
  const shimNames =
    options.platform === "win32" ? ["pnpm.cmd", "pnpm"] : ["pnpm"];
  for (const directory of new Set(directories)) {
    for (const shimName of shimNames) {
      // oxlint-disable-next-line no-await-in-loop -- Preserves PATH precedence.
      const entrypoint = await resolveJavaScriptEntrypoint(
        pathApi.join(directory, shimName),
        pathApi,
        options.probe,
      );
      if (entrypoint) return entrypoint;
    }
  }

  throw new Error(
    "Unable to resolve a regular pnpm .js/.cjs/.mjs entrypoint from npm_execpath, PATH, or PNPM_HOME",
  );
}

export function createPnpmLauncher(options: {
  args: string[];
  entrypoint: string;
  nodeExecutable: string;
  platform: NodeJS.Platform;
}): { args: string[]; command: string } {
  const pathApi = platformPath(options.platform);
  if (!pathApi.isAbsolute(options.nodeExecutable)) {
    throw new Error(
      `Node executable must be absolute: ${options.nodeExecutable}`,
    );
  }
  if (!isJavaScriptEntrypoint(options.entrypoint, pathApi)) {
    throw new Error(
      `pnpm entrypoint must be an absolute .js, .cjs, or .mjs file: ${options.entrypoint}`,
    );
  }
  return {
    args: [options.entrypoint, ...options.args],
    command: options.nodeExecutable,
  };
}

export async function probePnpmPath(
  candidate: string,
): Promise<PnpmProbeResult> {
  try {
    const realPath = await fs.realpath(candidate);
    const stat = await fs.lstat(realPath);
    const isFile = stat.isFile();
    return {
      isFile,
      realPath,
      ...(isFile && !/\.(?:[cm]?js)$/i.test(realPath)
        ? { shimTarget: await readPnpmShimTarget(realPath) }
        : {}),
    };
  } catch (error) {
    if (isErrno(error, "ENOENT")) return undefined;
    throw error;
  }
}

async function readPnpmShimTarget(
  filename: string,
): Promise<string | undefined> {
  const handle = await fs.open(filename, "r");
  try {
    const buffer = Buffer.alloc(8 * 1024);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const marker = buffer
      .subarray(0, bytesRead)
      .toString("utf8")
      .match(/^#\s*cmd-shim-target=([^\r\n]+)$/m)?.[1]
      ?.trim();
    return marker && !marker.includes("\0") ? marker : undefined;
  } finally {
    await handle.close();
  }
}
