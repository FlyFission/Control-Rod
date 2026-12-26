// Prints, as JSON, how tightly src/work.ts is coupled to the rest of src/. Every number comes
// from dependency-cruiser or from reading the file; none is typed by hand.
// Usage: node tools/coupling-report.mjs [--cycles-only]   (run from anywhere; paths are relative to services/api)
// --cycles-only does one cruise and prints {"cycles": [...]} without reading work.ts.
import { spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = "src/work.ts";
const targetPath = join(root, target);
const cyclesOnly = process.argv.includes("--cycles-only");

/** Runs the dependency-cruiser command line over src and returns its parsed JSON result. */
function cruise(extraArgs) {
  const run = spawnSync(join(root, "node_modules/.bin/depcruise"), ["src", "--config", ".dependency-cruiser.cjs", "--output-type", "json", ...extraArgs], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  // Exit status is the number of rule violations, so only a missing result is a real failure.
  if (run.error || !run.stdout) throw new Error(`depcruise did not run: ${run.error ?? run.stderr}`);
  return JSON.parse(run.stdout);
}

/** Rotate a cycle so it starts at its smallest module path; the same loop then has one spelling. */
function canonical(members) {
  let best = null;
  for (let i = 0; i < members.length; i++) {
    const rotated = [...members.slice(i), ...members.slice(0, i)].join(" > ");
    if (best === null || rotated < best) best = rotated;
  }
  return best;
}

const cycles = [
  ...new Set(
    cruise([]).summary.violations
      .filter((v) => v.rule.name === "no-circular")
      .map((v) => canonical([v.from, ...v.cycle.map((c) => c.name).slice(0, -1)])),
  ),
].sort();

if (cyclesOnly) {
  process.stdout.write(`${JSON.stringify({ cycles }, null, 2)}\n`);
  process.exit(0);
}

// Importers count type-only imports too, so this cruise keeps them.
const importers = cruise(["--ts-pre-compilation-deps"]).modules
  .filter((m) => m.dependencies.some((d) => d.resolved === target))
  .map((m) => m.source);

const text = readFileSync(targetPath, "utf8");
const report = {
  file: target,
  lines: text.split("\n").length - (text.endsWith("\n") ? 1 : 0),
  bytes: statSync(targetPath).size,
  importStatements: (text.match(/^import\b/gm) ?? []).length,
  importedByFiles: importers.length,
  cycleCount: cycles.length,
  cycles,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
