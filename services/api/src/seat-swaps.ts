/**
 * Why a chosen agent did not take its seat on a card, in plain words, and what fixes it.
 *
 * A card names its author and checker (the request, the workflow or the project picks them). When
 * the chosen one cannot run, the author seat moves to the next ready agent and the check either
 * moves to another independent agent or waits (ADR 0024). Either way the card says so in one line,
 * built from these phrases, so nothing about a card changes without it being shown.
 */

export const AGENT_NAMES: Readonly<Record<string, string>> = {
  claude: "Claude",
  codex: "Codex",
  agy: "Antigravity",
  grok: "Grok",
  opencode: "OpenCode",
  fake: "the test agent",
  practice: "the practice agent",
  "practice-check": "the practice checker",
};

export const agentName = (runtime: string) => AGENT_NAMES[runtime] ?? runtime;

/** The daemon's latest word on one runtime, as recorded with each claim. */
export interface ReadyNote {
  ready: boolean;
  reason?: string | undefined;
}

export interface SeatFacts {
  /** What the daemon reported for each runtime it probed. */
  status: ReadonlyMap<string, ReadyNote>;
  /** Runtimes switched off in Setup. */
  benched: ReadonlySet<string>;
  /** Runtimes offered for this card (ready, not benched, and admitted by its lane, pins and sandbox). */
  offered: readonly string[];
  /** Runtimes the daemon offered before this card's lane, pins and sandbox narrowed the list. */
  daemonOffered?: readonly string[] | undefined;
  /** Runtimes that may work in a repo checkout, when the run has one. */
  checkoutAuthors?: readonly string[] | undefined;
  /** The runtime that wrote the card, for a check. */
  author?: string | undefined;
}

export type Unavailable = "wrote-it" | "benched" | "not-installed" | "signed-out" | "needs-update" | "no-checkout" | "not-allowed" | "not-ready";

/** Why `runtime` cannot take this seat now, most useful cause first. */
export function whyUnavailable(runtime: string, f: SeatFacts): Unavailable {
  if (f.author && runtime === f.author) return "wrote-it";
  if (f.benched.has(runtime)) return "benched";
  if (f.offered.includes(runtime)) return f.checkoutAuthors && !f.checkoutAuthors.includes(runtime) ? "no-checkout" : "not-ready";
  // Ready on this computer, but this card's lane, pins or sandbox leave it out.
  if (f.daemonOffered?.includes(runtime)) return "not-allowed";
  const note = f.status.get(runtime);
  if (note?.ready) return "not-allowed";
  if (!note) return "not-installed";
  const reason = note.reason ?? "";
  if (/did not answer|timed out/i.test(reason)) return "not-ready";
  if (/not signed in|signed out|sign in/i.test(reason)) return "signed-out";
  if (/cannot be found|not found|not installed|no such file/i.test(reason)) return "not-installed";
  if (/older than|newer than|version|update/i.test(reason)) return "needs-update";
  return "not-ready";
}

/** "needs an update", for "Codex needs an update". */
export function unavailablePhrase(why: Unavailable): string {
  switch (why) {
    case "wrote-it":
      return "wrote this card";
    case "benched":
      return "is turned off in Setup";
    case "not-installed":
      return "isn't installed";
    case "signed-out":
      return "is signed out";
    case "needs-update":
      return "needs an update";
    case "no-checkout":
      return "can't work in a repo yet";
    case "not-allowed":
      return "isn't allowed on this card's lane";
    case "not-ready":
      return "isn't ready";
  }
}

/** The one action that fixes it. */
function fixFor(why: Unavailable, name: string): string {
  switch (why) {
    case "wrote-it":
      return "Turn on another agent in Setup.";
    case "benched":
      return `Turn ${name} on in Setup.`;
    case "not-installed":
      return `Install ${name}, then open Setup.`;
    case "signed-out":
      return `Sign in to ${name}.`;
    case "needs-update":
      return `Update ${name} in Setup.`;
    case "no-checkout":
      return "Turn on Claude or Codex in Setup.";
    case "not-allowed":
      return "Pick another agent for this card.";
    case "not-ready":
      return "Open Setup to see why.";
  }
}

/**
 * The line a check holds with when no independent agent can take it: the chosen checker by name,
 * the real reason and the one action that fixes it. With no checker chosen, it names the author.
 */
export function independentCheckHold(chosen: string | undefined, f: SeatFacts, order: readonly string[] = [], sameAllowed = false): string {
  const author = f.author ?? "";
  // The owner's signed policy lets the author check its own work: the reason is only that it can't run.
  if (sameAllowed && chosen && chosen === author) {
    const why = whyUnavailable(chosen, { ...f, author: undefined });
    return `${capital(agentName(chosen))} can't check this card because it ${unavailablePhrase(why)}. ${fixFor(why, agentName(chosen))}`;
  }
  // With no checker chosen, the first agent in the checker order that this computer has (switched
  // off, or reported but not ready) is the one to fix.
  if (!chosen) chosen = order.find((r) => r !== author && (f.benched.has(r) || f.status.has(r)));
  if (!chosen || chosen === author) {
    const who = author ? agentName(author) : "the author's agent";
    return `${capital(who)} wrote this card, so it can't also check it, and no other agent is ready. Turn on another agent in Setup.`;
  }
  const why = whyUnavailable(chosen, f);
  const name = agentName(chosen);
  return `${capital(name)} can't check this card because it ${unavailablePhrase(why)}. ${fixFor(why, name)}`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Notes from the stored runtime status (settings 'runtime_status'), keyed by runtime. */
export function readyNotes(raw: string | undefined): Map<string, ReadyNote> {
  const out = new Map<string, ReadyNote>();
  if (!raw) return out;
  try {
    const list = (JSON.parse(raw) as { runtimes?: unknown }).runtimes;
    if (!Array.isArray(list)) return out;
    for (const r of list) {
      if (r && typeof r === "object" && typeof (r as { runtime?: unknown }).runtime === "string") {
        const x = r as { runtime: string; ready?: unknown; reason?: unknown };
        out.set(x.runtime, { ready: x.ready === true, ...(typeof x.reason === "string" ? { reason: x.reason } : {}) });
      }
    }
  } catch {
    // An unreadable record says nothing; every runtime then reads as not reported.
  }
  return out;
}
