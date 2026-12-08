import type { PackageView } from "../../api/types.js";
import { baseName } from "../../lib/format.js";

/** The quiet facts a full card can show, each present only when the board's reads carry it. */
export type CardFacts = {
  /** Where the work is: the branch the author run was bound to, and its worktree folder. */
  where?: { branch: string; folder?: string };
  /** What the check said, in a few plain words. */
  checks?: { text: string };
};

/** Shortens a long name in the middle, so both the start and the end still read. */
export function truncateMiddle(value: string, max = 28): string {
  if (value.length <= max) return value;
  const keep = max - 1;
  const head = Math.ceil(keep / 2);
  return `${value.slice(0, head)}…${value.slice(value.length - (keep - head))}`;
}

/**
 * The facts of one card, from its package view. The branch comes from the newest author run's frozen
 * checkout; the check from the pre-check of the current version. A fact with no data is left out.
 */
export function cardFactsOf(view: PackageView | undefined, revision: number): CardFacts | undefined {
  if (!view) return undefined;
  const out: CardFacts = {};
  const author = [...view.runs]
    .filter((r) => r.role === "author" && r.checkout?.branch)
    .sort((a, b) => (Date.parse(b.queued_at) || 0) - (Date.parse(a.queued_at) || 0))[0];
  if (author?.checkout) {
    const folder = baseName(author.checkout.path.replace(/\/+$/, ""));
    out.where = { branch: author.checkout.branch, ...(folder ? { folder } : {}) };
  }
  const pre = view.pre_check;
  if (pre && pre.package_revision === revision) {
    const n = pre.findings.length;
    const outcome = pre.outcome === "pass" ? "passed" : pre.outcome === "fail" ? "failed" : "inconclusive";
    out.checks = { text: n > 0 ? `Checks ${outcome}, ${n} ${n === 1 ? "finding" : "findings"}` : `Checks ${outcome}` };
  }
  return out.where || out.checks ? out : undefined;
}
