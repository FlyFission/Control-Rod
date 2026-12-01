import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  evaluateQuotaAlerts,
  type ControlRoomSummary,
} from "../src/main/notifications.js";

// Mock Electron runtime symbols so tray pure helpers and icon builders can run under Node/Vitest.
vi.mock("electron", () => ({
  app: { isReady: () => false },
  BrowserWindow: class {},
  Tray: class {},
  screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
  nativeImage: {
    createFromBuffer: (buf: Buffer) => ({
      isEmpty: () => buf.length === 0,
      setTemplateImage: vi.fn(),
    }),
  },
}));

const {
  buildFuelRodTrayPng,
  buildFuelRodTraySvg,
  buildTrayState,
  formatShortCountdown,
} = await import("../src/main/tray.js");

function makeSummary(overrides: Partial<ControlRoomSummary> = {}): ControlRoomSummary {
  return {
    read_at: "2026-11-29T01:00:00Z",
    scram: { active: false, drill: false },
    waiting_on_you: 0,
    active_runs: 1,
    held_cards: 0,
    lowest_reserve: {
      provider_id: "claude",
      window_id: "five_hour",
      left_percent: 84,
      resets_at: "2026-11-29T03:00:00Z",
      tone: "ok",
      ahead_of_pace: false,
    },
    providers: [
      {
        id: "claude",
        left_percent: 84,
        resets_at: "2026-11-29T03:00:00Z",
        tone: "ok",
        paused: false,
      },
      {
        id: "codex",
        left_percent: 92,
        resets_at: "2026-11-29T05:00:00Z",
        tone: "ok",
        paused: false,
      },
    ],
    ...overrides,
  };
}

describe("buildTrayState", () => {
  const now = Date.parse("2026-11-29T01:00:00Z");

  it("fails closed into a calm Offline state when summary is null", () => {
    const state = buildTrayState(null, now);
    expect(state.online).toBe(false);
    expect(state.statusText).toBe("Offline");
    expect(state.statusTone).toBe("offline");
    expect(state.providers).toEqual([]);
    expect(state.icon.offline).toBe(true);
    expect(state.icon.scramActive).toBe(false);
    expect(state.icon.hasWaiting).toBe(false);
  });

  it("formats nominal reserve, local oMLX throughput, and waiting-on-you badge", () => {
    const state = buildTrayState(
      makeSummary({
        waiting_on_you: 2,
        local_inference: {
          engine: "omlx",
          status: "online",
          model_id: "qwen3-coder-30b",
          tg_tps: 58.4,
          kv_cache_hit_ratio: 0.76,
        },
      }),
      now,
    );

    expect(state.online).toBe(true);
    expect(state.statusTone).toBe("needs");
    expect(state.statusText).toBe("2 waiting on you");
    expect(state.title).toContain("84%");
    expect(state.title).toContain("58t/s");
    expect(state.title).toContain("● 2");
    expect(state.localInference).toEqual({
      engine: "omlx",
      status: "online",
      online: true,
      modelId: "qwen3-coder-30b",
      tgTps: 58,
      kvCachePct: 76,
    });
    expect(state.providers[0]).toMatchObject({
      id: "claude",
      name: "Claude Code",
      leftPercent: 84,
      resetsIn: "2h",
      tone: "ok",
      paused: false,
    });
    expect(state.icon).toEqual({
      fillPercent: 84,
      scramActive: false,
      hasWaiting: true,
      offline: false,
    });
  });

  it("reflects SCRAM and DRILL states unmistakably", () => {
    const realScram = buildTrayState(makeSummary({ scram: { active: true, drill: false } }), now);
    expect(realScram.scramActive).toBe(true);
    expect(realScram.scramDrill).toBe(false);
    expect(realScram.statusTone).toBe("stuck");
    expect(realScram.statusText).toBe("SCRAM");
    expect(realScram.title).toContain("SCRAM");
    expect(realScram.icon.scramActive).toBe(true);

    const drillScram = buildTrayState(makeSummary({ scram: { active: true, drill: true } }), now);
    expect(drillScram.scramActive).toBe(true);
    expect(drillScram.scramDrill).toBe(true);
    expect(drillScram.statusTone).toBe("needs");
    expect(drillScram.statusText).toBe("DRILL SCRAM");
    expect(drillScram.title).toContain("DRILL");
  });

  it("formats countdown durations cleanly", () => {
    expect(formatShortCountdown("2026-11-29T01:42:00Z", now)).toBe("42m");
    expect(formatShortCountdown("2026-11-29T03:15:00Z", now)).toBe("2h 15m");
    expect(formatShortCountdown("2026-12-01T04:00:00Z", now)).toBe("2d 3h");
    expect(formatShortCountdown(undefined, now)).toBeNull();
  });
});

describe("machined fuel-rod icon builders", () => {
  it("renders valid PNG headers at 18x18 and 22x22 and varies pixels by state", () => {
    const nominal = buildFuelRodTrayPng({ fillPercent: 80, scramActive: false, hasWaiting: false, offline: false, size: 22 });
    const scram = buildFuelRodTrayPng({ fillPercent: 80, scramActive: true, hasWaiting: false, offline: false, size: 22 });
    const waiting = buildFuelRodTrayPng({ fillPercent: 80, scramActive: false, hasWaiting: true, offline: false, size: 18 });

    // Valid PNG magic header.
    expect(nominal.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(waiting.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    expect(nominal.equals(scram)).toBe(false);
  });

  it("renders SVG fuel-rod geometry with waiting indicator dot and SCRAM floor bar", () => {
    const svgWait = buildFuelRodTraySvg({ fillPercent: 40, scramActive: false, hasWaiting: true, offline: false, size: 22 });
    expect(svgWait).toContain('width="22" height="22"');
    expect(svgWait).toContain('fill="#FFB020"');

    const svgScram = buildFuelRodTraySvg({ fillPercent: 40, scramActive: true, hasWaiting: false, offline: false, size: 18 });
    expect(svgScram).toContain('width="18" height="18"');
    expect(svgScram).not.toContain('fill="#FFB020"');
    expect(svgScram).toContain('y="17"');
  });
});

describe("evaluateQuotaAlerts", () => {
  it("establishes baseline on first snapshot and ignores idle threshold crossings", () => {
    const first = makeSummary({
      active_runs: 0,
      held_cards: 0,
      lowest_reserve: {
        provider_id: "claude",
        window_id: "five_hour",
        left_percent: 15,
        tone: "needs",
        ahead_of_pace: false,
      },
    });
    expect(evaluateQuotaAlerts(null, first)).toEqual([]);

    const prevIdle = makeSummary({ active_runs: 0, held_cards: 0 });
    expect(evaluateQuotaAlerts(prevIdle, first)).toEqual([]);
  });

  it("fires <=20% and <=5% edge alerts only when active_runs > 0 or held_cards > 0", () => {
    const prev = makeSummary({
      active_runs: 2,
      lowest_reserve: {
        provider_id: "claude",
        window_id: "five_hour",
        left_percent: 24,
        tone: "ok",
        ahead_of_pace: false,
      },
    });
    const crossed20 = makeSummary({
      active_runs: 2,
      lowest_reserve: {
        provider_id: "claude",
        window_id: "five_hour",
        left_percent: 19,
        tone: "needs",
        ahead_of_pace: false,
      },
    });
    const alerts20 = evaluateQuotaAlerts(prev, crossed20);
    expect(alerts20).toHaveLength(1);
    expect(alerts20[0]!.title).toContain("margin low (19% left)");
    expect(alerts20[0]!.route).toBe("/control-room");

    // Staying below 20% does not repeat the 20% alert.
    const stillLow = makeSummary({
      active_runs: 2,
      lowest_reserve: {
        provider_id: "claude",
        window_id: "five_hour",
        left_percent: 14,
        tone: "needs",
        ahead_of_pace: false,
      },
    });
    expect(evaluateQuotaAlerts(crossed20, stillLow)).toEqual([]);

    // Crossing <= 5% fires the critical alert.
    const crossed5 = makeSummary({
      active_runs: 0,
      held_cards: 1,
      lowest_reserve: {
        provider_id: "claude",
        window_id: "five_hour",
        left_percent: 4,
        tone: "stuck",
        ahead_of_pace: false,
      },
    });
    const alerts5 = evaluateQuotaAlerts(stillLow, crossed5);
    expect(alerts5).toHaveLength(1);
    expect(alerts5[0]!.title).toContain("margin critical (4% left)");
  });

  it("fires refueling-complete alert when held_cards drops after reserve recovery", () => {
    const beforeReset = makeSummary({
      active_runs: 0,
      held_cards: 3,
      lowest_reserve: {
        provider_id: "claude",
        window_id: "five_hour",
        left_percent: 0,
        resets_at: "2026-11-29T02:00:00Z",
        tone: "stuck",
        ahead_of_pace: false,
      },
      providers: [{ id: "claude", left_percent: 0, resets_at: "2026-11-29T02:00:00Z", tone: "stuck", paused: false }],
    });
    const afterReset = makeSummary({
      active_runs: 2,
      held_cards: 0,
      lowest_reserve: {
        provider_id: "claude",
        window_id: "five_hour",
        left_percent: 100,
        resets_at: "2026-11-29T07:00:00Z",
        tone: "ok",
        ahead_of_pace: false,
      },
      providers: [{ id: "claude", left_percent: 100, resets_at: "2026-11-29T07:00:00Z", tone: "ok", paused: false }],
    });

    const alerts = evaluateQuotaAlerts(beforeReset, afterReset);
    expect(alerts.some((a) => a.title === "Refueling complete — held cards resumed")).toBe(true);
  });

  it("fires ahead-of-pace alert on false -> true transition during an active shift", () => {
    const prev = makeSummary({
      active_runs: 1,
      lowest_reserve: {
        provider_id: "codex",
        window_id: "five_hour",
        left_percent: 62,
        tone: "ok",
        ahead_of_pace: false,
      },
    });
    const next = makeSummary({
      active_runs: 1,
      lowest_reserve: {
        provider_id: "codex",
        window_id: "five_hour",
        left_percent: 58,
        tone: "ok",
        ahead_of_pace: true,
      },
    });
    const alerts = evaluateQuotaAlerts(prev, next);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.title).toBe("Codex burn rate ahead of pace");

    // No repeat while remaining ahead_of_pace.
    expect(evaluateQuotaAlerts(next, next)).toEqual([]);
  });
});

describe("tray-popover.html asset", () => {
  it("contains Quick View controls for Control Room, Inbox, and SCRAM", () => {
    const testDir = dirname(fileURLToPath(import.meta.url));
    const html = readFileSync(join(resolve(testDir, ".."), "renderer", "tray-popover.html"), "utf8");
    expect(html).toContain("/control-room");
    expect(html).toContain("/inbox");
    expect(html).toContain("/plant");
    expect(html).toContain("Fuel reserves");
    expect(html).toContain("On-site generator");
  });
});
