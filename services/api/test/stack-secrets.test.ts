import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hostGitEnv } from "../src/repo-git.js";
import { environmentSecrets, maskSecrets } from "../src/secret-mask.js";
import { loadStackSecrets, stackSecret } from "../src/stack-secrets.js";

/** Secrets the launcher hands over in a file on macOS (scripts/lib/stack-env.mjs). Fake values built from parts. */
describe("secrets handed to the control plane", () => {
  it("are read once, kept out of the environment, and still hidden in run logs", () => {
    const home = mkdtempSync(join(tmpdir(), "stack-secrets-"));
    const token = "ghp_" + "Z9y8X7w6V5".repeat(4).slice(0, 36);
    const other = "sk-live-" + "q".repeat(24);
    // As on macOS, where the launcher left GH_TOKEN out of the environment.
    const before = process.env.GH_TOKEN;
    delete process.env.GH_TOKEN;
    try {
      writeFileSync(join(home, "stack-secrets.json"), JSON.stringify({ GH_TOKEN: token, mask: [other] }), { mode: 0o600 });
      loadStackSecrets(home);
      expect(existsSync(join(home, "stack-secrets.json"))).toBe(false);
      expect(stackSecret("GH_TOKEN")).toBe(token);
      expect(process.env.GH_TOKEN).not.toBe(token);
      // Host git and gh still get it, only in their own environment.
      expect(hostGitEnv().GH_TOKEN).toBe(token);
      expect(environmentSecrets()).toEqual(expect.arrayContaining([token, other]));
      expect(maskSecrets(`push with ${other} done`)).not.toContain(other);
    } finally {
      if (before !== undefined) process.env.GH_TOKEN = before;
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
});
