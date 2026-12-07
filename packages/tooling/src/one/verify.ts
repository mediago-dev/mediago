import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const executable = process.env.MEDIAGO_ONE_BIN || "one";

interface PlanTask {
  name: string;
  directory: string;
  run?: string;
  depends: string[];
}

interface Plan {
  schema: string;
  runtime: string;
  entries: string[];
  tasks: PlanTask[];
}

interface TaskListOutput {
  tasks: Array<{ name: string; directory: string }>;
}

function one(args: string[]): unknown {
  const result = spawnSync(executable, [...args, "-o", "json"], {
    cwd: root,
    encoding: "utf8",
    timeout: 30_000,
  });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `one ${args.join(" ")}: ${result.stderr}`);
  return JSON.parse(result.stdout) as unknown;
}

function dryRunPlan(name: string, project?: string): Plan {
  const args = ["run", name, "--dry-run"];
  if (project) args.push("-p", project);
  const plan = one(args) as Plan;
  assert.equal(plan.schema, "one-cli/task-plan/v1");
  const entry = `//:${project ? `${project}:` : ""}${name}`;
  assert.deepEqual(plan.entries, [entry]);
  for (const task of plan.tasks) {
    assert.ok(
      fs.statSync(task.directory).isDirectory(),
      `Task ${task.name} points to missing directory ${task.directory}`,
    );
  }
  return plan;
}

function assertPlanContainsTasks(plan: Plan, expectedNames: string[]): void {
  const actual = new Set(plan.tasks.map((task) => task.name));
  for (const name of expectedNames) {
    assert.ok(
      actual.has(name),
      `Expected ${plan.entries.join(", ")} plan to include ${name}, got: ${[...actual].join(", ")}`,
    );
  }
}

// 1. Validate task list against Taskfile.yml public tasks and retired packages.
const taskList = one(["run", "--list"]) as TaskListOutput;
const listedNames = new Set(taskList.tasks.map((task) => task.name));
for (const retiredPrefix of [
  "//:core-sdk:",
  "//:player-ui:",
  "//:service-runner:",
  "//:docs:docs:",
  "//:ci:release:prepare-recovery",
  "//:ci:release:apply-recovery-tooling",
]) {
  for (const name of listedNames) {
    assert.ok(
      !name.startsWith(retiredPrefix),
      `Retired task ${name} should not exist in mise.toml`,
    );
  }
}

const taskfile = parse(
  fs.readFileSync(path.join(root, "Taskfile.yml"), "utf8"),
) as {
  tasks: Record<string, { internal?: boolean }>;
};
let publicTaskCount = 0;
for (const [name, task] of Object.entries(taskfile.tasks)) {
  if (task.internal) continue;
  assert.ok(
    listedNames.has(`//:${name}`),
    `Public Taskfile task "${name}" is missing from mise.toml`,
  );
  publicTaskCount++;
}

// 2. Verify native Process Compose multi-process dev DAGs.
const devAllPlan = dryRunPlan("dev");
assert.equal(devAllPlan.runtime, "process-compose");
assertPlanContainsTasks(devAllPlan, [
  "//:deps:node",
  "//:deps:runtime",
  "//:core:build:dev",
  "//:electron:prepare-runtime",
  "//:workspace:build:dev",
  "//:core:serve:web",
  "//:ui:dev:electron",
  "//:ui:dev:web",
  "//:electron:dev:run",
]);

const devElectronPlan = dryRunPlan("dev:electron");
assertPlanContainsTasks(devElectronPlan, [
  "//:deps:node",
  "//:deps:runtime",
  "//:core:build:dev",
  "//:electron:prepare-runtime",
  "//:workspace:build:dev",
  "//:ui:dev:electron",
  "//:electron:dev:run",
]);

const devElectronProjectPlan = dryRunPlan("dev", "electron");
assertPlanContainsTasks(devElectronProjectPlan, [
  "//:ui:dev:electron",
  "//:electron:dev:run",
]);

const devWebPlan = dryRunPlan("dev:web");
assertPlanContainsTasks(devWebPlan, [
  "//:deps:node",
  "//:deps:runtime",
  "//:core:build:dev",
  "//:workspace:build:dev",
  "//:core:serve:web",
  "//:ui:dev:web",
]);

// 3. Verify check and key build plans.
const checkPlan = dryRunPlan("check");
assertPlanContainsTasks(checkPlan, ["//:deps:node", "//:check"]);

for (const [name, expectedRun, project] of [
  ["build", "task build:electron"],
  ["build", "task --dir ../.. build:electron", "electron"],
  ["pack", "task --dir ../.. pack:electron", "electron"],
  ["release", "task --dir ../.. release:electron", "electron"],
  ["build", "pnpm --dir ../.. core:build", "core"],
  ["build", "task --dir ../.. build:extension", "extension"],
  ["build", "task --dir .. build:docs", "docs"],
  ["build:docker", "task build:docker"],
] as const) {
  const plan = dryRunPlan(name, project);
  const entry = plan.tasks.find((task) => task.name === plan.entries[0]);
  assert.ok(entry, `Missing entry ${plan.entries[0]}`);
  assert.equal(entry.run, expectedRun, `Unexpected command for ${entry.name}`);
}

// 4. Verify mise.toml is synchronized with `one init mise`.
const synchronization = one(["init", "mise", "--dry-run"]) as {
  changes: unknown[];
};
assert.deepEqual(
  synchronization.changes,
  [],
  "Run one init mise and review the configuration changes",
);

process.stdout.write(
  `Verified ${publicTaskCount} public tasks, native Process Compose dev DAGs, build plans, and clean mise synchronization.\n`,
);
