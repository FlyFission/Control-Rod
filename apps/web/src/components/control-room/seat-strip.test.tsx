import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { UsageProvider } from "../../api/types.js";
import { SEAT_ACK_KEY } from "../../lib/seatAck.js";
import { deriveSeats } from "../../lib/seats.js";
import { SeatStrip } from "./SeatStrip.js";

const NOW = Date.parse("2026-12-08T12:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(NOW + ms).toISOString();

const fixture = (codexResetsIn = DAY + 10 * HOUR): UsageProvider[] => [
  { id: "codex", source: "cli-log", observed_at: at(-11 * HOUR), windows: [{ id: "seven_day", window_minutes: 10080, used_percent: 100, resets_at: at(codexResetsIn), status: "rejected" }] },
  {
    id: "opencode-go",
    source: "codexbar",
    observed_at: at(-MIN),
    windows: [
      { id: "five_hour", window_minutes: 300, used_percent: 0, resets_at: at(4 * HOUR) },
      { id: "monthly", used_percent: 100, resets_at: at(11 * DAY + 7 * HOUR) },
    ],
  },
  { id: "agy", source: "codexbar", observed_at: at(-MIN), windows: [{ id: "seven_day", window_minutes: 10080, used_percent: 49, resets_at: at(3 * DAY) }] },
  { id: "grok", source: "codexbar", observed_at: at(-MIN), windows: [{ id: "monthly", used_percent: 85, resets_at: at(9 * DAY) }] },
  { id: "claude", source: "none", windows: [] },
];

const seatsOf = (providers: UsageProvider[], paused: string[] = []) =>
  deriveSeats({ providers, now: NOW, readAt: at(-MIN), pausedIds: new Set(paused) });

function reducedMotion(on: boolean) {
  window.matchMedia = ((q: string) => ({
    matches: on && q.includes("prefers-reduced-motion"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

const tile = (id: string) => document.querySelector<HTMLElement>(`[data-seat="${id}"]`)!;

beforeEach(() => {
  window.localStorage.clear();
  reducedMotion(false);
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("seat strip", () => {
  it("shows each seat's state in words, in order: out, low, no reading, available", () => {
    render(<SeatStrip seats={seatsOf(fixture())} />);
    const order = [...document.querySelectorAll<HTMLElement>(".cr-seat")].map((el) => `${el.dataset["seat"]}:${el.dataset["state"]}`);
    expect(order).toEqual(["codex:out", "opencode-go:out", "grok:low", "claude:no-reading", "agy:ok"]);
    expect(within(tile("codex")).getByText("OUT")).toBeTruthy();
    expect(within(tile("grok")).getByText("LOW")).toBeTruthy();
    expect(within(tile("claude")).getByText("NO READING")).toBeTruthy();
    expect(within(tile("agy")).getByText("AVAILABLE")).toBeTruthy();
    expect(screen.getByText("2 of 5 out")).toBeTruthy();
  });

  it("says what is left, when it comes back, and marks an old reading", () => {
    render(<SeatStrip seats={seatsOf(fixture())} />);
    const codex = within(tile("codex"));
    expect(codex.getByText("7-day window, limit reached")).toBeTruthy();
    expect(codex.getByText("resets in 1d 10h")).toBeTruthy();
    expect(codex.getByText("old reading, as of 11 h ago")).toBeTruthy();
    const go = within(tile("opencode-go"));
    expect(go.getByText("monthly, 0% left")).toBeTruthy();
    expect(go.getByText("resets in 11d 7h")).toBeTruthy();
    expect(go.queryByText(/old reading/)).toBeNull();
    expect(within(tile("grok")).getByText("monthly, 15% left")).toBeTruthy();
    expect(within(tile("agy")).getByText("7-day window, 51% left")).toBeTruthy();
    expect(within(tile("agy")).queryByText(/resets in/)).toBeNull();
    expect(within(tile("claude")).getByText("no reading yet")).toBeTruthy();
  });

  it("shows a paused seat as paused", () => {
    render(<SeatStrip seats={seatsOf(fixture(), ["agy"])} />);
    expect(within(tile("agy")).getByText("PAUSED")).toBeTruthy();
    expect(within(tile("agy")).getByText("new runs paused")).toBeTruthy();
  });

  it("flashes an out seat until acknowledged, then goes steady, and stays quiet after a reload", () => {
    const { unmount } = render(<SeatStrip seats={seatsOf(fixture())} />);
    expect(tile("codex").className).toContain("is-new");
    expect(tile("opencode-go").className).toContain("is-new");
    expect(tile("agy").className).not.toContain("is-new");
    expect(screen.queryByRole("button", { name: "Acknowledge Antigravity out" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Acknowledge Codex out" }));
    expect(tile("codex").className).not.toContain("is-new");
    expect(tile("codex").dataset["state"]).toBe("out"); // still out, and still shown red, just steady
    expect(screen.queryByRole("button", { name: "Acknowledge Codex out" })).toBeNull();
    expect(tile("opencode-go").className).toContain("is-new");
    expect(JSON.parse(window.localStorage.getItem(SEAT_ACK_KEY)!)).toEqual([`codex|seven_day|${at(DAY + 10 * HOUR)}`]);

    unmount();
    render(<SeatStrip seats={seatsOf(fixture())} />);
    expect(tile("codex").className).not.toContain("is-new");
    expect(tile("opencode-go").className).toContain("is-new");
  });

  it("flashes again for a new outage of the same seat (a new reset time)", () => {
    const { unmount } = render(<SeatStrip seats={seatsOf(fixture())} />);
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge Codex out" }));
    unmount();
    render(<SeatStrip seats={seatsOf(fixture(6 * DAY))} />);
    expect(tile("codex").className).toContain("is-new");
    expect(screen.getByRole("button", { name: "Acknowledge Codex out" })).toBeTruthy();
  });

  it("acknowledges from the keyboard", () => {
    render(<SeatStrip seats={seatsOf(fixture())} />);
    const btn = screen.getByRole("button", { name: "Acknowledge opencode Go out" });
    btn.focus();
    expect(document.activeElement).toBe(btn);
    // A native button answers Enter and Space with a click.
    fireEvent.click(btn);
    expect(tile("opencode-go").className).not.toContain("is-new");
  });

  it("with reduced motion does not flash: a steady outline and the word NEW instead", () => {
    reducedMotion(true);
    render(<SeatStrip seats={seatsOf(fixture())} />);
    expect(tile("codex").className).toContain("is-calm");
    expect(within(tile("codex")).getByText("NEW")).toBeTruthy();
    expect(within(tile("agy")).queryByText("NEW")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge Codex out" }));
    expect(within(tile("codex")).queryByText("NEW")).toBeNull();
  });

  it("without reduced motion shows no NEW tag (the tile flashes instead)", () => {
    render(<SeatStrip seats={seatsOf(fixture())} />);
    expect(screen.queryByText("NEW")).toBeNull();
    expect(tile("codex").className).not.toContain("is-calm");
  });

  it("scrolls to the seat's card in Usage limits when its tile is clicked", () => {
    const card = document.createElement("section");
    card.id = "seat-agy";
    card.tabIndex = -1;
    card.scrollIntoView = vi.fn();
    document.body.append(card);
    render(<SeatStrip seats={seatsOf(fixture())} />);
    fireEvent.click(within(tile("agy")).getByRole("button", { name: /Antigravity/ }));
    expect(card.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(card);
    card.remove();
  });

  it("renders nothing without seats", () => {
    const { container } = render(<SeatStrip seats={[]} />);
    expect(container.firstChild).toBeNull();
  });
});
