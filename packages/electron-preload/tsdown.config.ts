import { rmSync } from "node:fs";
import path from "node:path";
import { defineConfig, type UserConfig } from "tsdown";

// Electron sandboxed preloads (`sandbox: true`) cannot `require()` relative
// chunk files. Build each preload entry as an isolated single-file bundle.
const outDir = path.resolve(import.meta.dirname, "build");
rmSync(outDir, { recursive: true, force: true });

const sharedConfig: Omit<UserConfig, "entry"> = {
  platform: "browser",
  outDir: "build",
  clean: false,
  format: "cjs",
  dts: true,
  deps: {
    alwaysBundle: [/.*/],
    onlyBundle: false,
    neverBundle: ["electron"],
  },
  minify: true,
  sourcemap: true,
};

export default defineConfig([
  {
    ...sharedConfig,
    entry: {
      index: "src/index.ts",
    },
  },
  {
    ...sharedConfig,
    entry: {
      "browser-view": "src/browser-view.ts",
    },
  },
]);
