import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hostGitEnv } from "../src/repo-git.js";
import { environmentSecrets, maskSecrets } from "../src/secret-mask.js";
import { loadStackSecrets, stackSecret } from "../src/stack-secrets.js";

/** Secrets the launcher hands over in a file on macOS (scripts/lib/stack-env.mjs). Fake values built from parts. */
const LAUNCH = "launch-" + "4f".repeat(8);

describe("secrets handed to the control plane", () => {
  beforeEach(() => {
    process.env.CONTROLROD_STACK_LAUNCH = LAUNCH;
  });
  afterEach(() => {
    delete process.env.CONTROLROD_STACK_LAUNCH;
  });

  it("are taken only from the file this start's own launch wrote", () => {
    const home = mkdtempSync(join(tmpdir(), "stack-secrets-"));
    const stale = "ghp_" + "S7a1e".repeat(8);
    try {
      writeFileSync(join(home, "stack-secrets.json"), JSON.stringify({ GITHUB_ENTERPRISE_TOKEN: stale, CONTROLROD_STACK_LAUNCH: "an-earlier-launch" }), { mode: 0o600 });
      loadStackSecrets(home);
      expect(existsSync(join(home, "stack-secrets.json"))).toBe(false);
      expect(stackSecret("GITHUB_ENTERPRISE_TOKEN")).not.toBe(stale);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("are read once, kept out of the environment, and still hidden in run logs", () => {
    const home = mkdtempSync(join(tmpdir(), "stack-secrets-"));
    const token = "ghp_" + "Z9y8X7w6V5".repeat(4).slice(0, 36);
    const other = "sk-live-" + "q".repeat(24);
    const token2 = "ghp_" + "W4v3".repeat(9);
    // As on macOS, where the launcher left GH_TOKEN out of the environment.
    const before = process.env.GH_TOKEN;
    const before2 = process.env.GITHUB_TOKEN;
    delete process.env.GH_TOKEN;
    delete process.env.GITHUB_TOKEN;
    try {
      writeFileSync(join(home, "stack-secrets.json"), JSON.stringify({ GH_TOKEN: token, GITHUB_TOKEN: token2, mask: [other], CONTROLROD_STACK_LAUNCH: LAUNCH }), { mode: 0o600 });
      loadStackSecrets(home);
      expect(existsSync(join(home, "stack-secrets.json"))).toBe(false);
      expect(stackSecret("GH_TOKEN")).toBe(token);
      expect(process.env.GH_TOKEN).not.toBe(token);
      // Host git and gh still get it, only in their own environment.
      expect(hostGitEnv().GH_TOKEN).toBe(token);
      expect(hostGitEnv().GITHUB_TOKEN).toBe(token2);
      expect(process.env.GITHUB_TOKEN).toBeUndefined();
      expect(environmentSecrets()).toEqual(expect.arrayContaining([token, other]));
      expect(maskSecrets(`push with ${other} done`)).not.toContain(other);
    } finally {
      if (before !== undefined) process.env.GH_TOKEN = before;
      if (before2 !== undefined) process.env.GITHUB_TOKEN = before2;
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("fall back to the environment when none were handed over", () => {
    const home = mkdtempSync(join(tmpdir(), "stack-secrets-"));
    try {
      loadStackSecrets(home);
      expect(stackSecret("CONTROLROD_TEST_NOT_SET")).toBeUndefined();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("use a database address only when this start asked for an external database", () => {
    const home = mkdtempSync(join(tmpdir(), "stack-secrets-"));
    const url = "postgres://old:" + "p".repeat(16) + "@127.0.0.1:5432/old";
    const marker = process.env.CONTROLROD_EXTERNAL_DATABASE;
    delete process.env.CONTROLROD_EXTERNAL_DATABASE;
    try {
      // Left by an earlier start that never reached the control plane.
      writeFileSync(join(home, "stack-secrets.json"), JSON.stringify({ CONTROLROD_DB_READER_URL: url, CONTROLROD_STACK_LAUNCH: LAUNCH }), { mode: 0o600 });
      loadStackSecrets(home);
      expect(existsSync(join(home, "stack-secrets.json"))).toBe(false);
      expect(stackSecret("CONTROLROD_DB_READER_URL")).toBe(process.env.CONTROLROD_DB_READER_URL || undefined);
      process.env.CONTROLROD_EXTERNAL_DATABASE = "1";
      writeFileSync(join(home, "stack-secrets.json"), JSON.stringify({ CONTROLROD_DB_READER_URL: url, CONTROLROD_STACK_LAUNCH: LAUNCH }), { mode: 0o600 });
      loadStackSecrets(home);
      expect(stackSecret("CONTROLROD_DB_READER_URL")).toBe(url);
    } finally {
      if (marker === undefined) delete process.env.CONTROLROD_EXTERNAL_DATABASE;
      else process.env.CONTROLROD_EXTERNAL_DATABASE = marker;
      rmSync(home, { recursive: true, force: true });
    }
  });
});
