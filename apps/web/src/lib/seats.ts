import type { UsageProvider, UsageWindow } from "../api/types.js";
import { ago, providerName, readWindow, shortDuration, spokenDuration, windowLabel, windowObservedAt } from "./usage-limits.js";

/**
 * One state per seat (a seat is one provider or agent CLI), derived from the usage-limits report.
 * The Control room's seat strip, the top-bar chip, the FUEL tile and the Usage limits headline all
 * read from here, so they cannot disagree. Pure: the clock is always passed in.
 *
 * out         a live window is rejected or at the "almost out" level (5% left or less)
 * low         the lowest live window is at the amber level (20% left or less), or the CLI warns
 * ok          has a reading and is neither
 * no-reading  no windows, or every window has reset since it was read
 * paused      new runs are paused for it, and it is not out (an out seat stays "out": that matters more)
 *
 * A window that has reset since it was read does not count: its reading is out of date.
 */
export type SeatState = "out" | "low" | "ok" | "no-reading" | "paused";

/** The built-in harnesses always have a seat, even before any reading. */
export const NATIVE_SEATS = ["claude", "codex"] as const;

/** A reading older than this is dimmed and marked "old reading". */
export const STALE_READING_MS = 6 * 60 * 60_000;

export interface SeatBinding {
  windowId: UsageWindow["id"];
  /** "7-day window", "Monthly". */
  label: string;
  left: number;
  /** The CLI refused this window outright. */
  rejected: boolean;
  resetsAt: string | null;
  resetsInMs: number | null;
}

export interface Seat {
  id: string;
  name: string;
  state: SeatState;
  /** Health before the pause is taken into account; "paused" never appears here. */
  health: Exclude<SeatState, "paused">;
  paused: boolean;
  /** The window that decides the state: for out the one holding the seat back longest, else the lowest. Null with no live window. */
  binding: SeatBinding | null;
  /** When the binding window was read (ISO), if known. */
  observedAt: string | null;
  readingAgeMs: number | null;
  /** Older than STALE_READING_MS. */
  oldReading: boolean;
  /** "as of 11 h ago" */
  readingAgo: string | null;
  /** Every live window has been reset since it was read (no-reading seats only). */
  resetSinceReading: boolean;
  /** Names an outage for acknowledgement: seat id, window id and reset time. Out seats only. */
  outageKey: string | null;
}

export interface SeatInput {
  providers: readonly UsageProvider[];
  now: number;
  readAt?: string | null | undefined;
  /** Provider ids with new runs paused. */
  pausedIds?: ReadonlySet<string> | undefined;
}

const RANK: Record<SeatState, number> = { out: 0, paused: 1, low: 2, "no-reading": 3, ok: 4 };

function bindingOf(w: UsageWindow, now: number, observedAt: string | undefined): SeatBinding {
  const r = readWindow(w, now, observedAt);
  return {
    windowId: w.id,
    label: windowLabel(w),
    left: r.state === "rejected" ? 0 : r.left,
    rejected: r.state === "rejected",
    resetsAt: w.resets_at ?? null,
    resetsInMs: r.resetsInMs,
  };
}

function deriveSeat(p: UsageProvider, now: number, readAt: string | null | undefined, paused: boolean): Seat {
  const live: { w: UsageWindow; observedAt: string | undefined; tone: "ok" | "needs" | "stuck"; left: number; resetsInMs: number | null }[] = [];
  let sawStale = false;
  if (p.source !== "none") {
    for (const w of p.windows) {
      const observedAt = windowObservedAt(w, p, readAt);
      const r = readWindow(w, now, observedAt);
      if (r.stale) {
        sawStale = true;
        continue;
      }
      live.push({ w, observedAt, tone: r.tone, left: r.state === "rejected" ? 0 : r.left, resetsInMs: r.resetsInMs });
    }
  }

  let health: Seat["health"] = "no-reading";
  let chosen: (typeof live)[number] | null = null;
  const out = live.filter((x) => x.tone === "stuck");
  if (out.length > 0) {
    health = "out";
    // The window that holds the seat back longest; an unknown reset time counts as longest.
    chosen = out.reduce((a, b) => {
      const ra = a.resetsInMs ?? Infinity;
      const rb = b.resetsInMs ?? Infinity;
      if (ra !== rb) return rb > ra ? b : a;
      return b.left < a.left ? b : a;
    });
  } else if (live.length > 0) {
    chosen = live.reduce((a, b) => (b.left < a.left ? b : a));
    health = chosen.tone === "needs" ? "low" : "ok";
  }

  const binding = chosen ? bindingOf(chosen.w, now, chosen.observedAt) : null;
  const observedAt = chosen?.observedAt ?? null;
  const seen = observedAt ? Date.parse(observedAt) : NaN;
  const readingAgeMs = Number.isFinite(seen) ? Math.max(0, now - seen) : null;
  const state: SeatState = paused && health !== "out" ? "paused" : health;

  return {
    id: p.id,
    name: providerName(p.id),
    state,
    health,
    paused,
    binding,
    observedAt,
    readingAgeMs,
    oldReading: readingAgeMs !== null && readingAgeMs > STALE_READING_MS && binding !== null,
    readingAgo: observedAt ? ago(observedAt, now) : null,
    resetSinceReading: health === "no-reading" && sawStale,
    outageKey: health === "out" && binding ? `${p.id}|${binding.windowId}|${binding.resetsAt ?? "none"}` : null,
  };
}

/**
 * The seats of the room, out first, then paused, low, no-reading, ok; then by name.
 * A seat is a provider that reports something, plus the built-in harnesses always.
 * A provider with no source on this machine ("Not reported") is not a seat.
 */
export function deriveSeats({ providers, now, readAt, pausedIds }: SeatInput): Seat[] {
  const seats: Seat[] = [];
  const seen = new Set<string>();
  for (const p of providers) {
    const native = (NATIVE_SEATS as readonly string[]).includes(p.id);
    if (p.source === "none" && !native) continue;
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    seats.push(deriveSeat(p, now, readAt, pausedIds?.has(p.id) ?? false));
  }
  for (const id of NATIVE_SEATS) {
    if (!seen.has(id)) seats.push(deriveSeat({ id, source: "none", windows: [] }, now, readAt, false));
  }
  return seats.sort((a, b) => RANK[a.state] - RANK[b.state] || a.name.localeCompare(b.name));
}

export interface RoomCounts {
  total: number;
  out: number;
  low: number;
  paused: number;
  noReading: number;
  /** Seats that can take work now: ok or low. */
  available: number;
  /** Seats with a reading (everything but no-reading). */
  withReading: number;
  /** At least one seat has a reading and every seat that has one is out. */
  allOut: boolean;
}

export function countSeats(seats: readonly Seat[]): RoomCounts {
  const n = (s: SeatState) => seats.filter((x) => x.state === s).length;
  const out = n("out");
  const withReading = seats.filter((x) => x.state !== "no-reading").length;
  return {
    total: seats.length,
    out,
    low: n("low"),
    paused: n("paused"),
    noReading: n("no-reading"),
    available: n("ok") + n("low"),
    withReading,
    allOut: withReading > 0 && out === withReading,
  };
}

export const STATE_WORD: Record<SeatState, string> = {
  out: "OUT",
  low: "LOW",
  ok: "AVAILABLE",
  "no-reading": "NO READING",
  paused: "PAUSED",
};

const lowerFirst = (s: string) => (/^\d/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/** "7-day window, 0% left" */
export function bindingWords(b: SeatBinding): string {
  return `${lowerFirst(b.label)}, ${b.rejected ? "limit reached" : `${b.left}% left`}`;
}

/** "resets in 1d 10h" or "reset time not reported". */
export function comesBackWords(b: SeatBinding): string {
  return b.resetsInMs === null ? "reset time not reported" : `resets in ${shortDuration(b.resetsInMs)}`;
}

/** "Codex (7-day window, resets in 1d 10h)" */
function named(s: Seat): string {
  if (!s.binding) return s.name;
  const bits = [lowerFirst(s.binding.label)];
  if (s.health === "low") bits.push(s.binding.rejected ? "limit reached" : `${s.binding.left}% left`);
  bits.push(comesBackWords(s.binding));
  return `${s.name} (${bits.join(", ")})`;
}

const list = (xs: string[]) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const seatsWord = (n: number) => `${n} ${n === 1 ? "seat" : "seats"}`;

/** The Usage limits headline: what is true of the whole room, in words. */
export function roomHeadline(seats: readonly Seat[]): string {
  const c = countSeats(seats);
  if (c.total === 0) return "No seats to report.";
  const of = (s: SeatState) => seats.filter((x) => x.state === s);
  const parts: string[] = [];
  if (c.out > 0) {
    const outs = of("out").map(named).join(", ");
    if (c.out === c.total) parts.push(`${c.total === 1 ? "The one seat is" : `All ${c.total} seats are`} out: ${outs}.`);
    else if (c.allOut) parts.push(`Every seat with a reading is out (${c.out} of ${c.total}): ${outs}.`);
    else parts.push(`${c.out} of ${c.total} seats out: ${outs}.`);
    if (c.available > 0) parts.push(`${c.available} available.`);
  } else if (c.low > 0) {
    parts.push(`No seat is out. Running low: ${of("low").map(named).join(", ")}.`);
    parts.push(`${c.available} available.`);
  } else if (c.withReading === 0) {
    parts.push("No seat has a reading yet.");
  } else if (c.paused === 0 && c.noReading === 0) {
    parts.push(`All ${seatsWord(c.available)} available.`);
  } else {
    parts.push(`No seat is out. ${c.available} available.`);
  }
  if (c.low > 0 && c.out > 0) parts.push(`Running low: ${of("low").map(named).join(", ")}.`);
  const paused = of("paused");
  if (paused.length > 0) parts.push(`Paused: ${list(paused.map((s) => s.name))}.`);
  const none = of("no-reading");
  if (none.length > 0 && c.withReading > 0) parts.push(`${list(none.map((s) => s.name))} ${none.length === 1 ? "has" : "have"} no reading yet.`);
  return parts.join(" ");
}

/** The FUEL annunciator tile: "2 out · 3 available". Null when there is nothing to say. */
export function fuelTileWords(seats: readonly Seat[]): string | null {
  const c = countSeats(seats);
  if (c.withReading === 0) return null;
  const bits: string[] = [];
  if (c.out > 0) bits.push(`${c.out} out`);
  if (c.low > 0 && c.out === 0) bits.push(`${c.low} low`);
  if (c.paused > 0) bits.push(`${c.paused} paused`);
  bits.push(`${c.available} available`);
  return bits.join(" · ");
}

/** The Shift status line when seats are out or low; null when there is nothing abnormal. */
export function shiftWords(seats: readonly Seat[]): string | null {
  const c = countSeats(seats);
  if (c.out === 0 && c.low === 0) return null;
  if (c.out > 0) {
    const names = seats.filter((s) => s.state === "out").map((s) => s.name);
    return c.allOut ? `Every seat is out: ${list(names)}` : `${c.out} of ${seatsWord(c.total)} out: ${list(names)}`;
  }
  return `${c.low} ${c.low === 1 ? "seat" : "seats"} running low: ${list(seats.filter((s) => s.state === "low").map((s) => s.name))}`;
}

/** The top-bar chip text: "2 out", "1 low", or null when all is well. */
export function chipWords(seats: readonly Seat[]): string | null {
  const c = countSeats(seats);
  if (c.out > 0) return `${c.out} out`;
  if (c.low > 0) return `${c.low} low`;
  return null;
}

/** The spoken label for the top-bar button. Null when all is well. */
export function chipLabel(seats: readonly Seat[]): string | null {
  const c = countSeats(seats);
  if (c.out === 0 && c.low === 0) return null;
  const names = (s: SeatState) => list(seats.filter((x) => x.state === s).map((x) => x.name));
  if (c.out > 0) {
    return `Control room: ${c.out} of ${seatsWord(c.total)} out: ${names("out")}; ${c.available} available`;
  }
  return `Control room: ${c.low} of ${seatsWord(c.total)} running low: ${names("low")}; ${c.available} available`;
}

/** A tile's spoken description of how long until it is back. */
export function spokenComesBack(b: SeatBinding): string {
  return b.resetsInMs === null ? "reset time not reported" : `resets in ${spokenDuration(b.resetsInMs)}`;
}

export interface SeatsVital {
  value: string;
  sub: string;
  tone: "ok" | "needs" | "stuck";
}

/** The Shift annunciator's seats vital: "3 of 6 available", and who is next back. */
export function seatsVital(seats: readonly Seat[]): SeatsVital {
  const c = countSeats(seats);
  if (c.withReading === 0) return { value: "No readings yet", sub: "No seat has reported", tone: "ok" };
  const value = `${c.available} of ${c.total} available`;
  if (c.out > 0) {
    const outs = seats.filter((x) => x.state === "out");
    const soonest = [...outs].sort((a, b) => (a.binding?.resetsInMs ?? Infinity) - (b.binding?.resetsInMs ?? Infinity))[0]!;
    const ms = soonest.binding?.resetsInMs ?? null;
    return {
      value,
      sub: ms === null ? `Next back: ${soonest.name}, time not reported` : `Next back: ${soonest.name} in ${shortDuration(ms)}`,
      tone: c.allOut ? "stuck" : "needs",
    };
  }
  if (c.low > 0) {
    const low = seats.filter((x) => x.state === "low" && x.binding).sort((a, b) => a.binding!.left - b.binding!.left)[0];
    return { value, sub: low?.binding ? `Lowest: ${low.name} ${low.binding.left}% left` : "Some seats running low", tone: "needs" };
  }
  return { value, sub: "None out or low", tone: "ok" };
}
