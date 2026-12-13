import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw/http";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { UsageProvider } from "../api/types.js";
import { renderPage } from "../test/render.js";
import { server } from "../test/server.js";
import { ControlRoomToggle } from "./ControlRoomToggle.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

const win = (used: number, resetsIn = DAY) => [{ id: "seven_day" as const, window_minutes: 10080, used_percent: used, resets_at: at(resetsIn) }];
const seat = (id: UsageProvider["id"], used: number): UsageProvider => ({ id, source: "codexbar", observed_at: at(-MIN), windows: win(used) });

function serve(providers: UsageProvider[], over: Record<string, unknown> = {}, paused: string[] = []) {
  const summary = { read_at: at(0), scram: { active: false, drill: false }, waiting_on_you: 0, active_runs: 0, held_cards: 0, providers, ...over };
  server.use(
    http.get("*/control-room/summary", () => HttpResponse.json(summary)),
    http.get("*/runs/active", () => HttpResponse.json(Array.from({ length: Number(summary.active_runs) }, (_, i) => ({ id: `R-${i}`, package_id: "WP-1", package_revision: 1, role: "author", status: "running" })))),
    http.get("*/usage/limits", () =>
      HttpResponse.json({
        reported: true,
        read_at: at(0),
        providers,
        paused_providers: paused.map((id) => ({ provider_id: id, paused: true, paused_at: at(-HOUR), auto_resume_at_reset: true })),
      }),
    ),
  );
}

const readyProviders = [seat("codex", 100), seat("opencode-go", 100), seat("agy", 49), seat("grok", 32), seat("copilot", 3), { id: "claude", source: "none", windows: [] } as UsageProvider];

const button = () => screen.getByRole("button", { name: /^Control room/ });
const pip = () => button().querySelector(".cr-top-pip")!;

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("top-bar Control room chip", () => {
  it("counts the seats that are out, not the worst percentage, and stays amber while a seat is available", async () => {
    serve(readyProviders);
    await renderPage(<ControlRoomToggle active={false} keysOn={false} onToggle={() => {}} />);
    await waitFor(() => expect(screen.getByText("2 out")).toBeTruthy());
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.getByText("2 out").className).toContain("tone-needs");
    expect(button().className).toContain("tone-needs");
    expect(button().getAttribute("aria-label")).toBe("Control room: 2 of 6 seats out: Codex and opencode Go; 3 available");
  });

  it("goes red only when every seat that has a reading is out", async () => {
    serve([seat("codex", 100), seat("opencode-go", 100), { id: "claude", source: "none", windows: [] } as UsageProvider]);
    await renderPage(<ControlRoomToggle active={false} keysOn={false} onToggle={() => {}} />);
    await waitFor(() => expect(screen.getByText("2 out")).toBeTruthy());
    expect(screen.getByText("2 out").className).toContain("tone-stuck");
    expect(button().className).toContain("tone-stuck");
  });

  it("says 1 out for one seat, and 1 low when a seat is only running low", async () => {
    serve([seat("codex", 100), seat("agy", 20)]);
    await renderPage(<ControlRoomToggle active={false} keysOn={false} onToggle={() => {}} />);
    await waitFor(() => expect(screen.getByText("1 out")).toBeTruthy());
    cleanup();
    serve([seat("codex", 50), seat("agy", 85)]);
    await renderPage(<ControlRoomToggle active={false} keysOn={false} onToggle={() => {}} />);
    await waitFor(() => expect(screen.getByText("1 low")).toBeTruthy());
  });

  it("shows no fuel chip when every seat is available, falling back to the run count", async () => {
    serve([seat("codex", 10), seat("claude", 10)], { active_runs: 3 });
    await renderPage(<ControlRoomToggle active={false} keysOn={false} onToggle={() => {}} />);
    await waitFor(() => expect(screen.getByText("3 runs")).toBeTruthy());
    expect(button().getAttribute("aria-label")).toBeNull();
    expect(button().className).toContain("tone-ok");
  });

  it("keeps SCRAM ahead of the seat count", async () => {
    serve(readyProviders);
    await renderPage(<ControlRoomToggle active={false} keysOn={false} onToggle={() => {}} scrams={[{ scram: { drill: false } }]} />);
    await waitFor(() => expect(screen.getByText("SCRAM")).toBeTruthy());
    expect(screen.queryByText("2 out")).toBeNull();
    expect(button().getAttribute("aria-label")).toBeNull();
  });

  it("pulses the dot while an out seat is unacknowledged, and stops once it is acknowledged", async () => {
    serve(readyProviders);
    await renderPage(<ControlRoomToggle active={false} keysOn={false} onToggle={() => {}} />);
    await waitFor(() => expect(pip().className).toContain("is-new"));
    // Acknowledging the outages (as the seat strip does) quiets the dot.
    const { acknowledgeOutage } = await import("../lib/seatAck.js");
    const out = (await import("../lib/seats.js")).deriveSeats({ providers: readyProviders, now: Date.now() }).filter((s) => s.state === "out");
    for (const s of out) acknowledgeOutage(s.outageKey!);
    await waitFor(() => expect(pip().className).not.toContain("is-new"));
  });

  it("reads the Inbox count it is given, not the control-room summary", async () => {
    let summaryReads = 0;
    serve([seat("codex", 10)]);
    server.use(http.get("*/control-room/summary", () => {
      summaryReads++;
      return HttpResponse.json({});
    }));
    await renderPage(<ControlRoomToggle active={false} keysOn={false} onToggle={() => {}} waiting={2} />);
    await waitFor(() => expect(button().className).toContain("tone-needs"));
    expect(summaryReads).toBe(0);
  });

  it("still toggles", async () => {
    let n = 0;
    serve(readyProviders);
    await renderPage(<ControlRoomToggle active={false} keysOn={false} onToggle={() => n++} />);
    fireEvent.click(button());
    expect(n).toBe(1);
  });
});
