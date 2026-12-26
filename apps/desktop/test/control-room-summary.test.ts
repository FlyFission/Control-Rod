import { describe, expect, it, vi } from "vitest";
import { normalizeControlRoomSummary } from "../src/main/control-room-summary.js";

vi.mock("electron", () => ({
  app: { isReady: () => false },
  BrowserWindow: class {},
  Tray: class {},
  screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
  nativeImage: { createFromBuffer: () => ({ isEmpty: () => false, setTemplateImage: vi.fn() }) },
}));

const { buildTrayState } = await import("../src/main/tray.js");

const now = Date.parse("2026-12-03T01:00:00Z");

/** A payload shaped as `ControlRoomSummary` in spec/api.tsp, as services/api returns it. */
function wire(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    read_at: "2026-12-03T00:59:00.000Z",
    scram: { active: false, drill: false },
    waiting_on_you: 2,
    active_runs: 2,
    held_cards: 0,
    lowest_reserve: { provider_id: "codex", window_id: "seven_day", remaining_percent: 12, resets_at: "2026-12-05T00:00:00.000Z" },
    providers: [
      {
        id: "claude",
        source: "codexbar",
        observed_at: "2026-12-03T00:58:00.000Z",
        plan: "max",
        windows: [
          { id: "five_hour", window_minutes: 300, used_percent: 38, resets_at: "2026-12-03T03:00:00.000Z" },
          { id: "seven_day", window_minutes: 10080, used_percent: 61.4, resets_at: "2026-12-06T00:00:00.000Z" },
        ],
      },
      {
        id: "codex",
        source: "cli-log",
        windows: [{ id: "seven_day", window_minutes: 10080, used_percent: 88, resets_at: "2026-12-05T00:00:00.000Z" }],
      },
      { id: "grok", source: "none", windows: [] },
      {
        id: "agy",
        source: "codexbar",
        windows: [{ id: "daily", used_percent: 10, status: "rejected", resets_at: "2026-12-03T08:00:00.000Z" }],
      },
    ],
    local_inference: {
      read_at: "2026-12-03T00:59:00.000Z",
      nodes: [
        { engine: "omlx", status: "offline" },
        { engine: "omlx", status: "online", model_id: "qwen3-coder-30b", tg_tps: 58.4, kv_cache_hit_ratio: 0.76 },
      ],
    },
    ...overrides,
  };
}

describe("normalizeControlRoomSummary", () => {
  it("reads each provider's reserve from its lowest live window", () => {
    const s = normalizeControlRoomSummary(wire(), now);
    expect(s?.providers).toEqual([
      { id: "claude", left_percent: 39, resets_at: "2026-12-06T00:00:00.000Z", tone: "ok", paused: false },
      { id: "codex", left_percent: 12, resets_at: "2026-12-05T00:00:00.000Z", tone: "needs", paused: false },
      { id: "grok", left_percent: null, tone: "ok", paused: false },
      { id: "agy", left_percent: 0, resets_at: "2026-12-03T08:00:00.000Z", tone: "stuck", paused: false },
    ]);
  });

  it("picks the lowest reserve across providers, a refused window counting as zero", () => {
    const s = normalizeControlRoomSummary(wire(), now);
    expect(s?.lowest_reserve).toMatchObject({ provider_id: "agy", window_id: "daily", left_percent: 0, tone: "stuck" });
  });

  it("ignores a window that has already reset", () => {
    const s = normalizeControlRoomSummary(
      wire({
        providers: [
          {
            id: "claude",
            source: "codexbar",
            windows: [
              { id: "five_hour", used_percent: 99, resets_at: "2026-12-03T00:30:00.000Z" },
              { id: "seven_day", used_percent: 40, resets_at: "2026-12-06T00:00:00.000Z" },
            ],
          },
        ],
      }),
      now,
    );
    expect(s?.providers[0]?.left_percent).toBe(60);
    expect(s?.lowest_reserve?.window_id).toBe("seven_day");
  });

  it("flags a window burning ahead of pace", () => {
    // Five-hour window, two hours in, 70% used: runs out well before the reset.
    const s = normalizeControlRoomSummary(
      wire({
        providers: [
          {
            id: "claude",
            source: "codexbar",
            observed_at: "2026-12-03T01:00:00.000Z",
            windows: [{ id: "five_hour", window_minutes: 300, used_percent: 70, resets_at: "2026-12-03T04:00:00.000Z" }],
          },
        ],
      }),
      now,
    );
    expect(s?.lowest_reserve?.ahead_of_pace).toBe(true);
  });

  it("shows the online local generator node", () => {
    const s = normalizeControlRoomSummary(wire(), now);
    expect(s?.local_inference).toEqual({
      engine: "omlx",
      status: "online",
      model_id: "qwen3-coder-30b",
      tg_tps: 58.4,
      kv_cache_hit_ratio: 0.76,
    });
  });

  it("fails closed on a payload that is not a summary", () => {
    expect(normalizeControlRoomSummary(null, now)).toBeNull();
    expect(normalizeControlRoomSummary({ providers: [] }, now)).toBeNull();
    expect(normalizeControlRoomSummary("nope", now)).toBeNull();
  });

  it("feeds the tray real numbers end to end", () => {
    const state = buildTrayState(normalizeControlRoomSummary(wire(), now), now);
    expect(state.providers.map((p) => [p.name, p.leftPercent])).toEqual([
      ["Claude Code", 39],
      ["Codex", 12],
      ["Grok CLI", null],
      ["Antigravity", 0],
    ]);
    expect(state.title).toContain("0%");
    expect(state.title).toContain("58t/s");
    expect(state.localInference?.online).toBe(true);
  });
});
