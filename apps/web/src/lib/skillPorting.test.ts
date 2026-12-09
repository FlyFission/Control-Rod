import { describe, expect, it } from "vitest";
import { normalizeRepoInput, parseSkillMarkdown } from "./skillPorting.js";

describe("skillPorting", () => {
  it("parses YAML frontmatter, stage hint, description, and deterministic digest from SKILL.md", () => {
    const raw = [
      "---",
      "name: security-audit",
      "description: Verify threat boundaries and auth checks before merge.",
      "stage: check",
      "license: MIT",
      "---",
      "",
      "# Security Audit",
      "",
      "Check all endpoints for auth enforcement.",
    ].join("\n");

    const parsed = parseSkillMarkdown(raw, "skills/security-audit/SKILL.md");
    expect(parsed.skill).toBe("security-audit");
    expect(parsed.label).toBe("Security Audit");
    expect(parsed.defaultStage).toBe("check");
    expect(parsed.license).toBe("MIT");
    expect(parsed.description).toMatch(/threat boundaries/i);
    expect(parsed.digest).toMatch(/^sha256:[0-9a-f]{16}$/);
  });

  it("infers stage from filename when frontmatter is absent", () => {
    const parsed = parseSkillMarkdown("# Plan Architecture\nWrite a clear design plan.", "plan-architecture.md");
    expect(parsed.skill).toBe("plan-architecture");
    expect(parsed.defaultStage).toBe("plan");
  });

  it("trims GitHub owner/repo shorthand and URLs without embedding remote hosts", () => {
    expect(normalizeRepoInput("  FlyFission/universal-skills  ")).toBe("FlyFission/universal-skills");
    expect(normalizeRepoInput("https://github.com/obra/superpowers")).toBe("https://github.com/obra/superpowers");
  });
});
