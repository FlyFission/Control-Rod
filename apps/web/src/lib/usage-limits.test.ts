import { describe, expect, it } from "vitest";
import type { LocalInferenceReport, UsageProvider, UsageWindow } from "../api/types.js";
import {
  allReservesDepleted,
  councilReadiness,
  ownAge,
  providerName,
  readWindow,
  runsOutBefore,
  sortBySoonestToRunOut,
  windowLabel,
  windowObservedAt,
} from "./usage-limits.js";

const NOW = Date.parse("2026-11-24T12:00:00.000Z");
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(NOW + ms).toISOString();

describe("usage pace", () => {
  // A 10-hour window resetting in 4h: 6h elapsed now. At the reading (2h ago) 4h had elapsed.
  const w: UsageWindow = { id: "five_hour", window_minutes: 600, used_percent: 50, resets_at: iso(4 * HOUR) };

  it("judges pace at the reading's time while the countdown uses now", () => {
    const atNow = readWindow(w, NOW);
    const seen = readWindow(w, NOW, iso(-2 * HOUR));
    expect(atNow.timeLeft).toBeCloseTo(0.4);
    expect(seen.timeLeft).toBeCloseTo(0.6);
    expect(seen.resetsInMs).toBe(4 * HOUR);
    // 50% used in 4h would last 4 more hours: out 2h after the reading, 2h before reset... judged at the reading.
    expect(runsOutBefore(w, seen)).toBe(2 * HOUR);
    // Judged at now (6h elapsed) the same numbers would look better: 6h left of reserve against 4h left.
    expect(runsOutBefore(w, atNow)).toBeNull();
  });

  it("never looks past now, and falls back to now when no time is given", () => {
    expect(readWindow(w, NOW, iso(3 * HOUR)).timeLeft).toBeCloseTo(0.4);
    expect(readWindow(w, NOW, "garbage").timeLeft).toBeCloseTo(0.4);
  });
});

describe("window labels", () => {
  it("come from the window id only", () => {
    expect(windowLabel({ id: "seven_day_opus", used_percent: 1, label: "x" } as UsageWindow)).toBe("7-day, Opus");
    expect(windowLabel({ id: "tertiary", used_percent: 1 })).toBe("Third window");
    expect(windowLabel({ id: "primary", used_percent: 1 })).toBe("Primary window");
  });
});

describe("window freshness", () => {
  const p: UsageProvider = { id: "codex", source: "cli-log", observed_at: iso(-HOUR), windows: [] };
  const win = (observed_at?: string): UsageWindow => ({ id: "weekly", used_percent: 1, ...(observed_at ? { observed_at } : {}) });

  it("takes the window's time, then the provider's, then the report's", () => {
    expect(windowObservedAt(win(iso(-5)), p, iso(-9))).toBe(iso(-5));
    expect(windowObservedAt(win(), p, iso(-9))).toBe(iso(-HOUR));
    const { observed_at: _drop, ...bare } = p;
    expect(windowObservedAt(win(), bare, iso(-9))).toBe(iso(-9));
  });

  it("paces a window at its own reading time", () => {
    const w: UsageWindow = { id: "five_hour", window_minutes: 600, used_percent: 50, resets_at: iso(4 * HOUR), observed_at: iso(-2 * HOUR) };
    expect(readWindow(w, NOW, windowObservedAt(w, p)).timeLeft).toBeCloseTo(0.6);
    const { observed_at: _w, ...plain } = w;
    expect(readWindow(plain, NOW, windowObservedAt(plain, p)).timeLeft).toBeCloseTo(0.5);
  });

  it("states its own age only past a 10 minute gap", () => {
    expect(ownAge(win(iso(-HOUR - 9 * 60_000)), p, undefined, NOW)).toBeNull();
    expect(ownAge(win(iso(-HOUR - 11 * 60_000)), p, undefined, NOW)).toBe("as of 1 h ago");
    expect(ownAge(win(), p, undefined, NOW)).toBeNull();
  });
});

describe("Control Room v2 provider names and helpers", () => {
  it("formats display names for all 8 newly added providers", () => {
    expect(providerName("openrouter")).toBe("OpenRouter");
    expect(providerName("vertexai")).toBe("Vertex AI");
    expect(providerName("bedrock")).toBe("Bedrock");
    expect(providerName("deepseek")).toBe("DeepSeek");
    expect(providerName("qwen")).toBe("Qwen");
    expect(providerName("kimi")).toBe("Kimi");
    expect(providerName("ollama")).toBe("Ollama");
    expect(providerName("perplexity")).toBe("Perplexity");
  });

  it("sorts soonest-to-run-out ahead of lower raw reserve when burning faster", () => {
    // Provider A: 50% left, 5-hour window, 4h left -> 1h elapsed, 50% used -> runs out in 1h!
    const fastBurn: UsageProvider = {
      id: "claude",
      source: "cli-stream",
      windows: [{ id: "five_hour", window_minutes: 300, used_percent: 50, resets_at: iso(4 * HOUR) }],
    };
    // Provider B: 30% left, 7-day window (168h), 24h left -> 144h elapsed, 70% used -> runs out in ~61.7h
    const slowBurn: UsageProvider = {
      id: "codex",
      source: "cli-log",
      windows: [{ id: "seven_day", window_minutes: 10080, used_percent: 70, resets_at: iso(24 * HOUR) }],
    };
    const sorted = sortBySoonestToRunOut([slowBurn, fastBurn], NOW);
    expect(sorted.map((p) => p.id)).toEqual(["claude", "codex"]);
  });

  it("computes council readiness across vendor families and local generator", () => {
    const claude: UsageProvider = {
      id: "claude",
      source: "cli-stream",
      windows: [{ id: "five_hour", used_percent: 30, resets_at: iso(2 * HOUR) }],
    };
    const codex: UsageProvider = {
      id: "codex",
      source: "cli-log",
      windows: [{ id: "five_hour", used_percent: 40, resets_at: iso(2 * HOUR) }],
    };
    const localOnline: LocalInferenceReport = {
      read_at: iso(0),
      nodes: [{ engine: "omlx", status: "online", model_id: "qwen", tg_tps: 45 }],
    };

    const two = councilReadiness([claude, codex], NOW, { localInference: localOnline });
    expect(two.independentReady).toBe(true);
    expect(two.localOnline).toBe(true);
    expect(two.summary).toContain("2 independent families ready");
    expect(two.summary).toContain("local generator online");

    const onePaused = councilReadiness([claude, codex], NOW, { pausedIds: new Set(["codex"]) });
    expect(onePaused.independentReady).toBe(false);
    expect(onePaused.readyFamilies).toEqual(["Anthropic"]);
  });

  it("detects when all live reserves are depleted", () => {
    const depletedA: UsageProvider = {
      id: "claude",
      source: "cli-stream",
      windows: [{ id: "five_hour", used_percent: 100, status: "rejected", resets_at: iso(HOUR) }],
    };
    const depletedB: UsageProvider = {
      id: "codex",
      source: "cli-log",
      windows: [{ id: "five_hour", used_percent: 100, resets_at: iso(HOUR) }],
    };
    const healthy: UsageProvider = {
      id: "gemini",
      source: "codexbar",
      windows: [{ id: "daily", used_percent: 20, resets_at: iso(HOUR) }],
    };
    expect(allReservesDepleted([depletedA, depletedB], NOW)).toBe(true);
    expect(allReservesDepleted([depletedA, healthy], NOW)).toBe(false);
    expect(allReservesDepleted([], NOW)).toBe(false);
  });
});
