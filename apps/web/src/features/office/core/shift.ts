import type { CrEvent } from "../../../api/types.js";
import type { FuelState } from "./engine.js";
import { type CoreCard, type CoreState, IN_CORE, type Lattice, seat } from "./model.js";

/**
 * The shift, rebuilt from the event log: for each card, when it changed what it was doing. Replay
 * and the trace both read it, so they show only what was recorded. Now is always the live picture.
 */
type RecordedState = CoreState | "absent" | "unknown";
export type Step = readonly [at: number, state: RecordedState];
export interface Shift {
  from: number;
  first: number | undefined;
  steps: ReadonlyMap<string, readonly Step[]>;
}

const ENDED: ReadonlySet<string> = new Set(["run.failed", "run.stopped", "run.lost"]);
const text = (v: unknown) => (typeof v === "string" ? v : undefined);

/** What one event says a card is doing from then on, or undefined when it says nothing about that. */
export function eventStep(e: CrEvent): { card: string; state: RecordedState } | undefined {
  const data = (e.data ?? {}) as Record<string, unknown>;
  const role = text(data["role"]);
  if (e.type.startsWith("run.")) {
    const card = text(data["package"]);
    if (!card || role === undefined) return undefined;
    const running: CoreState = role === "pre-check" ? "check" : "work";
    if (e.type === "run.queued" || e.type === "run.requeued") return { card, state: role === "pre-check" ? "idle" : "fresh" };
    if (e.type === "run.waiting") {
      // The permission hook also emits run.waiting, but the run continues.
      if (data["tool"] && data["observed"]) return undefined;
      return { card, state: text(data["reason"]) ? "idle" : "unknown" };
    }
    if (e.type === "run.started") return { card, state: running };
    if (e.type === "run.succeeded") return { card, state: "idle" };
    // A terminal run says nothing about who, if anyone, has to act.
    // A human or a policy can requeue it later. Neither changes this instant.
    if (ENDED.has(e.type)) return { card, state: "unknown" };
    return undefined;
  }
  switch (e.type) {
    case "package.created":
    case "package.drafted":
      return { card: e.subject, state: "hold" };
    case "package.revising":
      return { card: e.subject, state: "fresh" };
    case "decision.reject":
      return { card: e.subject, state: "absent" };
    case "decision.revoke":
      return { card: e.subject, state: data["status"] === "draft" ? "hold" : "absent" };
    case "package.question":
      return { card: e.subject, state: "hold" };
    case "package.tests":
      // Only a later package.revising event confirms another round.
      return data["outcome"] === "failed" ? { card: e.subject, state: "unknown" } : undefined;
    case "package.pre-checked":
      // A failed check can lead to revision or a final dispute. The event
      // carries no next action or viewer, so wait for the next record.
      return { card: e.subject, state: data["outcome"] === "pass" || data["outcome"] === "inconclusive" ? "hold" : "unknown" };
    case "decision.accept":
    case "decision.accept-with-findings":
      return { card: e.subject, state: "done" };
    case "decision.release":
      // The API queues the author before appending the release decision.
      return { card: e.subject, state: "fresh" };
    case "decision.return":
      return { card: e.subject, state: "hold" };
    default:
      return undefined;
  }
}

/** Events oldest first. The last step of every card is what it is doing now, whatever the log last said. */
export function buildShift(events: readonly CrEvent[], cards: readonly CoreCard[], from: number, now: number): Shift {
  const known = new Set(cards.map((c) => c.id));
  const steps = new Map<string, Step[]>();
  let first: number | undefined;
  for (const e of events) {
    const at = Date.parse(e.at);
    const s = eventStep(e);
    if (!s || !(at >= from && at <= now) || !known.has(s.card)) continue;
    const list = steps.get(s.card) ?? [[from, "unknown"] as Step];
    if (s.state !== "unknown" && s.state !== "absent") first ??= at;
    if (list.at(-1)![1] !== s.state) list.push([at, s.state]);
    steps.set(s.card, list);
  }
  for (const c of cards) {
    const list = steps.get(c.id) ?? [[from, "unknown"] as Step];
    // The current snapshot belongs only at the live endpoint. A package
    // status alone never supplies the date of an acceptance.
    if (c.state !== "done" && list.at(-1)![1] !== c.state) list.push([now, c.state]);
    steps.set(c.id, list);
  }
  return { from, first, steps };
}

/** What a card was doing at a time, and since when. */
export function stateAt(steps: readonly Step[], at: number): Step {
  let found = steps[0]!;
  for (const s of steps) if (s[0] <= at) found = s;
  return found;
}

export interface Reading { at: number; running: number; waiting: number; inCore: number; known: number }

/** The two lines of the trace. */
export function readings(shift: Shift, now: number, points = 240): Reading[] {
  if (now <= shift.from || points <= 0) return [];
  const out: Reading[] = [];
  const all = [...shift.steps.values()];
  for (let n = 0; n <= points; n++) {
    const at = shift.from + ((now - shift.from) * n) / points;
    let running = 0;
    let waiting = 0;
    let inCore = 0;
    let known = 0;
    for (const s of all) {
      const st = stateAt(s, at)[1];
      if (st === "unknown" || st === "absent") continue;
      known++;
      if (IN_CORE.has(st)) inCore++;
      if (st === "work" || st === "check") running++;
      else if (st === "hold") waiting++;
    }
    out.push({ at, running, waiting, inCore, known });
  }
  return out;
}

const WORDS: Partial<Record<RecordedState, (t: string) => string>> = {
  fresh: (t) => `Up next: ${t}`,
  work: (t) => `Work started on ${t}`,
  check: (t) => `A second agent began checking ${t}`,
  hold: (t) => `${t} needed attention`,
  done: (t) => `Done: ${t}`,
};

/** The last thing that happened in the stretch before a time, in a sentence. */
export function lastWords(shift: Shift, cards: readonly CoreCard[], at: number, within: number): string | undefined {
  let best: { at: number; words: string } | undefined;
  for (const c of cards) {
    const steps = shift.steps.get(c.id);
    if (!steps) continue;
    const [when, state] = stateAt(steps, at);
    const say = WORDS[state];
    if (say && when > shift.from && when <= at && when > at - within && (!best || when >= best.at)) best = { at: when, words: say(c.title) };
  }
  return best?.words;
}

/** What the picture shows at one moment, and the full counts behind the racks' labels. */
export interface Moment {
  states: FuelState[];
  held: Map<string, number>;
  counts: Record<CoreState, number>;
  /** Cards in the core past what it can draw; the list has them. */
  more: number;
}

/** How many assemblies each rack draws; its label carries the full count. */
export const RACK = { fresh: 8, stopped: 2, done: 12 } as const;

/** Both views use the same shift boundary, including cards beyond the rack capacity. */
export function inPool(card: CoreCard, shift: Shift | undefined, now: number, at?: number): boolean {
  const steps = shift?.steps.get(card.id);
  const step = steps && stateAt(steps, at ?? now);
  const state = at === undefined ? card.state : step?.[1] ?? "unknown";
  if (state === "unknown" || state === "absent") return false;
  return state !== "done" || Boolean(shift && step && step[1] === "done" && steps && step !== steps[0] && step[0] >= shift.from && step[0] <= now);
}

/** Every card at `at`, or now when `at` is absent. Done cards show only when the shift says when they were done. */
export function moment(cards: readonly CoreCard[], shift: Shift | undefined, at: number | undefined, now: number, lattice: Lattice, was: ReadonlyMap<string, number>, names: readonly string[]): Moment {
  const counts: Record<CoreState, number> = { fresh: 0, work: 0, check: 0, unverified: 0, hold: 0, idle: 0, changed: 0, trip: 0, stopped: 0, done: 0 };
  const then: { card: CoreCard; since: number }[] = [];
  for (const c of cards) {
    const steps = shift?.steps.get(c.id);
    const step = steps && stateAt(steps, at ?? now);
    const state = at === undefined ? c.state : (step?.[1] ?? "unknown");
    // Finished before this shift: on the board's record, not in tonight's rack.
    if (state === "unknown" || state === "absent" || !inPool(c, shift, now, at)) continue;
    counts[state]++;
    then.push({ card: state === c.state ? c : { ...c, state }, since: step?.[0] ?? now });
  }
  const held = seat(then.map((t) => t.card), lattice, was, names);
  const states: FuelState[] = [];
  const rack = (state: "fresh" | "stopped" | "done", of: typeof then) =>
    of
      .filter((t) => t.card.state === state)
      .slice(0, RACK[state])
      .forEach((t, slot) => states.push({ id: t.card.id, state, slot, project: t.card.project, ...(state === "done" ? { age: Math.max(0, ((at ?? now) - t.since) / 60_000) } : {}) }));
  rack("fresh", then);
  rack("stopped", then);
  rack("done", [...then].sort((a, b) => b.since - a.since));
  let more = 0;
  for (const { card: c } of then) {
    if (!IN_CORE.has(c.state)) continue;
    const cell = held.get(c.id);
    if (cell === undefined) more++;
    else states.push({ id: c.id, state: c.state, cell, drill: c.drill, project: c.project, ...(at === undefined ? { agent: c.agent } : {}) }); // The record read here does not say which agent an earlier run used.
  }
  return { states, held, counts, more };
}
