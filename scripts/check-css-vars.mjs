#!/usr/bin/env node
// Exits non-zero when any CSS file under apps/web references var(--x) with no --x defined.
// Prints each offending file path, line number and property name.
//
//   node scripts/check-css-vars.mjs               scan apps/web in the repo root
//   node scripts/check-css-vars.mjs <dir>          scan a custom directory
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "./lib/css-vars.mjs";

const repoRoot = resolve(fileURLToPath(import.meta.url), "..", "..");
const cssDir = resolve(process.argv[2] ?? join(repoRoot, "apps", "web"));

const { violations } = check(cssDir);

if (violations.length === 0) {
  process.exit(0);
}

for (const v of violations) {
  process.stderr.write(`${v.file}:${v.line}: undefined CSS custom property ${v.name}\n`);
}
process.exit(1);
