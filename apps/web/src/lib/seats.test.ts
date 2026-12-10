import { describe, expect, it } from "vitest";
import type { UsageProvider } from "../api/types.js";
import {
  chipLabel,
  chipWords,
  countSeats,
  deriveSeats,
  fuelTileWords,
  roomHeadline,
  seatsVital,
  shiftWords,
  STALE_READING_MS,
} from "./seats.js";

const NOW = Date.parse("2026-12-08T12:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(NOW + ms).toISOString();

/** The room as it stood on the screenshot: two seats out, three available, one with no reading. */
const FIXTURE: UsageProvider[] = [
  {
    id: "codex",
    source: "cli-log",
    observed_at: at(-11 * HOUR),
    windows: [{ id: "seven_day", window_minutes: 10080, used_percent: 100, resets_at: at(DAY + 10 * HOUR), status: "rejected" }],
  },
  {
    id: "opencode-go",
    source: "codexbar",
    observed_at: at(-2 * MIN),
    windows: [
      { id: "five_hour", window_minutes: 300, used_percent: 0, resets_at: at(4 * HOUR) },
      { id: "seven_day", window_minutes: 10080, used_percent: 0, resets_at: at(6 * DAY) },
      { id: "monthly", used_percent: 100, resets_at: at(11 * DAY + 7 * HOUR) },
    ],
  },
  { id: "agy", source: "codexbar", observed_at: at(-5 * MIN), windows: [{ id: "seven_day", window_minutes: 10080, used_percent: 49, resets_at: at(3 * DAY) }] },
  { id: "grok", source: "codexbar", observed_at: at(-5 * MIN), windows: [{ id: "monthly", used_percent: 32, resets_at: at(9 * DAY) }] },
  { id: "copilot", source: "codexbar", observed_at: at(-5 * MIN), windows: [{ id: "monthly", used_percent: 3, resets_at: at(20 * DAY) }] },
  { id: "claude", source: "none", windows: [] },
  // Not a seat: nothing reports for it on this machine.
  { id: "gemini", source: "none", windows: [] },
];

const derive = (providers: UsageProvider[], pausedIds?: string[]) =>
  deriveSeats({ providers, now: NOW, readAt: at(-MIN), pausedIds: new Set(pausedIds ?? []) });
const byId = (seats: ReturnType<typeof derive>, id: string) => seats.find((s) => s.id === id)!;

describe("seats: the screenshot fixture", () => {
  const seats = derive(FIXTURE);

  it("makes six seats, out first, then no-reading, then available", () => {
    expect(seats.map((s) => `${s.id}:${s.state}`)).toEqual([
      "codex:out",
      "opencode-go:out",
      "claude:no-reading",
      "agy:ok",
      "copilot:ok",
      "grok:ok",
    ]);
  });

  it("names the window that holds an out seat back, and when it comes back", () => {
    const codex = byId(seats, "codex");
    expect(codex.binding).toMatchObject({ windowId: "seven_day", label: "7-day window", left: 0, rejected: true });
    expect(codex.binding?.resetsInMs).toBe(DAY + 10 * HOUR);
    const go = byId(seats, "opencode-go");
    expect(go.binding).toMatchObject({ windowId: "monthly", left: 0 });
    expect(go.binding?.resetsInMs).toBe(11 * DAY + 7 * HOUR);
  });

  it("flags the 11-hour-old Codex reading and not the fresh ones", () => {
    expect(byId(seats, "codex").oldReading).toBe(true);
    expect(byId(seats, "codex").readingAgo).toBe("11 h ago");
    expect(byId(seats, "opencode-go").oldReading).toBe(false);
  });

  it("counts two of six out, three available, one with no reading", () => {
    expect(countSeats(seats)).toEqual({ total: 6, out: 2, low: 0, paused: 0, noReading: 1, available: 3, withReading: 5, allOut: false });
  });

  it("says the same thing in every place", () => {
    expect(roomHeadline(seats)).toBe(
      "2 of 6 seats out: Codex (7-day window, resets in 1d 10h), opencode Go (monthly, resets in 11d 7h). 3 available. Claude Code has no reading yet.",
    );
    expect(fuelTileWords(seats)).toBe("2 out · 3 available");
    expect(chipWords(seats)).toBe("2 out");
    expect(chipLabel(seats)).toBe("Control room: 2 of 6 seats out: Codex and opencode Go; 3 available");
    expect(shiftWords(seats)).toBe("2 of 6 seats out: Codex and opencode Go");
  });

  it("names an outage by seat, window and reset time", () => {
    expect(byId(seats, "codex").outageKey).toBe(`codex|seven_day|${at(DAY + 10 * HOUR)}`);
    expect(byId(seats, "agy").outageKey).toBeNull();
  });

  it("does not make a seat of a provider with no source, unless it is a built-in harness", () => {
    expect(seats.find((s) => s.id === "gemini")).toBeUndefined();
    expect(derive([]).map((s) => s.id).sort()).toEqual(["claude", "codex"]);
  });
});

describe("seats: states", () => {
  it("is out at the existing almost-out level (5% left) and low at the amber level (20%), not beyond", () => {
    const win = (used: number) => [{ id: "seven_day" as const, window_minutes: 10080, used_percent: used, resets_at: at(DAY) }];
    const state = (used: number) => derive([{ id: "grok", source: "cli-log", observed_at: at(-MIN), windows: win(used) }]).find((s) => s.id === "grok")!.state;
    expect(state(95)).toBe("out");
    expect(state(94)).toBe("low");
    expect(state(80)).toBe("low");
    expect(state(79)).toBe("ok");
  });

  it("is low when the CLI itself warns", () => {
    const seats = derive([{ id: "grok", source: "cli-log", observed_at: at(-MIN), windows: [{ id: "daily", used_percent: 10, resets_at: at(HOUR), status: "warning" }] }]);
    expect(byId(seats, "grok").state).toBe("low");
  });

  it("does not count a window that has reset since it was read", () => {
    const seats = derive([
      {
        id: "codex",
        source: "cli-log",
        observed_at: at(-6 * HOUR),
        windows: [
          { id: "five_hour", window_minutes: 300, used_percent: 100, resets_at: at(-HOUR), status: "rejected" },
          { id: "seven_day", window_minutes: 10080, used_percent: 30, resets_at: at(2 * DAY) },
        ],
      },
    ]);
    const codex = byId(seats, "codex");
    expect(codex.state).toBe("ok");
    expect(codex.binding?.windowId).toBe("seven_day");
  });

  it("has no reading when every window has reset since it was read, and says so", () => {
    const seats = derive([{ id: "codex", source: "cli-log", observed_at: at(-6 * HOUR), windows: [{ id: "five_hour", window_minutes: 300, used_percent: 100, resets_at: at(-HOUR) }] }]);
    expect(byId(seats, "codex")).toMatchObject({ state: "no-reading", binding: null, resetSinceReading: true });
  });

  it("marks a reading old only after six hours", () => {
    const one = (ageMs: number) =>
      byId(derive([{ id: "codex", source: "cli-log", observed_at: at(-ageMs), windows: [{ id: "seven_day", used_percent: 10, resets_at: at(DAY) }] }]), "codex").oldReading;
    expect(one(STALE_READING_MS)).toBe(false);
    expect(one(STALE_READING_MS + MIN)).toBe(true);
  });

  it("uses a window's own reading time for age when it has one", () => {
    const seats = derive([
      {
        id: "codex",
        source: "cli-log",
        observed_at: at(-MIN),
        windows: [{ id: "seven_day", used_percent: 10, resets_at: at(DAY), observed_at: at(-9 * HOUR) }],
      },
    ]);
    expect(byId(seats, "codex").oldReading).toBe(true);
  });

  it("is paused when new runs are paused and it is not out", () => {
    const seats = derive(FIXTURE, ["agy", "codex"]);
    expect(byId(seats, "agy")).toMatchObject({ state: "paused", health: "ok", paused: true });
    // An out seat stays out: that matters more than the pause.
    expect(byId(seats, "codex")).toMatchObject({ state: "out", paused: true });
    expect(countSeats(seats)).toMatchObject({ out: 2, paused: 1, available: 2 });
    expect(roomHeadline(seats)).toContain("Paused: Antigravity.");
    expect(fuelTileWords(seats)).toBe("2 out · 1 paused · 2 available");
  });

  it("holds an out seat back until its longest-held window returns", () => {
    const seats = derive([
      {
        id: "codex",
        source: "cli-log",
        observed_at: at(-MIN),
        windows: [
          { id: "five_hour", window_minutes: 300, used_percent: 100, resets_at: at(2 * HOUR), status: "rejected" },
          { id: "seven_day", window_minutes: 10080, used_percent: 99, resets_at: at(3 * DAY) },
        ],
      },
    ]);
    expect(byId(seats, "codex").binding).toMatchObject({ windowId: "seven_day", left: 1 });
  });
});

describe("seats: the whole room", () => {
  it("is all out only when every seat with a reading is out", () => {
    const allOut = derive(
      FIXTURE.map((p) => (p.windows.length > 0 ? { ...p, windows: p.windows.map((w) => ({ ...w, used_percent: 100 })) } : p)),
    );
    const c = countSeats(allOut);
    expect(c).toMatchObject({ out: 5, available: 0, noReading: 1, allOut: true });
    expect(roomHeadline(allOut)).toMatch(/^Every seat with a reading is out \(5 of 6\): /);
    expect(roomHeadline(allOut)).toMatch(/Claude Code has no reading yet\.$/);
    expect(fuelTileWords(allOut)).toBe("5 out · 0 available");
    expect(chipLabel(allOut)).toBe("Control room: 5 of 6 seats out: Antigravity, Codex, GitHub Copilot, Grok CLI and opencode Go; 0 available");
  });

  it("says all seats are available when none is out or low", () => {
    const calm = derive(FIXTURE.filter((p) => ["agy", "grok", "copilot"].includes(p.id)));
    // Built-in harnesses always have a seat, so Claude Code and Codex show as having no reading.
    expect(roomHeadline(calm)).toBe("No seat is out. 3 available. Claude Code and Codex have no reading yet.");
    const everyone = derive([
      ...FIXTURE.filter((p) => ["agy", "grok", "copilot"].includes(p.id)),
      { id: "claude", source: "cli-stream", observed_at: at(-MIN), windows: [{ id: "five_hour", used_percent: 10, resets_at: at(HOUR) }] },
      { id: "codex", source: "cli-log", observed_at: at(-MIN), windows: [{ id: "five_hour", used_percent: 10, resets_at: at(HOUR) }] },
    ]);
    expect(roomHeadline(everyone)).toBe("All 5 seats available.");
    expect(fuelTileWords(everyone)).toBe("5 available");
    expect(chipWords(everyone)).toBeNull();
    expect(chipLabel(everyone)).toBeNull();
    expect(shiftWords(everyone)).toBeNull();
  });

  it("names low seats when none is out", () => {
    const seats = derive([{ id: "grok", source: "cli-log", observed_at: at(-MIN), windows: [{ id: "monthly", used_percent: 85, resets_at: at(2 * DAY) }] }]);
    expect(roomHeadline(seats)).toBe("No seat is out. Running low: Grok CLI (monthly, 15% left, resets in 2d 0h). 1 available. Claude Code and Codex have no reading yet.");
    expect(chipWords(seats)).toBe("1 low");
    expect(fuelTileWords(seats)).toBe("1 low · 1 available");
  });

  it("with no reading anywhere says that, and has no chip", () => {
    const seats = derive([]);
    expect(countSeats(seats)).toMatchObject({ total: 2, withReading: 0, noReading: 2, allOut: false });
    expect(roomHeadline(seats)).toBe("No seat has a reading yet.");
    expect(chipWords(seats)).toBeNull();
    expect(fuelTileWords(seats)).toBeNull();
  });
});

describe("seats: the shift vital", () => {
  it("says how many are available and who is next back", () => {
    expect(seatsVital(derive(FIXTURE))).toEqual({ value: "3 of 6 available", sub: "Next back: Codex in 1d 10h", tone: "needs" });
  });

  it("names the out seat that resets soonest", () => {
    const seats = derive(FIXTURE.map((p) => (p.id === "agy" ? { ...p, windows: [{ ...p.windows[0]!, used_percent: 100, resets_at: at(2 * HOUR) }] } : p)));
    expect(seatsVital(seats).sub).toBe("Next back: Antigravity in 2h 0m");
  });

  it("is red only when every seat with a reading is out", () => {
    const allOut = derive(FIXTURE.map((p) => (p.windows.length ? { ...p, windows: p.windows.map((w) => ({ ...w, used_percent: 100 })) } : p)));
    expect(seatsVital(allOut)).toMatchObject({ value: "0 of 6 available", tone: "stuck" });
  });

  it("names the lowest seat when only low seats exist, and is calm when none is out or low", () => {
    const low = derive([{ id: "agy", source: "cli-log", observed_at: at(-MIN), windows: [{ id: "seven_day", used_percent: 82, resets_at: at(DAY) }] }]);
    expect(seatsVital(low)).toEqual({ value: "1 of 3 available", sub: "Lowest: Antigravity 18% left", tone: "needs" });
    const calm = derive([{ id: "agy", source: "cli-log", observed_at: at(-MIN), windows: [{ id: "seven_day", used_percent: 10, resets_at: at(DAY) }] }]);
    expect(seatsVital(calm)).toEqual({ value: "1 of 3 available", sub: "None out or low", tone: "ok" });
    expect(seatsVital(derive([])).value).toBe("No readings yet");
  });
});
