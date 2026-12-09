import { describe, expect, it } from "vitest";
import { selfCheck } from "./selfCheck.js";

describe("an agent that checks its own work", () => {
  const choosable = ["claude", "codex", "agy", "grok"];

  it("is nothing to say when the author and the checker differ, or either is unknown", () => {
    expect(selfCheck("claude", "codex", ["claude", "codex"], choosable)).toBeNull();
    expect(selfCheck(undefined, "codex", ["codex"], choosable)).toBeNull();
    expect(selfCheck("claude", undefined, ["claude"], choosable)).toBeNull();
  });

  it("offers the first other agent that is ready, in the picker's order", () => {
    expect(selfCheck("claude", "claude", ["claude", "grok", "codex"], choosable)).toEqual({ agent: "claude", instead: "codex" });
    expect(selfCheck("codex", "codex", ["codex", "claude"], choosable)).toEqual({ agent: "codex", instead: "claude" });
  });

  it("offers no swap when no other agent is ready, or the ready one is not in the picker", () => {
    expect(selfCheck("claude", "claude", ["claude"], choosable)).toEqual({ agent: "claude" });
    expect(selfCheck("claude", "claude", ["claude", "fake"], choosable)).toEqual({ agent: "claude" });
  });
});
