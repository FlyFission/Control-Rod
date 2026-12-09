// Audit reproducer AUD-1 (bug audit D8C85FB0-AUDIT-BUGS). Fails on the audited commit.
//
// detectRepoCommands (src/repo-commands.ts:71) special-cases Bun for the test script
// (`name === "test" && runner !== "bun"`) because `bun test` is Bun's own test runner, not the
// package's "test" script. The fallback branch then builds `${runner} ${name}` and so yields
// `bun test` anyway, and `bun build` (Bun's bundler) for the build script. Bun runs a package
// script with `bun run <name>`.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { detectRepoCommands } from "../../src/repo-commands.js";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function bunProject(lockfile: string): string {
  const dir = mkdtempSync(join(tmpdir(), "cr-audit-bun-"));
  made.push(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "vitest run", lint: "eslint .", build: "vite build" } }));
  writeFileSync(join(dir, lockfile), "");
  return dir;
}

describe("AUD-1: a Bun project's scripts are run as scripts", () => {
  for (const lockfile of ["bun.lock", "bun.lockb"]) {
    it(`names \`bun run test\` and \`bun run build\`, not Bun's built-in runner and bundler (${lockfile})`, () => {
      // Only test and build collide with a Bun built-in; `bun lint` runs the lint script.
      const cmds = detectRepoCommands(bunProject(lockfile)).filter((c) => c.kind !== "lint").map((c) => `${c.kind}: ${c.command}`);
      expect(cmds).toEqual(["test: bun run test", "build: bun run build"]);
    });
  }
});
