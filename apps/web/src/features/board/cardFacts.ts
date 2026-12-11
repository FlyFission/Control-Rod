import type { PackageView } from "../../api/types.js";
import { baseName } from "../../lib/format.js";
import { boardOutcomeLine } from "../../lib/cardOutcome.js";
import { seatSwapLines } from "../../lib/seatSwap.js";

/** The quiet facts a full card can show, each present only when the board's reads carry it. */
export type CardFacts = {
  /** Where the work is: the branch the author run was bound to, and its worktree folder. */
  where?: { branch: string; folder?: string };
  /** What the check said, in a few plain words. */
  checks?: { text: string };
  /** For an accepted card: the result in a few words ("Report ready", "Pull request #12"). */
  outcome?: { text: string };
  /** Another agent took the chosen author's or checker's seat, and why ("Claude wrote this because Codex needs an update."). */
  swap?: { text: string };
  /** Who stood in for whom, so the agent icons say it too. */
  standIns?: { author?: { from: string; to: string }; checker?: { from: string; to: string } };
};

/** Shortens a long name in the middle, so both the start and the end still read. */
export function truncateMiddle(value: string, max = 28): string {
  if (value.length <= max) return value;
  const keep = max - 1;
  const head = Math.ceil(keep / 2);
  return `${value.slice(0, head)}…${value.slice(value.length - (keep - head))}`;
}

const WORK_STANDS: ReadonlySet<string> = new Set(["queued", "running", "succeeded"]);
const OUTCOME_WORDS: Record<string, string | undefined> = { pass: "passed", fail: "failed", inconclusive: "inconclusive" };

/**
 * The facts of one card, from its package view. The branch comes from the newest standing author run of the
 * current version; the check from its pre-check (or "still checking" while one is queued or running). A fact with no data is left out.
 */
export function cardFactsOf(view: PackageView | undefined, revision: number): CardFacts | undefined {
  if (!view) return undefined;
  const out: CardFacts = {};
  // Only this revision's runs, and only a run whose work still stands: a failed, stopped or lost run's
  // checkout is not where the work is now.
  const author = [...view.runs]
    .filter((r) => r.role === "author" && r.package_revision === revision && r.checkout?.branch && WORK_STANDS.has(r.status))
    .sort((a, b) => (Date.parse(b.queued_at) || 0) - (Date.parse(a.queued_at) || 0))[0];
  if (author?.checkout) {
    const folder = baseName(author.checkout.path.replace(/\/+$/, ""));
    out.where = { branch: author.checkout.branch, ...(folder ? { folder } : {}) };
  }
  const checking = view.runs.some((r) => r.role === "pre-check" && r.package_revision === revision && (r.status === "queued" || r.status === "running"));
  const pre = view.pre_check;
  if (checking) {
    // A check of this version is under way: the earlier result, if any, is not the answer yet.
    out.checks = { text: "Checks still checking" };
  } else if (pre && pre.package_revision === revision) {
    const outcome = OUTCOME_WORDS[pre.outcome];
    if (outcome) {
      const n = pre.findings.length;
      out.checks = { text: n > 0 ? `Checks ${outcome}, ${n} ${n === 1 ? "finding" : "findings"}` : `Checks ${outcome}` };
    }
  }
  const outcome = boardOutcomeLine(view);
  if (outcome) out.outcome = { text: outcome };
  const swaps = seatSwapLines(view);
  if (swaps.length) {
    out.swap = { text: swaps.join(" ") };
    out.standIns = {
      ...(view.author_switch ? { author: { from: view.author_switch.from, to: view.author_switch.to } } : {}),
      ...(view.checker_switch ? { checker: { from: view.checker_switch.from, to: view.checker_switch.to } } : {}),
    };
  }
  return out.where || out.checks || out.outcome || out.swap ? out : undefined;
}
