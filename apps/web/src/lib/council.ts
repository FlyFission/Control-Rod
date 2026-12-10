// The council view of the board: one lane per agent at the table, so the person sees who is doing
// what, and what each one waits on them for. A card sits in the lane of the agent working it now: its
// checker while it is in the check, otherwise its author. Cards no agent has picked up yet sit last.

import { AGENT_NAMES } from "../components/card-terminal-model.js";

export interface CouncilCard {
  column: string;
  author?: string | undefined;
  checker?: string | undefined;
  runActive: boolean;
  /** Running, or queued with nothing holding it (see BoardCard.runUnderway); runActive when not given. */
  runUnderway?: boolean | undefined;
  next: { tone: string };
}

/** The lane key for cards no agent has worked yet. */
export const NOT_STARTED = "__not-started";

/** The agent a card sits with now. */
export function seatOf(c: CouncilCard): string {
  if (c.column === "agent-check" && c.checker) return c.checker;
  return c.author ?? c.checker ?? NOT_STARTED;
}

export function agentLabel(key: string): string {
  return key === NOT_STARTED ? "Not started" : (AGENT_NAMES[key] ?? key);
}

/**
 * How a lane stands, in two counts that never overlap: cards an agent is running now, and cards
 * waiting on the person (and not running). Everything else in the lane is neither.
 */
export function laneCounts(cards: readonly CouncilCard[]): { working: number; needsYou: number } {
  let working = 0;
  let needsYou = 0;
  for (const c of cards) {
    // A run held, or waiting for the cards it depends on, is not an agent at work.
    if (c.runUnderway ?? c.runActive) working++;
    else if (c.next.tone === "needs" || c.next.tone === "block") needsYou++;
  }
  return { working, needsYou };
}

/** Cards grouped by the agent they sit with: busiest lanes first, Not started last, empty lanes left out. */
export function councilLanes<T extends CouncilCard>(cards: readonly T[]): { key: string; label: string; cards: T[] }[] {
  const by = new Map<string, T[]>();
  for (const c of cards) {
    const k = seatOf(c);
    by.set(k, [...(by.get(k) ?? []), c]);
  }
  return [...by.entries()]
    .sort(([a, ca], [b, cb]) => {
      if (a === NOT_STARTED) return 1;
      if (b === NOT_STARTED) return -1;
      const na = laneCounts(ca), nb = laneCounts(cb);
      return nb.needsYou - na.needsYou || nb.working - na.working || agentLabel(a).localeCompare(agentLabel(b));
    })
    .map(([key, cards]) => ({ key, label: agentLabel(key), cards }));
}

/** A lane's counts in words: "2 working · 1 needs you", or nothing when both are zero. */
export function laneWords(c: { working: number; needsYou: number }): string {
  return [c.working ? `${c.working} working` : "", c.needsYou ? `${c.needsYou} need${c.needsYou === 1 ? "s" : ""} you` : ""].filter(Boolean).join(" · ");
}
