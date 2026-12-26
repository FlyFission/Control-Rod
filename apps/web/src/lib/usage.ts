import { api } from "../api/client.js";
import type { NormalizedEvent, Run } from "../api/types.js";

/**
 * One run's token use for its card (board redesign M5, design section 6). `/usage` is organization
 * wide, so the card totals the run's own usage events, with the API's settlement semantics
 * (`recordReportedUsage` in services/api/src/budgets.ts): when any usage event is cumulative only the
 * last cumulative one counts and the steps are not added to it; otherwise the steps are summed. A
 * figure is shown only when every counted event carried it. Totals are withheld, with the reason, when
 * any event was not kept, the feed was cut at the run's event limit, or a page failed to load.
 */

/** Events the API returns per page (`runEvents` in services/api/src/work.ts). */
export const EVENTS_PAGE = 2000;
/** The most events one run keeps (`MAX_RUN_EVENTS` in services/api/src/run-limits.ts). */
export const MAX_RUN_EVENTS = 20000;

export const USAGE_INCOMPLETE = "usage incomplete: events were not kept";
export const USAGE_UNAVAILABLE = "usage unavailable: events could not be loaded";

export interface UsageTotals {
  input?: number;
  output?: number;
  cached?: number;
  /** True when at least one usage event was counted. */
  reported: boolean;
  /** Why no totals are shown, when they are withheld. */
  withheld?: string;
}

export type SeqEvent = { seq: number; event: NormalizedEvent };

/** The run's events read completely: page after page from the last `seq` until a short page. */
export interface RunEventsRead {
  events: SeqEvent[];
  /** A page failed; whatever was read is still returned for the feed, but no totals may be drawn from it. */
  failed: boolean;
}

export async function readAllRunEvents(packageId: string, runId: string, fetchPage = api.runEvents): Promise<RunEventsRead> {
  const events: SeqEvent[] = [];
  let after = 0;
  // A bound well past the run's event limit, so a server that never returns a short page cannot loop forever.
  const maxPages = Math.ceil(MAX_RUN_EVENTS / EVENTS_PAGE) + 2;
  for (let page = 0; page < maxPages; page++) {
    let got: SeqEvent[];
    try {
      got = (await fetchPage(packageId, runId, after)).events;
    } catch {
      return { events, failed: true };
    }
    events.push(...got);
    if (got.length < EVENTS_PAGE) return { events, failed: false };
    after = got.at(-1)!.seq;
  }
  return { events, failed: true };
}

export function sumUsage(events: readonly NormalizedEvent[] | readonly SeqEvent[], opts: { failed?: boolean } = {}): UsageTotals {
  if (opts.failed) return { reported: false, withheld: USAGE_UNAVAILABLE };
  const list: { seq?: number; event: NormalizedEvent }[] = events.map((e) => ("event" in e ? e : { event: e }));
  const truncated = list.some((e) => e.seq !== undefined && e.seq > MAX_RUN_EVENTS);
  if (truncated || list.some((e) => e.event.kind === "dropped")) return { reported: false, withheld: USAGE_INCOMPLETE };
  const usage = list.map((e) => e.event).filter((e) => e.kind === "usage");
  const cumulative = usage.filter((e) => e.cumulative === true);
  const counted = cumulative.length > 0 ? [cumulative.at(-1)!] : usage;
  if (counted.length === 0) return { reported: false };
  const field = (pick: (e: NormalizedEvent) => number | undefined): number | undefined => {
    let sum = 0;
    for (const e of counted) {
      const v = pick(e);
      if (v === undefined) return undefined;
      sum += v;
    }
    return sum;
  };
  const input = field((e) => e.input_tokens);
  const output = field((e) => e.output_tokens);
  const cached = field((e) => e.cached_tokens);
  return {
    reported: true,
    ...(input !== undefined ? { input } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(cached !== undefined ? { cached } : {}),
  };
}

/**
 * The mandatory sandbox claims every laptop run's policy declares (workbench design, Attestation).
 * The daemon's probes for them (workbench plan task 6.5) are not built, so no run carries a per-claim
 * result yet and each reads "not established": never "observed" without evidence.
 */
export const MANDATORY_CLAIMS = [
  "Agent actions cannot read the login folders",
  "Agent actions have no network",
  "Agent writes stay in the workspace",
] as const;

export type ClaimResult = "observed" | "refuted" | "not established";

export interface AttestationLine {
  claim: string;
  result: ClaimResult;
}

type ClaimObservation = { claim: string; result: "observed" | "refuted" | "unverifiable" };

export function attestationLines(run: Run): AttestationLine[] {
  // Read per-claim observations if the run ever carries them; until then every claim is not established.
  const recorded = (run as Run & { isolation_attestation?: { claims?: ClaimObservation[] } }).isolation_attestation?.claims ?? [];
  return MANDATORY_CLAIMS.map((claim) => {
    const seen = recorded.find((c) => c.claim.toLowerCase() === claim.toLowerCase());
    const result: ClaimResult = seen?.result === "observed" ? "observed" : seen?.result === "refuted" ? "refuted" : "not established";
    return { claim, result };
  });
}

/** Where a stop stands, from the run record: never "stopped" before the daemon confirms it. */
export function stopState(run: Run): { label: string; final: boolean } | null {
  const terminal = run.status !== "queued" && run.status !== "running";
  if (run.outcome_unknown && !run.reconciliation) return { label: "Outcome unknown", final: true };
  if (terminal) {
    if (!run.stop_requested_at && run.status !== "stopped") return null;
    const words: Record<string, string> = { stopped: "Stopped", succeeded: "Finished before the stop took effect", failed: "Did not finish", lost: "Lost" };
    return { label: words[run.status] ?? run.status, final: true };
  }
  if (run.stop_requested_at) return { label: "Stopping", final: false };
  return null;
}

/** The card's draft note for the next run: kept per package and revision for this browser tab. */
export const noteKey = (packageId: string, revision: number) => `cr.note.${packageId}.${revision}`;

export function readNote(packageId: string, revision: number): string {
  try {
    return sessionStorage.getItem(noteKey(packageId, revision)) ?? "";
  } catch {
    return "";
  }
}

export function writeNote(packageId: string, revision: number, text: string): void {
  try {
    if (text) sessionStorage.setItem(noteKey(packageId, revision), text);
    else sessionStorage.removeItem(noteKey(packageId, revision));
  } catch {
    // A note is a convenience; storage may be unavailable.
  }
}
