import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { platformKeyFor, resolveDepsRoot } from "../runtime-deps/layout.ts";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const platformKey = platformKeyFor(process.platform, process.arch);
const depsRoot = resolveDepsRoot(repositoryRoot);
const depsDir =
  process.env.MEDIAGO_DEPS_DIR || path.join(depsRoot, platformKey);
const runtimeRoot =
  process.env.MEDIAGO_RUNTIME_ROOT ||
  path.join(repositoryRoot, ".task", "web-core");
const exeSuffix = process.platform === "win32" ? ".exe" : "";
const binaryPath = path.join(
  repositoryRoot,
  "apps",
  "core",
  "bin",
  `mediago-core${exeSuffix}`,
);

const child = spawn(
  binaryPath,
  [
    "--port=9900",
    "--enable-auth",
    "--log-level=debug",
    ...process.argv.slice(2),
  ],
  {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      MEDIAGO_DEPS_ROOT: depsRoot,
      MEDIAGO_DEPS_DIR: depsDir,
      MEDIAGO_RUNTIME_ROOT: runtimeRoot,
    },
    stdio: "inherit",
  },
);

const forwardSignal = (signal: NodeJS.Signals) => {
  if (child.exitCode === null && child.signalCode === null) {
    try {
      child.kill(signal);
    } catch {
      // Child already exited.
    }
  }
};

process.on("SIGINT", () => forwardSignal("SIGINT"));
process.on("SIGTERM", () => forwardSignal("SIGTERM"));

child.on("error", (error) => {
  process.stderr.write(
    `Failed to launch MediaGo Core at ${binaryPath}: ${error.message}\n`,
  );
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.exit(1);
  }
  process.exit(code ?? 0);
});
