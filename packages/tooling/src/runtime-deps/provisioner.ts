import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import {
  assertDependencyFileIntegrity,
  dependencyFileMatchesIntegrity,
  inspectDependencyFileIntegrity,
  resolveDependencySha256,
} from "./integrity.ts";
import {
  isWindowsPlatformKey,
  manifestDependencyExecutableName,
  platformDepsDir,
  selectedToolNames,
  type DependencyManifest,
  type DependencyManifestEntry,
  type RuntimePlatform,
} from "./layout.ts";

const DOWNLOAD_CONCURRENCY = 4;

export interface DependencyProvisionTarget {
  toolName: string;
  tool: DependencyManifestEntry;
  platformKey: RuntimePlatform;
  assetName: string;
  destinationDirectory: string;
  executableName: string;
  executablePath: string;
  expectedSha256: string | undefined;
}

interface ToolVersionRecord {
  repo: string;
  version: string;
  asset: string;
  binaryName: string;
  sha256?: string;
  size?: number;
  mtimeMs?: number;
}

interface VersionManifest {
  schemaVersion: 1;
  tools: Record<string, ToolVersionRecord>;
}

export interface ProvisionDependenciesOptions {
  depsRoot: string;
  manifest: DependencyManifest;
  selectedToolNames: readonly string[];
  platformKeys: readonly RuntimePlatform[];
  hostPlatform?: NodeJS.Platform;
  verify?: boolean;
  prepareCandidate: (
    target: DependencyProvisionTarget,
    workDir: string,
  ) => Promise<string>;
}

export type DependencyReadinessStatus =
  | "ready"
  | "missing"
  | "stale"
  | "corrupt"
  | "not-executable"
  | "manifest-incomplete";

export interface DependencyReadiness {
  executablePath: string;
  platformKey: RuntimePlatform;
  status: DependencyReadinessStatus;
  toolName: string;
  version: string;
}

export interface InspectDependencyReadinessOptions {
  depsRoot: string;
  manifest: DependencyManifest;
  selectedToolNames: readonly string[];
  platformKey: RuntimePlatform;
}

async function runWithConcurrency<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const workers = Array.from(
    { length: Math.min(concurrency, queue.length) },
    async () => {
      while (queue.length > 0) {
        const next = queue.shift();
        if (next === undefined) return;
        // oxlint-disable-next-line no-await-in-loop -- Bounded worker pool processes items sequentially per slot.
        await worker(next);
      }
    },
  );
  await Promise.all(workers);
}

async function fileMatchesFastStat(
  filePath: string,
  recorded: ToolVersionRecord | undefined,
  requireExecutable: boolean,
): Promise<boolean> {
  if (recorded?.size === undefined || recorded.mtimeMs === undefined) {
    return false;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return false;
    if (info.size !== recorded.size) return false;
    if (Math.trunc(info.mtimeMs) !== Math.trunc(recorded.mtimeMs)) return false;
    if (requireExecutable && (info.mode & 0o111) === 0) return false;
    return true;
  } catch {
    return false;
  }
}

async function readFileStatMetadata(
  filePath: string,
): Promise<{ size: number; mtimeMs: number } | undefined> {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) return undefined;
    return { size: info.size, mtimeMs: Math.trunc(info.mtimeMs) };
  } catch {
    return undefined;
  }
}

export async function inspectDependencyReadiness({
  depsRoot,
  manifest,
  selectedToolNames: requestedToolNames,
  platformKey,
}: InspectDependencyReadinessOptions): Promise<DependencyReadiness[]> {
  const toolNames = selectedToolNames(manifest, requestedToolNames);
  let versionManifest: VersionManifest;
  let stateReadable = true;
  try {
    versionManifest = await loadVersionManifest(depsRoot, platformKey);
  } catch {
    versionManifest = createVersionManifest();
    stateReadable = false;
  }

  const results: DependencyReadiness[] = [];
  for (const toolName of toolNames) {
    const tool = manifest[toolName];
    const executableName = manifestDependencyExecutableName(
      toolName,
      tool,
      platformKey,
    );
    const executablePath = path.join(
      platformDepsDir(depsRoot, platformKey),
      executableName,
    );
    const assetName = tool.assets[platformKey];
    if (assetName === undefined) {
      results.push({
        executablePath,
        platformKey,
        status: "manifest-incomplete",
        toolName,
        version: tool.version,
      });
      continue;
    }

    let expectedSha256: string | undefined;
    try {
      expectedSha256 = resolveDependencySha256(
        toolName,
        platformKey,
        tool.sha256,
      );
    } catch {
      results.push({
        executablePath,
        platformKey,
        status: "manifest-incomplete",
        toolName,
        version: tool.version,
      });
      continue;
    }

    let fileStatus: Awaited<ReturnType<typeof inspectDependencyFileIntegrity>>;
    try {
      // oxlint-disable-next-line no-await-in-loop -- Doctor inspects tools deterministically.
      fileStatus = await inspectDependencyFileIntegrity(
        executablePath,
        expectedSha256,
        { requireExecutable: !isWindowsPlatformKey(platformKey) },
      );
    } catch {
      fileStatus = "corrupt";
    }
    const expectedVersion: ToolVersionRecord = {
      repo: tool.repo,
      version: tool.version,
      asset: assetName,
      binaryName: executableName,
      ...(expectedSha256 === undefined ? {} : { sha256: expectedSha256 }),
    };
    const status: DependencyReadinessStatus =
      fileStatus !== "ready"
        ? fileStatus
        : !stateReadable ||
            !matchesVersionRecord(
              versionManifest.tools[toolName],
              expectedVersion,
            )
          ? "stale"
          : "ready";
    results.push({
      executablePath,
      platformKey,
      status,
      toolName,
      version: tool.version,
    });
  }
  return results;
}

export async function provisionDependencies({
  depsRoot,
  manifest,
  selectedToolNames: requestedToolNames,
  platformKeys,
  hostPlatform = process.platform,
  verify = false,
  prepareCandidate,
}: ProvisionDependenciesOptions): Promise<void> {
  const unsupportedUnixTarget = platformKeys.find(
    (platformKey) => !isWindowsPlatformKey(platformKey),
  );
  if (hostPlatform === "win32" && unsupportedUnixTarget !== undefined) {
    throw new Error(
      `Windows host cannot provision Unix target ${unsupportedUnixTarget} with executable mode preservation; run this command on a native Unix host or select a win32 target`,
    );
  }

  const toolNames = selectedToolNames(manifest, requestedToolNames);

  for (const platformKey of platformKeys) {
    // oxlint-disable-next-line no-await-in-loop -- Platforms share one state manifest per platformKey.
    const versionManifest = await loadVersionManifest(depsRoot, platformKey);
    const destinationDirectory = platformDepsDir(depsRoot, platformKey);
    // oxlint-disable-next-line no-await-in-loop
    await mkdir(destinationDirectory, { recursive: true });
    const requireExecutable = !isWindowsPlatformKey(platformKey);

    let persistQueue = Promise.resolve();
    const persistToolRecord = (toolName: string, record: ToolVersionRecord) => {
      const nextWrite = persistQueue.then(async () => {
        versionManifest.tools = {
          ...versionManifest.tools,
          [toolName]: record,
        };
        await saveVersionManifest(depsRoot, platformKey, versionManifest);
      });
      persistQueue = nextWrite.catch(() => undefined);
      return nextWrite;
    };

    // oxlint-disable-next-line no-await-in-loop
    await runWithConcurrency(
      toolNames,
      DOWNLOAD_CONCURRENCY,
      async (toolName) => {
        const tool = manifest[toolName];
        const assetName = tool.assets[platformKey];
        if (assetName === undefined) {
          throw new Error(
            `${toolName} ${tool.version} has no preflighted asset for ${platformKey}`,
          );
        }

        const executableName = manifestDependencyExecutableName(
          toolName,
          tool,
          platformKey,
        );
        const target: DependencyProvisionTarget = {
          toolName,
          tool,
          platformKey,
          assetName,
          destinationDirectory,
          executableName,
          executablePath: path.join(destinationDirectory, executableName),
          expectedSha256: resolveDependencySha256(
            toolName,
            platformKey,
            tool.sha256,
          ),
        };
        const expectedVersion = versionRecordFor(target);
        const recorded = versionManifest.tools[toolName];

        if (
          !verify &&
          matchesVersionRecord(recorded, expectedVersion) &&
          (await fileMatchesFastStat(
            target.executablePath,
            recorded,
            requireExecutable,
          ))
        ) {
          return;
        }

        const binaryIsUsable = await dependencyFileMatchesIntegrity(
          target.executablePath,
          target.expectedSha256,
          { requireExecutable },
        );

        if (binaryIsUsable && matchesVersionRecord(recorded, expectedVersion)) {
          const meta = await readFileStatMetadata(target.executablePath);
          if (meta) {
            await persistToolRecord(toolName, { ...expectedVersion, ...meta });
          }
          return;
        }

        const workDir = await mkdtemp(
          path.join(destinationDirectory, ".download-"),
        );
        try {
          const candidateFile = await prepareCandidate(target, workDir);
          if (requireExecutable) await chmod(candidateFile, 0o755);
          await assertDependencyFileIntegrity(
            candidateFile,
            target.expectedSha256,
            [
              `${toolName} ${tool.version} downloaded candidate for ${platformKey}`,
              `expected executable: ${target.executablePath}`,
              `retry: pnpm deps:download:raw --tools ${toolName} --platform ${platformKey}`,
            ].join("; "),
            { requireExecutable },
          );
          await rename(candidateFile, target.executablePath);
          const meta = await readFileStatMetadata(target.executablePath);
          await persistToolRecord(toolName, {
            ...expectedVersion,
            ...meta,
          });
        } finally {
          await rm(workDir, { recursive: true, force: true });
        }
      },
    );
  }
}

function versionRecordFor(
  target: DependencyProvisionTarget,
): ToolVersionRecord {
  return {
    repo: target.tool.repo,
    version: target.tool.version,
    asset: target.assetName,
    binaryName: target.executableName,
    ...(target.expectedSha256 === undefined
      ? {}
      : { sha256: target.expectedSha256 }),
  };
}

function matchesVersionRecord(
  actual: ToolVersionRecord | undefined,
  expected: ToolVersionRecord,
): boolean {
  return (
    actual?.repo === expected.repo &&
    actual.version === expected.version &&
    actual.asset === expected.asset &&
    actual.binaryName === expected.binaryName &&
    actual.sha256 === expected.sha256
  );
}

function createVersionManifest(): VersionManifest {
  return { schemaVersion: 1, tools: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function versionManifestPath(
  depsRoot: string,
  platformKey: RuntimePlatform,
): string {
  return path.join(depsRoot, ".state", `${platformKey}.json`);
}

async function loadVersionManifest(
  depsRoot: string,
  platformKey: RuntimePlatform,
): Promise<VersionManifest> {
  const manifestPath = versionManifestPath(depsRoot, platformKey);
  let contents: string;
  try {
    contents = await readFile(manifestPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return createVersionManifest();
    }
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to read dependency version state for ${platformKey} at ${manifestPath}: ${reason}`,
      { cause: error },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    return createVersionManifest();
  }

  if (
    isRecord(parsed) &&
    parsed.schemaVersion === 1 &&
    isRecord(parsed.tools)
  ) {
    return {
      schemaVersion: 1,
      tools: parsed.tools as Record<string, ToolVersionRecord>,
    };
  }

  return createVersionManifest();
}

async function saveVersionManifest(
  depsRoot: string,
  platformKey: RuntimePlatform,
  manifest: VersionManifest,
): Promise<void> {
  const stateDirectory = path.join(depsRoot, ".state");
  await mkdir(stateDirectory, { recursive: true });
  const workDir = await mkdtemp(path.join(stateDirectory, `.${platformKey}-`));
  const temporaryManifestPath = path.join(workDir, "manifest.json");
  try {
    await writeFile(
      temporaryManifestPath,
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );
    await rename(
      temporaryManifestPath,
      versionManifestPath(depsRoot, platformKey),
    );
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
