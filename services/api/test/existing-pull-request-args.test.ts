import { describe, expect, it } from "vitest";
import { existingPullRequestListArgs } from "../src/repo-publish.js";

describe("existingPullRequestListArgs", () => {
  it("filters by branch name, not owner:branch", () => {
    const args = existingPullRequestListArgs("FlyFission", "Control-Rod", "feat/github-sign-off-status");
    expect(args[args.indexOf("--head") + 1]).toBe("feat/github-sign-off-status");
    expect(args.join(" ")).not.toContain("FlyFission:feat/github-sign-off-status");
  });
});
