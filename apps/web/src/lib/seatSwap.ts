import type { PackageView } from "../api/types.js";
import { agentLabel } from "./council.js";

/**
 * The card's agent swaps in plain words: the chosen author or checker could not run, so another
 * agent did (ADR 0024 decision 6, and the owner's Dec 2026 checker choice). Never silent.
 */
export function seatSwapLines(view: Pick<PackageView, "author_switch" | "checker_switch"> | undefined): string[] {
  const out: string[] = [];
  const a = view?.author_switch;
  if (a) out.push(`${agentLabel(a.to)} wrote this because ${agentLabel(a.from)} ${a.why}.`);
  const c = view?.checker_switch;
  if (c) {
    out.push(
      c.reason === "unavailable"
        ? `${agentLabel(c.to)} checked this because ${agentLabel(c.from)} ${c.why ?? "couldn't run"}.`
        : `${agentLabel(c.from)}'s usage limit was used up, so ${agentLabel(c.to)} checked this instead.`,
    );
  }
  return out;
}
