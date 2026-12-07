import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { platform as osPlatform } from "node:os";

export function getExeExt(os: string = osPlatform()): string {
  return os === "win32" ? ".exe" : "";
}

export function mkdir(dir: string): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

export interface RunCommandOptions {
  description?: string;
  env?: Record<string, string>;
  cwd?: string;
}

const childProcesses = new Set<ChildProcess>();
let cleanupRegistered = false;

function registerCleanup() {
  if (cleanupRegistered) return;
  cleanupRegistered = true;

  const cleanup = () => {
    for (const child of childProcesses) {
      if (!child.killed) {
        try {
          child.kill();
        } catch {
          // Ignore cleanup errors.
        }
      }
    }
  };

  process.on("exit", cleanup);
  process.on("SIGINT", () => {
    cleanup();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit(143);
  });
}

export async function runCommand(
  command: string,
  args: string[] = [],
  options: RunCommandOptions = {},
): Promise<void> {
  registerCleanup();

  if (options.description) {
    console.log(`\n▶ ${options.description}: ${command} ${args.join(" ")}`);
  }

  return new Promise((resolve, reject) => {
    const isWindows = process.platform === "win32";
    const escapedArgs = isWindows
      ? args.map((arg) => (arg.includes(" ") ? `"${arg}"` : arg))
      : args;

    const child = spawn(command, escapedArgs, {
      cwd: options.cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        ...options.env,
      },
      shell: isWindows,
    });

    childProcesses.add(child);

    child.on("error", (error) => {
      childProcesses.delete(child);
      console.error(`Command failed: ${error.message}`);
      reject(error);
    });

    child.on("close", (code) => {
      childProcesses.delete(child);
      if (code !== 0) {
        reject(new Error(`Command failed with exit code ${String(code)}`));
      } else {
        resolve();
      }
    });
  });
}
