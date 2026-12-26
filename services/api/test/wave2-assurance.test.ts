import { describe, expect, it } from "vitest";
import { admitsDecidingChecker } from "../src/disclosure.js";
import { countedProvider, harnessName } from "../src/run-attestation.js";
import { distinctFamily, verifyO6CheckerQuorum } from "../src/runtimes.js";

describe("Wave 2 multi-CLI assurance and O6 quorum", () => {
  it("admitsDecidingChecker refuses a runtime Control Rod no longer registers, such as ollama", () => {
    // Ollama was removed; a stale seat or provider naming it is refused on every lane and grade.
    expect(admitsDecidingChecker("proprietary", "ollama", "standard")).toBe(false);
    expect(admitsDecidingChecker("public", "ollama", "standard")).toBe(false);
    expect(admitsDecidingChecker("proprietary", "ollama", "safety")).toBe(false);
    expect(admitsDecidingChecker("proprietary", "ollama", "material")).toBe(false);
    expect(admitsDecidingChecker("public", "grok", "safety")).toBe(true);
  });

  it("verifyO6CheckerQuorum enforces distinct vendor families and 2-of-2 for safety", () => {
    expect(distinctFamily("claude", "claude")).toBe(false);
    expect(distinctFamily("claude", "grok")).toBe(true);
    // OpenCode can serve any vendor's model, and ollama is no longer registered: neither counts as a distinct family.
    expect(distinctFamily("claude", "opencode")).toBe(false);
    expect(distinctFamily("claude", "ollama")).toBe(false);
    expect(distinctFamily("unknown-cli", "codex")).toBe(false);
    expect(verifyO6CheckerQuorum("claude", ["codex", "opencode"], "safety").ok).toBe(false);
    expect(verifyO6CheckerQuorum("claude", ["claude"], "standard").ok).toBe(false);
    expect(verifyO6CheckerQuorum("claude", ["codex"], "standard").ok).toBe(true);
    expect(verifyO6CheckerQuorum("claude", ["codex"], "safety").ok).toBe(false);
    expect(verifyO6CheckerQuorum("claude", ["codex", "grok"], "safety").ok).toBe(true);
  });

  it("harnessName passes OpenCode and unregistered runtimes through, and neither counts", () => {
    for (const r of ["opencode", "ollama"]) {
      expect(harnessName(r)).toBe(r);
      expect(countedProvider(r)).toBe(false);
    }
    // Antigravity and Grok CLI run confined on macOS, so their pre-checks count.
    expect(harnessName("antigravity")).toBe("agy");
    expect(countedProvider("agy")).toBe(true);
    expect(harnessName("xai")).toBe("grok");
    expect(countedProvider("grok")).toBe(true);
  });
});
