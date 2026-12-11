// Finding (Dec 11, live card runs): a card said author = Codex while Claude wrote it, and nothing on the card said so.
import { describe, expect, it } from "vitest";
import { cardFactsOf } from "../features/board/cardFacts.js";
import type { PackageView } from "../api/types.js";
import { seatSwapLines } from "./seatSwap.js";

describe("agent swaps in plain words", () => {
  it("says who wrote the card and why the chosen author didn't", () => {
    expect(seatSwapLines({ author_switch: { from: "codex", to: "claude", why: "needs an update" } })).toEqual(["Claude Code wrote this because Codex needs an update."]);
  });

  it("says who checked the card and why the chosen checker didn't, for either cause", () => {
    expect(seatSwapLines({ checker_switch: { from: "grok", to: "codex", reason: "unavailable", why: "is signed out" } })).toEqual(["Codex checked this because Grok is signed out."]);
    expect(seatSwapLines({ checker_switch: { from: "codex", to: "agy", reason: "usage-limit", until: "2026-12-10T13:43:00Z" } })).toEqual([
      "Codex's usage limit was used up, so Antigravity checked this instead.",
    ]);
  });

  it("puts the swap on the card face, not only in the drawer", () => {
    const view = { runs: [], package: { status: "in-work" }, author_switch: { from: "codex", to: "claude", why: "needs an update" } } as unknown as PackageView;
    expect(cardFactsOf(view, 0)?.swap).toEqual({ text: "Claude Code wrote this because Codex needs an update." });
    expect(cardFactsOf({ runs: [], package: { status: "in-work" } } as unknown as PackageView, 0)?.swap).toBeUndefined();
    expect(cardFactsOf(view, 0)?.standIns).toEqual({ author: { from: "codex", to: "claude" } });
  });
});
