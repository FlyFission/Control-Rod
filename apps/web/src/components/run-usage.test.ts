import { describe, expect, it } from "vitest";
import type { NormalizedEvent } from "../api/types.js";
import { compactCount, runTokens, tokensText } from "./run-usage.js";

const u = (input: number, output: number, cumulative = false): { event: NormalizedEvent } => ({ event: { kind: "usage", at: "t", input_tokens: input, output_tokens: output, ...(cumulative ? { cumulative } : {}) } as NormalizedEvent });
const dropped = { event: { kind: "dropped", at: "t", dropped: 3 } as NormalizedEvent };

describe("runTokens", () => {
  it("takes the run's own cumulative count, and never adds the steps to it", () => {
    expect(runTokens([u(10, 5), u(12, 6), u(100, 30, true)], "claude")).toEqual({ input: 100, output: 30 });
    expect(runTokens([u(100, 30, true), u(1, 1)], "agy")).toEqual({ input: 100, output: 30 });
  });
  it("uses the latest cumulative count", () => {
    expect(runTokens([u(1, 1, true), u(5, 5, true)], "claude")).toEqual({ input: 5, output: 5 });
  });
  it("does not add up a live Claude run, whose messages repeat their usage once per content block", () => {
    expect(runTokens([u(10, 5), u(10, 5)], "claude")).toBeNull();
  });
  it("adds up Codex turns, one count each", () => {
    expect(runTokens([u(100, 9), u(50, 4)], "codex")).toEqual({ input: 150, output: 13 });
  });
  it("shows nothing for an unknown runtime without a cumulative count, or when events were dropped", () => {
    expect(runTokens([u(1, 1)], "newcli")).toBeNull();
    expect(runTokens([u(100, 9), dropped, u(50, 4)], "codex")).toBeNull();
    expect(runTokens([], "claude")).toBeNull();
  });
});

describe("tokensText", () => {
  it("reads compactly", () => {
    expect([950, 1000, 12_400, 99_950, 250_000, 1_200_000].map(compactCount)).toEqual(["950", "1k", "12.4k", "100k", "250k", "1.2M"]);
    expect(tokensText({ input: 12_400, output: 3100 })).toBe("12.4k in · 3.1k out");
  });
});
