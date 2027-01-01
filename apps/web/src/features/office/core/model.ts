import type { ActiveRunSummary, AgentFigure, AttentionItem, ScramSummary, WorkPackage } from "../../../api/types.js";
import { type AgentId, agentIdForProvider } from "../../../lib/agents.js";

/**
 * What the Core shows (docs/office-view/plant.md): every card is a fuel assembly. Pure functions of
 * what the control plane reported, so the picture can never claim work that is not happening:
 *
 * - work, check: an agent is running on it now. These, and only these, glow.
 * - unverified: activity cannot be confirmed and no effective hold is known.
 * - hold: it waits on the viewer. A control rod stands in it.
 * - idle: in the core, waiting on something else (another person, a dependency, the next step).
 * - trip: held by a SCRAM. A red rod stands in it.
 * - stopped: it stopped and someone else has to settle it. It stands in the cage.
 * - fresh: not started yet. It stands in the rack on the left.
 * - done: accepted. It stands in the rack on the right.
 */
export type CoreState = "fresh" | "work" | "check" | "unverified" | "hold" | "idle" | "changed" | "trip" | "stopped" | "done";
export const IN_CORE: ReadonlySet<CoreState> = new Set<CoreState>(["work", "check", "unverified", "hold", "idle", "changed", "trip"]);

/** Both a newly drawn assembly and a later transition use the same target. */
export const rodPosition = (state: CoreState) => state === "hold" || state === "trip" ? 0 : 1;

export interface CoreCard {
  /** The package, or for an intake run the capture. */
  id: string;
  title: string;
  project?: string;
  state: CoreState;
  /** Why, in the control plane's own words. */
  cause?: string;
  since?: string;
  agent?: AgentId;
  /** Whether the card panel can open it (a capture has no card yet). */
  isPackage: boolean;
  drill?: boolean;
  /** Scope alone cannot tell us whether this package has restarted. */
  unconfirmed?: boolean;
  /** A drill was reported, but a real SCRAM may also hold this card. */
  overlap?: boolean;
}

export interface CoreInput {
  currentFigures?: boolean;
  packagesFailed?: boolean;
  scrams?: readonly ScramSummary[] | undefined;
  figures: readonly AgentFigure[];
  /** Absent while presenting: only what the presenting read allows is drawn. */
  packages?: readonly WorkPackage[] | undefined;
  inbox?: readonly AttentionItem[] | undefined;
  runs?: readonly ActiveRunSummary[] | undefined;
}

function figureState(f: AgentFigure): CoreState {
  if (f.place === "quarantine") return "trip";
  if (f.state === "changed") return "changed";
  if (f.state === "needs") return "hold";
  if (f.state === "working") return f.role === "pre-check" ? "check" : "work";
  if (f.state === "stuck") return "stopped";
  if (f.state === "waiting" && f.place === "bench" && f.run_status === "queued" && f.role !== "pre-check") return "fresh";
  return "idle";
}

export const projectKey = (id: string | undefined) => id?.trim().toLowerCase() || undefined;

export function coreCards({ figures, packages, inbox, runs, scrams, currentFigures, packagesFailed }: CoreInput): CoreCard[] {
  const provider = new Map((runs ?? []).map((r) => [r.id, r.runtime.provider]));
  const out = new Map<string, CoreCard>();
  const agents = new Map<string, AgentFigure>();
  const conflicts = new Set<string>();
  for (const f of figures) {
    const prior = agents.get(f.package_id);
    if (prior) {
      conflicts.add(f.package_id);
      if (prior.place === "quarantine") continue;
    }
    agents.set(f.package_id, f);
    const agent = agentIdForProvider(provider.get(f.id));
    const project = projectKey(f.project_id);
    out.set(f.package_id, {
      id: f.package_id,
      title: f.title,
      state: figureState(f),
      cause: f.cause,
      since: f.since,
      isPackage: f.role !== "intake" && f.href.to === "/packages/$id",
      ...(project ? { project } : {}),
      ...(agent ? { agent } : {}),
    });
  }
  // Inbox order already accounts for risk and age, as in the figures read.
  const asks = new Map<string, AttentionItem>();
  for (const item of inbox ?? []) {
    if (item.package_id && !item.capture_id && item.kind !== "scram" && !asks.has(item.package_id)) {
      asks.set(item.package_id, item);
    }
  }
  const projects = new Map<string, string>();
  for (const p of packages ?? []) {
    const seen = out.get(p.id);
    if (seen && !seen.isPackage) continue;
    const project = projectKey(p.project);
    if (project) projects.set(p.id, project);
    const f = agents.get(p.id);
    if (f && f.package_revision !== p.revision) conflicts.add(p.id);
    if (seen?.state === "trip") {
      if (!seen.project && project) out.set(p.id, { ...seen, project });
      continue;
    }
    if (p.status === "closed") {
      out.delete(p.id);
      continue;
    }
    const owner = seen?.project ?? project;
    const base = { id: p.id, title: p.title, isPackage: true, ...(owner ? { project: owner } : {}) };
    const ask = asks.get(p.id);
    // Accepted is final whatever its last run says, and what the Inbox holds for the viewer is theirs.
    if (p.status === "accepted") out.set(p.id, { ...base, state: "done" });
    else if (ask && seen?.state !== "work" && seen?.state !== "check") out.set(p.id, { ...base, state: "hold", cause: ask.detail, since: ask.since });
    else if (seen) out.set(p.id, { ...seen, ...base });
    else out.set(p.id, { ...base, state: p.status === "draft" ? "fresh" : "idle" });
  }
  // Only the figures endpoint applies package and discipline restarts. The
  // global summaries still lock actions, even for work that is running again.
  return [...out.values()].map((card) => {
    const f = agents.get(card.id);
    const project = projects.get(card.id);
    const conflict = conflicts.has(card.id) || (project !== undefined && card.project !== undefined && project !== card.project);
    const matches = scrams?.filter(({ scram }) => {
      const key = projectKey(scram.project_id);
      return scram.scope === "organization" || !key || key === card.project || key === project;
    });
    const possible = card.project && !conflict ? matches : scrams;
    if (card.state === "trip") {
      // The API names only the first unlifted hold. A named drill cannot
      // rule out another hold, even when this figure is fresh.
      const hold = scrams?.find(({ scram }) => scram.id && f?.cause_key === `scram:${scram.id}`);
      const overlap = hold?.scram.drill === true && possible?.some(({ scram }) => !scram.drill);
      const drill = hold?.scram.drill === true && !overlap && !conflict &&
        (!card.project || Boolean(matches?.includes(hold)));
      return { ...card, drill, ...(overlap ? { overlap: true } : {}) };
    }
    // An unknown project cannot rule a project SCRAM in or out. A fresh
    // running figure is evidence of activity, but a cached owner alone is not.
    if (!matches?.length && scrams?.length && (card.state === "work" || card.state === "check")) {
      const missingOwner = !card.project || (packagesFailed && !projectKey(f?.project_id));
      const running = currentFigures && f?.run_status === "running" && !f.stop_requested &&
        !f.cause_key?.startsWith("scram:") &&
        (f.role === "intake" ? f.href.to === "/packages" : card.isPackage && f.href.id === card.id);
      if (conflict || (missingOwner && !running)) {
        return { ...card, state: "unverified" };
      }
    }
    if (!matches?.length || !IN_CORE.has(card.state)) return card;
    const known = f?.cause_key && !f.cause_key.startsWith("scram:") && !f.stop_requested &&
      f.href.id === card.id && (f.state !== "working" || f.run_status === "running");
    if (currentFigures && card.isPackage && known && !conflict &&
      matches.every(({ scram }) => scram.id && (scram.scope === "organization" || projectKey(scram.project_id)))) return card;
    return { ...card, state: "trip", unconfirmed: true, drill: possible?.every(({ scram }) => scram.drill === true) === true };
  });
}

export const count = (cards: readonly CoreCard[], ...states: CoreState[]) => cards.filter((c) => states.includes(c.state)).length;

/** The four projects with the most cards get a named quarter of the core; with one project, no names. */
export function quarters(cards: readonly CoreCard[]): string[] {
  const n = new Map<string, number>();
  for (const c of cards) if (c.project && c.state !== "done") n.set(c.project, (n.get(c.project) ?? 0) + 1);
  if (n.size < 2) return [];
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 4).map(([p]) => p);
}

const cardsWord = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

function howLong(at: number, now: number): string | undefined {
  if (!Number.isFinite(at) || at > now) return undefined;
  const min = Math.max(1, Math.round((now - at) / 60_000));
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h`;
  return `${Math.round(min / 1440)} days`;
}

/** Count and date the same set. A card can have several Inbox items or none. */
export function headline(cards: readonly CoreCard[], inbox: readonly AttentionItem[] | undefined, now: number): { title: string; sub: string } {
  const running = count(cards, "work", "check");
  const waiting = inbox ?? cards.filter((c) => c.state === "hold");
  const asks = waiting.length;
  let oldest = Infinity;
  for (const item of waiting) {
    // An undated item could be the oldest. Omit the age in that case.
    oldest = Math.min(oldest, Date.parse(item.since ?? ""));
  }
  const waited = howLong(oldest, now);
  const run = running ? `${cardsWord(running)} running.` : "Nothing is running.";
  if (asks > 0) return { title: `${run} ${asks === 1 ? "1 waits" : `${asks} wait`} on you.`, sub: waited ? `The oldest has waited ${waited}.` : "" };
  const next = count(cards, "fresh");
  return { title: `${run} Nothing waits on you.`, sub: next ? `${cardsWord(next)} up next.` : "" };
}

/* ---------- where each assembly stands ---------- */

export interface Cell { i: number; j: number }

/** Core sizes, as positions inside a circle of the square lattice: 37, 69, 121, 193. */
const SIZES: readonly (readonly [number, number])[] = [[37, 10], [69, 21], [121, 37], [193, 61]];

export interface Lattice { cells: readonly Cell[]; /** Lattice steps from the middle to the rim. */ radius: number }

function lattice(r2: number): Lattice {
  const cells: Cell[] = [];
  const r = Math.floor(Math.sqrt(r2));
  for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (i * i + j * j <= r2) cells.push({ i, j });
  // Every other position first, from the middle out, so a quiet core is spread and lets light through.
  const odd = (c: Cell) => Math.abs(c.i + c.j) % 2;
  cells.sort((a, b) => odd(a) - odd(b) || a.i ** 2 + a.j ** 2 - b.i ** 2 - b.j ** 2);
  return { cells, radius: Math.sqrt(r2) };
}
const LATTICES = SIZES.map(([, r2]) => lattice(r2));

/** The smallest core that holds this many cards. */
export const latticeFor = (cards: number): Lattice => LATTICES.find((l) => l.cells.length >= cards) ?? LATTICES[LATTICES.length - 1]!;

const quarterOf = (c: Cell) => (c.i <= 0 ? (c.j < 0 ? 0 : 2) : c.j <= 0 ? 1 : 3);

/**
 * Gives each card in the core a position and keeps it there: a card never jumps because another came
 * or went. `held` is the last answer; a card prefers its project's quarter. Cards past the largest
 * core get no position, those waiting on the viewer last of all.
 */
export function seat(cards: readonly CoreCard[], l: Lattice, held: ReadonlyMap<string, number>, names: readonly string[]): Map<string, number> {
  const inCore = cards.filter((c) => IN_CORE.has(c.state)).sort((a, b) => Number(b.state === "hold") - Number(a.state === "hold"));
  const out = new Map<string, number>();
  const taken = new Set<number>();
  for (const c of inCore) {
    const at = held.get(c.id);
    if (at === undefined || at >= l.cells.length || taken.has(at)) continue;
    out.set(c.id, at);
    taken.add(at);
  }
  for (const c of inCore) {
    if (out.has(c.id)) continue;
    const q = c.project ? names.indexOf(c.project) : -1;
    const free = (want: boolean) => l.cells.findIndex((cell, n) => !taken.has(n) && (!want || quarterOf(cell) === q));
    let at = q >= 0 ? free(true) : free(false);
    if (at < 0) at = free(false);
    if (at < 0) break;
    out.set(c.id, at);
    taken.add(at);
  }
  return out;
}
