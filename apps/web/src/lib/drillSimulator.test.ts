import { describe, expect, it } from "vitest";
import { agentRows } from "./agents.js";
import { buildCouncilFlow } from "./councilFlow.js";
import { DEFAULT_DRILL_SCENARIO, simulateCouncilDrill } from "./drillSimulator.js";

const threeReadyRows = agentRows(
  [
    { runtime: "claude", ready: true, version: "1", login_checked: true },
    { runtime: "codex", ready: true, version: "1", login_checked: true },
    { runtime: "agy", ready: true, version: "1", login_checked: true },
  ] as never,
  { reported: true, reported_at: "2026-11-24T17:00:00Z", platform: "darwin", probes: [], checkers: [], tiers: [], local_rule: "", pins: [] } as never,
  { confirmed: true, seats: [], check_in: "start-and-merge" } as never,
);

describe("simulateCouncilDrill", () => {
  it("traces the happy path through primary author and blind checker to acceptance", () => {
    const flow = buildCouncilFlow(threeReadyRows, "start-and-merge", "Pocock");
    const trace = simulateCouncilDrill(flow, DEFAULT_DRILL_SCENARIO);

    expect(trace.outcome).toBe("accepted");
    expect(trace.activeStepIds.has("plan")).toBe(true);
    expect(trace.activeStepIds.has("pick")).toBe(true);
    expect(trace.activeStepIds.has("author")).toBe(true);
    expect(trace.activeStepIds.has("check")).toBe(true);
    expect(trace.activeStepIds.has("verdict")).toBe(true);
    expect(trace.activeStepIds.has("merge")).toBe(true);
    expect(trace.activeStepIds.has("ship")).toBe(true);
    expect(trace.activeStepIds.has("fallback")).toBe(false);
    expect(trace.activeStepIds.has("dispute")).toBe(false);
    expect(trace.stepOrder.get("ask")).toBe(1);
    expect(trace.stopsTriggered.length).toBeGreaterThanOrEqual(2);
  });

  it("routes through stand-in author and independent vendor blind checker when author is unavailable", () => {
    const flow = buildCouncilFlow(threeReadyRows, "start-and-merge", "Pocock");
    const trace = simulateCouncilDrill(flow, {
      authorUnavailable: true,
      checkFailures: 1,
      touchesTrustSurface: false,
    });

    expect(trace.outcome).toBe("accepted");
    expect(trace.activeStepIds.has("fallback")).toBe(true);
    expect(trace.activeStepIds.has("see-fallback")).toBe(true);
    expect(trace.activeStepIds.has("fallback-check")).toBe(true);
    expect(trace.activeStepIds.has("author")).toBe(false);
    expect(trace.summary).toMatch(/steps in/i);
    expect(trace.summary).toMatch(/1 send-back/i);
  });

  it("escalates to dispute after 3 blind-check failures and flags trust surface", () => {
    const flow = buildCouncilFlow(threeReadyRows, "start-and-merge", "Pocock");
    const trace = simulateCouncilDrill(flow, {
      authorUnavailable: false,
      checkFailures: 3,
      touchesTrustSurface: true,
    });

    expect(trace.outcome).toBe("dispute");
    expect(trace.activeStepIds.has("dispute")).toBe(true);
    expect(trace.activeStepIds.has("merge")).toBe(false);
    expect(trace.stopsTriggered.some((s) => /CODEOWNERS/i.test(s))).toBe(true);
  });
});
