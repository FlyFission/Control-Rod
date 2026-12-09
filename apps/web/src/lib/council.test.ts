import { describe, expect, it } from "vitest";
import { NOT_STARTED, councilLanes, laneCounts, laneWords, seatOf } from "./council.js";

const card = (o: Partial<{ column: string; author: string; checker: string; runActive: boolean; tone: string }>) => ({
  column: o.column ?? "in-work",
  author: o.author,
  checker: o.checker,
  runActive: o.runActive ?? false,
  next: { tone: o.tone ?? "wait" },
});

describe("council lanes", () => {
  it("seats a card with its checker during the check and its author otherwise", () => {
    expect(seatOf(card({ author: "claude", checker: "codex", column: "agent-check" }))).toBe("codex");
    expect(seatOf(card({ author: "claude", checker: "codex" }))).toBe("claude");
    expect(seatOf(card({}))).toBe(NOT_STARTED);
  });

  it("counts working and needs-you without overlap", () => {
    const c = laneCounts([card({ runActive: true, tone: "needs" }), card({ tone: "needs" }), card({ tone: "block" }), card({})]);
    expect(c).toEqual({ working: 1, needsYou: 2 });
    expect(laneWords(c)).toBe("1 working · 2 need you");
    expect(laneWords({ working: 0, needsYou: 1 })).toBe("1 needs you");
    expect(laneWords({ working: 0, needsYou: 0 })).toBe("");
  });

  it("never counts a queued run that waits on something other than a free agent as working", () => {
    expect(laneCounts([{ ...card({ runActive: true }), runUnderway: false }, card({ runActive: true })])).toEqual({ working: 1, needsYou: 0 });
  });

  it("puts lanes that need you first and Not started last, leaving out empty agents", () => {
    const lanes = councilLanes([
      card({}),
      card({ author: "codex", runActive: true }),
      card({ author: "claude", tone: "needs" }),
      card({ author: "grok" }),
    ]);
    expect(lanes.map((l) => l.key)).toEqual(["claude", "codex", "grok", NOT_STARTED]);
    expect(lanes.at(-1)?.label).toBe("Not started");
  });
});
