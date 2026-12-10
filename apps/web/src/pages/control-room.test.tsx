import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw/http";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import type { UsageLimitsView } from "../api/types.js";
import { renderPage } from "../test/render.js";
import { server } from "../test/server.js";
import { LAYOUT_KEY } from "../lib/control-room-layout.js";
import { ControlRoom } from "./ControlRoom.js";

const NOW = Date.parse("2026-11-24T12:00:00.000Z");
const at = (ms: number) => new Date(NOW + ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;

function view(over: Partial<UsageLimitsView> = {}): UsageLimitsView {
  return {
    reported: true,
    read_at: at(0),
    providers: [
      {
        id: "codex",
        source: "cli-log",
        observed_at: at(-14 * MIN),
        plan: "plus",
        windows: [
          { id: "five_hour", window_minutes: 300, used_percent: 11, resets_at: at(2 * HOUR + 11 * MIN), status: "allowed" },
          { id: "seven_day", window_minutes: 10080, used_percent: 88, resets_at: at(4 * 24 * HOUR + 23 * HOUR) },
        ],
      },
      {
        id: "claude",
        source: "cli-stream",
        observed_at: at(-2 * MIN),
        windows: [{ id: "seven_day_opus", used_percent: 98, resets_at: at(3 * HOUR), status: "warning" }],
      },
      { id: "grok", source: "none", windows: [] },
      { id: "opencode", source: "none", windows: [] },
      { id: "agy", source: "none", windows: [] },
    ],
    ...over,
  };
}

function probe(id: string, installed: boolean, auth: "signed-in" | "signed-out" | "unknown") {
  return { id, display_name: id, installed, auth, roles: [] };
}

function serve(body: UsageLimitsView | { status: number }, probes: ReturnType<typeof probe>[] = []) {
  server.use(
    http.get("*/subscriptions", () =>
      HttpResponse.json({ reported: probes.length > 0, probes, checkers: [], tiers: [], local_rule: "", pins: [] }),
    ),
  );
  server.use(http.get("*/usage/limits", () => ("status" in body ? HttpResponse.json({ message: "down" }, { status: body.status }) : HttpResponse.json(body))));
  server.use(http.get("*/metrics", () => HttpResponse.json({ packages_accepted: 3, first_pass_accepted: 2, findings_caught_before_review: 5, quick_answers: 4 })));
}

async function expectClean(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: { "color-contrast": { enabled: false } },
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
  });
  expect(results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join("; ")})`)).toEqual([]);
}

const meter = (name: string) => screen.getByRole("meter", { name });

beforeEach(() => {
  // Only the clock is faked; timers and promises stay real so the query client and msw behave.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  window.localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
});

describe("control room: usage limits", () => {
  it("shows each window with percent left and when it resets", async () => {
    serve(view());
    await renderPage(<ControlRoom />);
    const five = await screen.findByRole("meter", { name: "Codex 5-hour window" });
    expect(five.getAttribute("aria-valuenow")).toBe("89");
    expect(five.getAttribute("aria-valuetext")).toBe("89 percent left, resets in 2 hours 11 minutes");
    // The seat strip repeats a seat's binding window, so read the rows inside the Usage limits card.
    const codex = within(screen.getByRole("region", { name: "Codex limits" }));
    expect(codex.getByText("89% left")).toBeTruthy();
    expect(codex.getByText("resets in 2h 11m")).toBeTruthy();
    expect(codex.getByText("12% left")).toBeTruthy();
    expect(codex.getByText("resets in 4d 23h")).toBeTruthy();
    expect(screen.getByText("plus")).toBeTruthy();
    expect(screen.getByText("as of 14 min ago, from Codex's session log")).toBeTruthy();
    expect(screen.getByText("as of 2 min ago, from Claude Code's run output")).toBeTruthy();
    expect(meter("Claude Code 7-day, Opus")).toBeTruthy();
  });

  it("draws the pace marker and says when the reserve is burning faster than time", async () => {
    serve(view());
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 7-day window" });
    expect(container.querySelectorAll(".cr-pace").length).toBe(2);
    expect(screen.getByText(/ahead of pace: runs out about 4d 16h before reset/)).toBeTruthy();
  });

  it("turns amber at 20% left and red at 5% left, and the words change with the colour", async () => {
    serve(
      view({
        providers: [
          {
            id: "codex",
            source: "cli-log",
            observed_at: at(-MIN),
            windows: [
              { id: "five_hour", used_percent: 50, resets_at: at(HOUR) },
              { id: "seven_day", used_percent: 80, resets_at: at(HOUR) },
              { id: "monthly", used_percent: 96, resets_at: at(HOUR) },
              { id: "primary", used_percent: 100, status: "rejected", resets_at: at(65 * MIN) },
            ],
          },
        ],
      }),
    );
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    const row = (name: string) => meter(name).closest(".cr-row") as HTMLElement;
    expect(row("Codex 5-hour window").className).toContain("tone-ok");
    expect(within(row("Codex 5-hour window")).queryByText(/running low|almost out|limit reached/i)).toBeNull();
    expect(row("Codex 7-day window").className).toContain("tone-needs");
    expect(within(row("Codex 7-day window")).getByText("Running low")).toBeTruthy();
    expect(row("Codex Monthly").className).toContain("tone-stuck");
    expect(within(row("Codex Monthly")).getByText("Almost out")).toBeTruthy();
    const refused = row("Codex Primary window");
    expect(refused.className).toContain("tone-stuck");
    expect(within(refused).getByText("limit reached")).toBeTruthy();
    expect(within(refused).getByText("resets in 1h 5m")).toBeTruthy();
    // Codex is out and Claude Code has no reading: the headline says so in words, and turns red because every seat with a reading is out.
    const head = screen.getByText("Every seat with a reading is out (1 of 2): Codex (primary window, resets in 1h 5m). Claude Code has no reading yet.");
    expect(head.className).toContain("warm");
    expect(head.className).toContain("all-out");
  });

  it("says how many seats are out, not the worst window of the worst seat, and stays calm when all are available", async () => {
    serve(view());
    const { unmount } = await renderPage(<ControlRoom />);
    const head = await screen.findByText(
      "1 of 2 seats out: Claude Code (7-day, Opus, resets in 3h 0m). 1 available. Running low: Codex (7-day window, 12% left, resets in 4d 23h).",
    );
    expect(head.className).toContain("warm");
    expect(head.className).not.toContain("all-out");
    unmount();
    serve(view({ providers: [{ id: "codex", source: "cli-log", windows: [{ id: "five_hour", used_percent: 10, resets_at: at(HOUR) }] }] }));
    await renderPage(<ControlRoom />);
    const calm = await screen.findByText("No seat is out. 1 available. Claude Code has no reading yet.");
    expect(calm.className).not.toContain("warm");
  });

  it("says there are no current readings when every window has reset, still showing the stale rows", async () => {
    serve(view({ providers: [{ id: "codex", source: "cli-log", observed_at: at(-6 * HOUR), windows: [{ id: "five_hour", window_minutes: 300, used_percent: 90, resets_at: at(-HOUR) }] }] }));
    const { container } = await renderPage(<ControlRoom />);
    const head = await screen.findByText("No current readings: every window has reset since it was read.");
    expect(head.className).toContain("muted");
    expect(head.className).not.toContain("warm");
    expect(screen.queryByText(/seats? (are |is )?(out|available)/)).toBeNull();
    expect(container.querySelector(".is-stale")).toBeTruthy();
  });

  it("marks a reading whose window has already reset", async () => {
    serve(view({ providers: [{ id: "codex", source: "cli-log", observed_at: at(-6 * HOUR), windows: [{ id: "five_hour", window_minutes: 300, used_percent: 90, resets_at: at(-HOUR) }] }] }));
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    expect(container.querySelector(".is-stale")).toBeTruthy();
    expect(screen.getByText("window has reset since this reading")).toBeTruthy();
    expect(screen.getByText("was 10% left")).toBeTruthy();
    expect(container.querySelector(".cr-pace")).toBeNull();
    expect(screen.queryByText(/seats? out/)).toBeNull();
  });

  it("gives providers with no source no bars, and one quiet line", async () => {
    serve(view());
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    expect(screen.getAllByRole("meter")).toHaveLength(3);
    expect(
      screen.getByText("Not reported: Grok CLI, opencode, Antigravity."),
    ).toBeTruthy();
    expect(screen.queryByText(/Not reported yet/)).toBeNull();
  });

  it("shows a calm empty state before anything has been read, with a card for Claude Code and Codex", async () => {
    serve({ reported: false, providers: [] });
    const { container } = await renderPage(<ControlRoom />);
    expect(await screen.findByText("No readings yet.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Claude Code limits" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Codex limits" })).toBeTruthy();
    expect(screen.queryByRole("meter")).toBeNull();
    await expectClean(container);
  });

  it("shows Claude Code from the start: found and signed in, waiting for its first run", async () => {
    const v = view();
    v.providers = v.providers.map((p) => (p.id === "claude" ? { id: "claude", source: "none", windows: [] } : p));
    serve(v, [probe("claude", true, "signed-in"), probe("codex", true, "signed-in")]);
    await renderPage(<ControlRoom />);
    const card = await screen.findByRole("region", { name: "Claude Code limits" });
    await within(card).findByText("Signed in, no reading yet");
    expect(within(card).getByText(/once a Claude run that Control Rod makes reports them/)).toBeTruthy();
    expect(within(card).queryByRole("meter")).toBeNull();
    expect(screen.getByRole("meter", { name: "Codex 5-hour window" })).toBeTruthy();
    expect(screen.queryByText(/Not reported: .*Claude/)).toBeNull();
  });

  it("gives a signed-in harness whose report has no windows a waiting card, not an empty reading", async () => {
    const v = view();
    v.providers = v.providers.map((p) => (p.id === "claude" ? { id: "claude", source: "cli-stream", windows: [] } : p));
    serve(v, [probe("claude", true, "signed-in")]);
    await renderPage(<ControlRoom />);
    const card = await screen.findByRole("region", { name: "Claude Code limits" });
    await within(card).findByText("Signed in, no reading yet");
    expect(within(card).queryByText("No windows reported.")).toBeNull();
  });

  it("does not ask for machine details when both built-in harnesses have readings", async () => {
    let asked = 0;
    serve(view());
    server.use(
      http.get("*/subscriptions", () => {
        asked += 1;
        return HttpResponse.json({ reported: false, probes: [], checkers: [], tiers: [], local_rule: "", pins: [] });
      }),
    );
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    await new Promise((r) => setTimeout(r, 50));
    expect(asked).toBe(0);
  });

  it("stops asking for machine details once the usage read fails", async () => {
    let asked = 0;
    serve({ reported: false, providers: [] });
    server.use(
      http.get("*/subscriptions", () => {
        asked += 1;
        return HttpResponse.json({ reported: false, probes: [], checkers: [], tiers: [], local_rule: "", pins: [] });
      }),
    );
    const { qc } = await renderPage(<ControlRoom />);
    await screen.findByRole("region", { name: "Claude Code limits" });
    await waitFor(() => expect(asked).toBe(1));
    server.use(http.get("*/usage/limits", () => HttpResponse.json({ message: "down" }, { status: 503 })));
    await act(async () => {
      await qc.refetchQueries({ queryKey: ["usage-limits"] });
    });
    await screen.findByText("Usage limits could not be loaded.");
    await act(async () => {
      await qc.refetchQueries({ queryKey: ["subscriptions"], type: "active" });
    });
    expect(asked).toBe(1);
  });

  it("says when a built-in harness is missing or signed out", async () => {
    serve({ reported: false, providers: [] }, [probe("claude", true, "signed-out"), probe("codex", false, "unknown")]);
    await renderPage(<ControlRoom />);
    const claude = await screen.findByRole("region", { name: "Claude Code limits" });
    await within(claude).findByText("Not signed in");
    const codex = screen.getByRole("region", { name: "Codex limits" });
    expect(within(codex).getByText("Not found on this machine")).toBeTruthy();
  });

  it("says when the limits could not be loaded", async () => {
    serve({ status: 500 });
    const { container } = await renderPage(<ControlRoom />);
    const alert = await screen.findByText("Usage limits could not be loaded.");
    expect(alert.getAttribute("role")).toBe("alert");
    await expectClean(container);
  });

  it("passes an accessibility scan with readings", async () => {
    serve(view());
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    await expectClean(container);
  });
});

describe("control room: many harnesses and CodexBar", () => {
  const bar = (id: UsageLimitsView["providers"][number]["id"], used: number, extra: Partial<UsageLimitsView["providers"][number]["windows"][number]> = {}) => ({
    id,
    source: "codexbar" as const,
    windows: [{ id: "monthly" as const, used_percent: used, resets_at: at(10 * HOUR), ...extra }],
  });

  it("names every harness in plain words", async () => {
    const ids = ["gemini", "agy", "cursor", "copilot", "opencode", "opencode-go", "grok", "amp", "kiro", "factory", "windsurf", "kilo", "warp", "mistral", "zed", "devin"] as const;
    serve(view({ providers: ids.map((id, i) => bar(id, 10 + i)) }));
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Gemini CLI Monthly" });
    for (const n of ["Gemini CLI", "Antigravity", "Cursor", "GitHub Copilot", "opencode", "opencode Go", "Grok CLI", "Amp", "Kiro", "Factory Droid", "Windsurf", "Kilo Code", "Warp", "Mistral Vibe", "Zed", "Devin"]) {
      expect(screen.getByRole("heading", { level: 3, name: n })).toBeTruthy();
    }
  });

  it("orders amber and red first, then least reserve, then by name", async () => {
    serve(
      view({
        providers: [
          bar("zed", 40),
          bar("amp", 40),
          bar("kiro", 5),
          bar("cursor", 85, { status: "allowed" }),
          bar("warp", 99),
          { id: "devin", source: "codexbar", windows: [] },
        ],
      }),
    );
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Cursor Monthly" });
    const heads = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(heads).toEqual(["Warp", "Cursor", "Amp", "Zed", "Kiro", "Devin", "Claude Code", "Codex"]);
  });

  it("ignores any label sent for a window, names it from its id, and says the numbers are from CodexBar", async () => {
    serve(view({ providers: [bar("grok", 91, { id: "weekly", label: "SuperGrok weekly" } as never)] }));
    await renderPage(<ControlRoom />);
    expect(await screen.findByRole("meter", { name: "Grok CLI Weekly" })).toBeTruthy();
    expect(screen.queryByText("SuperGrok weekly")).toBeNull();
    expect(screen.getByText("from CodexBar")).toBeTruthy();
  });

  it("names the window from its id", async () => {
    serve(view({ providers: [bar("gemini", 30, { id: "daily" })] }));
    await renderPage(<ControlRoom />);
    expect(await screen.findByRole("meter", { name: "Gemini CLI Daily" })).toBeTruthy();
  });

  it("invites installing CodexBar when the engine is absent, with a safe link", async () => {
    serve(view());
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    const link = screen.getByRole("link", { name: "CodexBar" }) as HTMLAnchorElement;
    expect(link.href).toBe("https://github.com/steipete/CodexBar");
    expect(link.target).toBe("_blank");
    expect(link.rel).toContain("noreferrer");
    expect(container.querySelector(".cr-engine")?.textContent).toContain(
      "Limits for Cursor, Copilot, Gemini, Grok and 12 more come from CodexBar, a free open-source usage tracker (MIT). Install it and Control Rod reads its numbers; CodexBar signs in to each tool itself, Control Rod never sees a token.",
    );
    await expectClean(container);
  });

  it("says which CodexBar it is using when found, and lists what is still not reported", async () => {
    serve(view({ engine: { id: "codexbar", found: true, version: "0.81.0" } }));
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    expect(screen.getByText("Using CodexBar 0.81.0 for the other tools.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "CodexBar" })).toBeNull();
    expect(screen.getByText("Not reported: Grok CLI, opencode, Antigravity.")).toBeTruthy();
    await expectClean(container);
  });
});

describe("control room: per-window freshness", () => {
  it("shows a window's own age when it differs from the provider's by more than 10 minutes", async () => {
    serve(
      view({
        providers: [
          {
            id: "codex",
            source: "cli-log",
            observed_at: at(-MIN),
            windows: [
              { id: "five_hour", window_minutes: 300, used_percent: 10, resets_at: at(HOUR), observed_at: at(-MIN) },
              { id: "seven_day", window_minutes: 10080, used_percent: 40, resets_at: at(3 * 24 * HOUR), observed_at: at(-2 * 24 * HOUR) },
              { id: "monthly", used_percent: 40, resets_at: at(3 * 24 * HOUR), observed_at: at(-5 * MIN) },
            ],
          },
        ],
      }),
    );
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 7-day window" });
    const row = (n: string) => meter(n).closest(".cr-row") as HTMLElement;
    expect(within(row("Codex 7-day window")).getByText("as of 2 d ago")).toBeTruthy();
    expect(within(row("Codex 5-hour window")).queryByText(/as of/)).toBeNull();
    expect(within(row("Codex Monthly")).queryByText(/as of/)).toBeNull();
  });
});

describe("control room: arranging modules", () => {
  const titles = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  const DEFAULT_TITLES = [
    "Shift annunciator",
    "Usage limits",
    "Refueling timeline",
    "On-site generator",
    "Hold queue",
    "Live runs",
    "Is it earning its place?",
  ];

  it("moves a module with the arrow keys, announces it, and keeps the order", async () => {
    serve(view());
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    expect(titles()).toEqual(DEFAULT_TITLES);
    const grip = screen.getByRole("button", { name: /^Move Shift annunciator\./ });
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowDown" });
    expect(titles().slice(0, 2)).toEqual(["Usage limits", "Shift annunciator"]);
    expect(screen.getByRole("status").textContent).toBe("Shift annunciator moved to position 2 of 7");
    expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? "{}").order.slice(0, 2)).toEqual(["usage-limits", "annunciator"]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /^Move Shift annunciator\./ }));
    fireEvent.keyDown(screen.getByRole("button", { name: /^Move Shift annunciator\./ }), { key: "ArrowUp", altKey: true });
    expect(titles()).toEqual(DEFAULT_TITLES);
    expect(screen.getByRole("status").textContent).toBe("Shift annunciator moved to position 1 of 7");
  });

  it("moves a module with the earlier and later buttons, keeps focus and announces it", async () => {
    serve(view());
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    const earlier = () => screen.getByRole("button", { name: "Move Shift annunciator earlier" }) as HTMLButtonElement;
    const later = () => screen.getByRole("button", { name: "Move Shift annunciator later" }) as HTMLButtonElement;
    expect(earlier().disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Move Is it earning its place? later" }) as HTMLButtonElement).disabled).toBe(true);
    later().focus();
    fireEvent.click(later());
    expect(titles().slice(0, 2)).toEqual(["Usage limits", "Shift annunciator"]);
    expect(screen.getByRole("status").textContent).toBe("Shift annunciator moved to position 2 of 7");
    expect(earlier().disabled).toBe(false);
    expect(document.activeElement).toBe(later());
    earlier().focus();
    fireEvent.click(earlier());
    expect(titles()).toEqual(DEFAULT_TITLES);
    expect(screen.getByRole("status").textContent).toBe("Shift annunciator moved to position 1 of 7");
  });

  it("restores a saved order, ignores unknown ids and appends new modules", async () => {
    window.localStorage.setItem(LAYOUT_KEY, JSON.stringify({ order: ["gone", "earning-its-place"], collapsed: ["gone"] }));
    serve(view());
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    expect(titles()).toEqual([
      "Is it earning its place?",
      "Shift annunciator",
      "Usage limits",
      "Refueling timeline",
      "On-site generator",
      "Hold queue",
      "Live runs",
    ]);
  });

  it("survives unreadable storage", async () => {
    window.localStorage.setItem(LAYOUT_KEY, "{not json");
    serve(view());
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    expect(titles()).toEqual(DEFAULT_TITLES);
  });

  it("collapses a module and remembers it", async () => {
    serve(view());
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    const fold = screen.getByRole("button", { name: /Collapse Usage limits/ });
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(fold);
    expect(screen.getByRole("button", { name: /Expand Usage limits/ }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("meter", { name: "Codex 5-hour window" })).toBeNull();
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(LAYOUT_KEY) ?? "{}").collapsed).toEqual(["usage-limits"]));
  });

  it("ends a pointer drag on pointerup, pointercancel and lostpointercapture, and ignores other pointers", async () => {
    serve(view());
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });
    const grid = container.querySelector(".cr-grid") as HTMLElement;
    const dragging = () => container.querySelectorAll(".is-dragging").length;
    const grip = () => screen.getByRole("button", { name: /^Move Usage limits\./ });
    for (const end of ["pointerUp", "pointerCancel", "lostPointerCapture"] as const) {
      fireEvent.pointerDown(grip(), { pointerId: 7, button: 0 });
      expect(dragging()).toBe(1);
      // Another pointer neither moves nor ends the drag.
      fireEvent[end](grid, { pointerId: 8 });
      expect(dragging()).toBe(1);
      fireEvent.pointerDown(grip(), { pointerId: 9, button: 0 });
      expect(dragging()).toBe(1);
      fireEvent[end](grid, { pointerId: 7 });
      expect(dragging()).toBe(0);
    }
  });

  it("keeps the clock moving: the countdown follows the 30 second tick", async () => {
    serve(view());
    await renderPage(<ControlRoom />);
    await screen.findByText("resets in 2h 11m");
    vi.setSystemTime(NOW + 12 * MIN);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(screen.getByText("resets in 1h 59m")).toBeTruthy();
  });
});

describe("control room v2: rack presets, contrast, burndown, pause, and local inference", () => {
  const titles = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);

  it("switches shift presets, toggles high contrast, hides/shows modules, and toggles width", async () => {
    serve(view());
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });

    // Switch to Quota Watch preset
    fireEvent.click(screen.getByRole("button", { name: /Quota Watch/ }));
    expect(titles()).toEqual(["Shift annunciator", "Usage limits", "Refueling timeline", "Hold queue", "On-site generator"]);

    // Toggle High-Contrast Instrument Mode
    const hcBtn = screen.getByRole("button", { name: "High contrast" });
    expect(hcBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(hcBtn);
    expect(hcBtn.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".control-room")?.getAttribute("data-contrast")).toBe("high");

    // Toggle width on On-site generator (6 -> 12)
    const widthBtn = screen.getByRole("button", { name: /Set On-site generator width/ });
    expect(widthBtn.textContent).toBe("6");
    fireEvent.click(widthBtn);
    expect(screen.getByRole("button", { name: /Set On-site generator width/ }).textContent).toBe("12");
    expect(widthBtn.closest("section")?.className).toContain("w-12");

    // Hide a module via Modules popover
    fireEvent.click(screen.getByRole("button", { name: /Modules \(/ }));
    const checkbox = screen.getByRole("checkbox", { name: "Hold queue" });
    fireEvent.click(checkbox);
    expect(screen.queryByRole("heading", { level: 2, name: "Hold queue" })).toBeNull();

    // Keyboard shortcut '1' returns to Operator preset
    fireEvent.keyDown(window, { key: "1" });
    expect(titles()).toHaveLength(7);
    await expectClean(container);
  });

  it("expands the Tide Guide SVG burndown curve from usage/limits/history", async () => {
    serve(view());
    server.use(
      http.get("*/usage/limits/history", () =>
        HttpResponse.json({
          points: [
            { provider_id: "codex", window_id: "seven_day", used_percent: 20, window_minutes: 10080, resets_at: at(4 * 24 * HOUR), recorded_at: at(-48 * HOUR) },
            { provider_id: "codex", window_id: "seven_day", used_percent: 55, window_minutes: 10080, resets_at: at(4 * 24 * HOUR), recorded_at: at(-24 * HOUR) },
            { provider_id: "codex", window_id: "seven_day", used_percent: 88, window_minutes: 10080, resets_at: at(4 * 24 * HOUR), recorded_at: at(-MIN) },
          ],
        }),
      ),
    );
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 7-day window" });
    const toggle = screen.getByRole("button", { name: "Burndown curve (Codex 7-day window)" });
    fireEvent.click(toggle);
    const svgTitle = await screen.findByText(/Codex 7-day window fuel reserve burndown curve/);
    expect(svgTitle).toBeTruthy();
    expect(container.querySelector(".cr-burndown-svg")).toBeTruthy();
    expect(container.querySelector(".cr-bd-now")).toBeTruthy();
    await expectClean(container);
  });

  it("pauses and resumes new runs on a provider burning ahead of pace", async () => {
    let paused = false;
    serve(view());
    server.use(
      http.get("*/usage/limits", () =>
        HttpResponse.json(
          view(
            paused
              ? {
                  paused_providers: [
                    { provider_id: "codex", paused: true, paused_at: at(0), auto_resume_at_reset: true, resets_at: at(2 * HOUR) },
                  ],
                }
              : {},
          ),
        ),
      ),
      http.post("*/usage/limits/providers/codex/pause", () => {
        paused = true;
        return HttpResponse.json({ provider_id: "codex", paused: true, paused_at: at(0), auto_resume_at_reset: true, resets_at: at(2 * HOUR) });
      }),
      http.delete("*/usage/limits/providers/codex/pause", () => {
        paused = false;
        return HttpResponse.json({ provider_id: "codex", paused: false });
      }),
    );

    await renderPage(<ControlRoom />);
    const codexRegion = await screen.findByRole("region", { name: "Codex limits" });
    const pauseBtn = within(codexRegion).getByRole("button", { name: "Pause new runs" });
    fireEvent.click(pauseBtn);
    await within(codexRegion).findByRole("button", { name: "Resume new runs" });
    expect(within(codexRegion).getByText("Paused")).toBeTruthy();

    fireEvent.click(within(codexRegion).getByRole("button", { name: "Resume new runs" }));
    await within(codexRegion).findByRole("button", { name: "Pause new runs" });
  });

  it("renders local oMLX telemetry, degradation lamp, hints, hold queue, live runs, and depleted banner", async () => {
    const depletedView = view({
      providers: [
        {
          id: "claude",
          source: "cli-stream",
          observed_at: at(-MIN),
          windows: [{ id: "five_hour", used_percent: 100, status: "rejected", resets_at: at(2 * HOUR) }],
        },
        {
          id: "codex",
          source: "cli-log",
          observed_at: at(-MIN),
          windows: [{ id: "five_hour", used_percent: 100, resets_at: at(3 * HOUR) }],
        },
      ],
      cost_summary: { source: "codexbar", currency: "USD", today_usd: 4.25, last_30d_usd: 82.1, cache_read_ratio: 0.72 },
      local_inference: {
        read_at: at(-MIN),
        nodes: [
          {
            engine: "omlx",
            status: "degraded",
            model_id: "mlx-community/Qwen2.5-Coder-32B-4bit",
            tg_tps: 18.4,
            pp_tps: 310,
            ttft_ms: 420,
            kv_cache_hit_ratio: 0.22,
            memory_mb: 16384,
            active_streams: 2,
            baseline_tg_tps: 44.0,
          },
        ],
      },
    });
    serve(depletedView);
    server.use(
      http.get("*/control-room/summary", () =>
        HttpResponse.json({
          read_at: at(0),
          scram: { active: false, drill: false },
          waiting_on_you: 2,
          active_runs: 1,
          held_cards: 1,
          providers: depletedView.providers,
          local_inference: depletedView.local_inference,
        }),
      ),
      http.get("*/runs/active", () =>
        HttpResponse.json([
          {
            id: "RUN-1",
            package_id: "WP-1",
            package_revision: 1,
            role: "author",
            runtime: { provider: "claude", model: "default" },
            status: "queued",
            waiting_cause: "usage-limit",
            waiting_reason: "Claude Code's usage limit is used up.",
            title: "Valve datasheet review",
          },
          {
            id: "RUN-2",
            package_id: "WP-2",
            package_revision: 1,
            role: "pre-check",
            runtime: { provider: "codex", model: "gpt-5-codex" },
            status: "running",
            label: "Checking acceptance criteria",
            title: "Pump curve check",
          },
        ]),
      ),
    );

    const { container } = await renderPage(<ControlRoom />);
    await screen.findByText("ALL RESERVES DEPLETED");
    expect(screen.getByText("All reserves depleted")).toBeTruthy();
    expect(screen.getByText("Open Inbox")).toBeTruthy();
    expect(screen.getByText(/Today: \$4\.25/)).toBeTruthy();
    expect(screen.getByText("Throughput degraded")).toBeTruthy();
    expect(screen.getByText("18.4 tok/s")).toBeTruthy();
    expect(screen.getByText(/Decode speed dropped 58%/)).toBeTruthy();
    expect(screen.getByText(/KV \/ prefix cache hit is 22%/)).toBeTruthy();
    expect(screen.getByText("Valve datasheet review")).toBeTruthy();
    expect(screen.getByText("Pump curve check")).toBeTruthy();
    await expectClean(container);
  });

  it("shows waiting-on-you headline when reserves are healthy and inbox items wait", async () => {
    serve(view({ providers: [{ id: "codex", source: "cli-log", windows: [{ id: "five_hour", used_percent: 10, resets_at: at(HOUR) }] }] }));
    server.use(
      http.get("*/control-room/summary", () =>
        HttpResponse.json({
          read_at: at(0),
          scram: { active: false, drill: false },
          waiting_on_you: 2,
          active_runs: 1,
          held_cards: 0,
          providers: [],
        }),
      ),
    );
    await renderPage(<ControlRoom />);
    await screen.findByText("2 items wait on you");
  });

  it("keeps the telemetry backdrop still when idle, flows when runs are active, and illuminates the annunciator bank", async () => {
    serve(view({ providers: [{ id: "codex", source: "cli-log", windows: [{ id: "five_hour", used_percent: 10, resets_at: at(HOUR) }] }] }));
    const { container, unmount } = await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 5-hour window" });

    // Idle plant: backdrop must not animate for decoration.
    expect(container.querySelector(".cr-backdrop")?.getAttribute("data-flowing")).toBe("false");
    expect(container.querySelectorAll(".cr-bg-pulse")).toHaveLength(0);
    // Inline sparkline renders inside the burndown toggle.
    expect(container.querySelector(".cr-bd-spark")).toBeTruthy();
    // Arrange mode toggles data-arrange.
    const arrangeBtn = screen.getByRole("button", { name: "Arrange" });
    expect(arrangeBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(arrangeBtn);
    expect(arrangeBtn.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".control-room")?.getAttribute("data-arrange")).toBe("true");

    // 6-window annunciator bank present and calm when healthy.
    const bank = screen.getByRole("group", { name: "Plant annunciator windows" });
    expect(within(bank).getByText("SCRAM")).toBeTruthy();
    expect(within(bank).getByText("FUEL")).toBeTruthy();
    expect(within(bank).getByText("RUNS")).toBeTruthy();
    unmount();

    // Active run: backdrop flows and telemetry bus reports the real run.
    server.use(
      http.get("*/runs/active", () =>
        HttpResponse.json([
          {
            id: "RUN-9",
            package_id: "WP-9",
            package_revision: 1,
            role: "author",
            runtime: { provider: "codex", model: "gpt-5-codex" },
            status: "running",
            label: "Writing unit tests",
            title: "Telemetry bus",
          },
        ]),
      ),
    );
    const active = await renderPage(<ControlRoom />);
    await waitFor(() => expect(active.container.querySelector(".cr-backdrop")?.getAttribute("data-flowing")).toBe("true"));
    expect(active.container.querySelectorAll(".cr-bg-pulse").length).toBeGreaterThan(0);
    expect(active.container.querySelector(".cr-tape")?.textContent).toContain("Telemetry bus");
    await expectClean(active.container);
  });
});

describe("control room: seats", () => {
  const DAY = 24 * HOUR;
  const room = () =>
    view({
      providers: [
        { id: "codex", source: "cli-log", observed_at: at(-11 * HOUR), windows: [{ id: "seven_day", window_minutes: 10080, used_percent: 100, resets_at: at(DAY + 10 * HOUR), status: "rejected" }] },
        { id: "opencode-go", source: "codexbar", observed_at: at(-MIN), windows: [{ id: "five_hour", used_percent: 0, resets_at: at(HOUR) }, { id: "monthly", used_percent: 100, resets_at: at(11 * DAY + 7 * HOUR) }] },
        { id: "agy", source: "codexbar", observed_at: at(-MIN), windows: [{ id: "seven_day", window_minutes: 10080, used_percent: 49, resets_at: at(3 * DAY) }] },
        { id: "grok", source: "codexbar", observed_at: at(-MIN), windows: [{ id: "monthly", used_percent: 32, resets_at: at(9 * DAY) }] },
        { id: "copilot", source: "codexbar", observed_at: at(-MIN), windows: [{ id: "monthly", used_percent: 3, resets_at: at(20 * DAY) }] },
        { id: "claude", source: "none", windows: [] },
      ],
    });

  it("puts the seat strip above the rack, and says it in the same words in the strip, the FUEL tile, the shift headline and Usage limits", async () => {
    serve(room());
    const { container } = await renderPage(<ControlRoom />);
    const strip = await screen.findByRole("region", { name: "Seats" });
    // Above the annunciator bank and the rest of the rack.
    expect(strip.compareDocumentPosition(container.querySelector(".cr-grid")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await within(strip).findByText("2 of 6 out")).toBeTruthy();
    const fuel = container.querySelector<HTMLElement>('.cr-alarm-tile[title^="FUEL"]')!;
    expect(fuel.textContent).toContain("2 out · 3 available");
    expect(fuel.textContent).not.toMatch(/\d+%/);
    expect(fuel.className).toContain("is-needs");
    expect(screen.getByText("2 of 6 seats out: Codex and opencode Go").className).toContain("tone-needs");
    expect(
      screen.getByText(
        "2 of 6 seats out: Codex (7-day window, resets in 1d 10h), opencode Go (monthly, resets in 11d 7h). 3 available. Claude Code has no reading yet.",
      ),
    ).toBeTruthy();
    // The old single-figure wording is gone.
    expect(screen.queryByText(/Lowest reserve:/)).toBeNull();
    expect(screen.queryByText(/Codex 7-day window at/)).toBeNull();
  });

  it("makes the FUEL tile red only when every seat with a reading is out", async () => {
    const providers = room().providers.map((p) => ({ ...p, windows: p.windows.map((w) => ({ ...w, used_percent: 100 })) }));
    serve(view({ providers }));
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("region", { name: "Seats" });
    const fuel = container.querySelector<HTMLElement>('.cr-alarm-tile[title^="FUEL"]')!;
    expect(fuel.textContent).toContain("5 out · 0 available");
    expect(fuel.className).toContain("is-stuck");
  });

  it("says all seats are available, with the quiet FUEL tile, when none is out or low", async () => {
    serve(
      view({
        providers: [
          { id: "codex", source: "cli-log", observed_at: at(-MIN), windows: [{ id: "five_hour", used_percent: 10, resets_at: at(HOUR) }] },
          { id: "claude", source: "cli-stream", observed_at: at(-MIN), windows: [{ id: "five_hour", used_percent: 20, resets_at: at(HOUR) }] },
        ],
      }),
    );
    const { container } = await renderPage(<ControlRoom />);
    const head = await screen.findByText("All 2 seats available.");
    expect(head.className).not.toContain("warm");
    const fuel = container.querySelector<HTMLElement>('.cr-alarm-tile[title^="FUEL"]')!;
    expect(fuel.textContent).toContain("2 available");
    expect(fuel.className).toContain("is-off");
  });

  it("gives each Usage limits card an id the seat strip can jump to", async () => {
    serve(room());
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 7-day window" });
    expect(container.querySelector("#seat-codex")?.getAttribute("aria-label")).toBe("Codex limits");
    expect(container.querySelector("#seat-claude")?.getAttribute("aria-label")).toBe("Claude Code limits");
  });

  it("shows a seats vital in place of the lowest-reserve figure: how many are available and who is next back", async () => {
    serve(room());
    const { container } = await renderPage(<ControlRoom />);
    await screen.findByRole("region", { name: "Seats" });
    const vital = await waitFor(() => {
      const v = [...container.querySelectorAll<HTMLElement>(".cr-vital")].find((el) => el.querySelector("dt")?.textContent === "Seats");
      if (!v) throw new Error("no seats vital yet");
      return v;
    });
    expect(vital.textContent).toContain("3 of 6 available");
    expect(vital.textContent).toContain("Next back: Codex in 1d 10h");
    expect(vital.className).toContain("tone-needs");
    expect(screen.queryByText("Lowest fuel reserve")).toBeNull();
    expect(container.textContent).not.toMatch(/Codex 0%/);
  });

  it("opens the Usage limits module when its seat tile is clicked while it is folded", async () => {
    serve(room());
    await renderPage(<ControlRoom />);
    await screen.findByRole("meter", { name: "Codex 7-day window" });
    fireEvent.click(screen.getByRole("button", { name: "Collapse Usage limits" }));
    expect(screen.getByRole("button", { name: "Expand Usage limits" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("region", { name: "Seats" })).getByRole("button", { name: /Antigravity/ }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Collapse Usage limits" })).toBeTruthy());
    await waitFor(() => expect(document.activeElement?.id).toBe("seat-agy"));
  });

  it("brings the Usage limits module back when it was hidden from the layout", async () => {
    window.localStorage.setItem(
      LAYOUT_KEY,
      JSON.stringify({ order: ["annunciator", "usage-limits"], hidden: ["usage-limits"], collapsed: [], widths: {}, preset: "custom", highContrast: false }),
    );
    serve(room());
    await renderPage(<ControlRoom />);
    const strip = await screen.findByRole("region", { name: "Seats" });
    expect(screen.queryByRole("region", { name: "Codex limits" })).toBeNull();
    fireEvent.click(within(strip).getByRole("button", { name: /Antigravity/ }));
    await waitFor(() => expect(document.activeElement?.id).toBe("seat-agy"));
  });
});

