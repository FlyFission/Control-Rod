import type { Artifact, Decision, DecisionKind, Finding, PackageView, WorkPackage } from "../api/types.js";
import { AGENTS } from "./agents.js";
import { boardColumn, COLUMNS, needsIndependentCheck, type ColumnId } from "./board.js";
import { baseName } from "./format.js";
import { NOTE_FALLBACK } from "./decide.js";
import { MODE_COPY, type EngineeringMode } from "./mode.js";
import { runtimeName } from "./runtimeName.js";
import { stalledRun } from "./next.js";

/**
 * Plain-words helpers for the review drawer: where a card stands, what was decided, what the
 * result and the pull request are, and the checker's findings made readable. Pure functions, so
 * each rule is tested on its own (cardOutcome.test.ts).
 */

/* ---------- findings ---------- */

export type FindingParts = {
  /** The first sentence of the finding, without a leading "path:line:" prefix. */
  headline: string;
  /** What to do about it, when the text has a " Fix: " part. */
  fix?: string;
  /** Any text between the first sentence and the fix; kept so nothing the checker wrote is lost. */
  more?: string;
  /** Where it is: from the finding's own location, else from the "path:line:" prefix. */
  where?: { path: string; line?: number; text: string };
};

// A leading "out/report.md:214,230: " (a path with an extension, optional line numbers, a colon).
const PREFIX = /^\s*((?:[\w@.-]+\/)*[\w@-][\w@.-]*\.[A-Za-z0-9]{2,6})(:\d+(?:[-,]\d+)*)?:\s+/;
const SENTENCE_END = /[.!?](?=\s+[A-Z("'`]|\s*$)/;
const FIX_MARK = /\s+Fix:\s+/;

/** Splits one finding into a headline, a suggested fix and a location. */
export function splitFinding(f: Pick<Finding, "text" | "location">): FindingParts {
  let text = f.text.trim();
  let prefixPath: string | undefined;
  let prefixLines: string | undefined;
  const m = PREFIX.exec(text);
  if (m) {
    prefixPath = m[1]!;
    prefixLines = m[2]?.slice(1);
    text = text.slice(m[0].length);
  }
  let fix: string | undefined;
  const fm = FIX_MARK.exec(text);
  if (fm) {
    fix = text.slice(fm.index + fm[0].length).trim() || undefined;
    text = text.slice(0, fm.index).trim();
  }
  let headline = text;
  let more: string | undefined;
  const se = SENTENCE_END.exec(text);
  if (se) {
    headline = text.slice(0, se.index + 1).trim();
    more = text.slice(se.index + 1).trim() || undefined;
  }
  let where: FindingParts["where"];
  if (f.location) {
    const { path, line } = f.location;
    let text = line === undefined ? path : `${path}:${line}`;
    // The text's own prefix keeps a line range such as 12-14 when it names the same file.
    if (prefixPath === path && prefixLines !== undefined) text = `${path}:${prefixLines}`;
    where = { path, ...(line !== undefined ? { line } : {}), text };
  } else if (prefixPath) {
    const first = prefixLines ? Number.parseInt(prefixLines, 10) : undefined;
    where = { path: prefixPath, ...(first !== undefined && !Number.isNaN(first) ? { line: first } : {}), text: prefixLines ? `${prefixPath}:${prefixLines}` : prefixPath };
  }
  return { headline, ...(fix ? { fix } : {}), ...(more ? { more } : {}), ...(where ? { where } : {}) };
}

const ENV_STRONG: readonly RegExp[] = [
  /\bno\b[^.]{0,60}\bcheckout\b/i,
  /not a git repository/i,
  /\bEPERM\b/,
  /could not be (run|executed)/i,
  /\bdid not run\b/i,
  /not present in (the |this )?([\w-]+ )?workspace/i,
];
const ENV_SANDBOX = /\bsandbox/i;
const ENV_TROUBLE = /(denied|failed|could not|did not|cannot|refused|blocked|exited)/i;

/** Whether one finding is about the place the checking happened, not about the work. */
export function isEnvironmentFinding(f: Pick<Finding, "text" | "evidence">): boolean {
  const all = `${f.text} ${f.evidence ?? ""}`;
  if (ENV_STRONG.some((r) => r.test(all))) return true;
  return ENV_SANDBOX.test(all) && ENV_TROUBLE.test(all);
}

/** True only when there are findings and every one of them is about the checking environment. */
export function allEnvironmentFindings(findings: readonly Pick<Finding, "text" | "evidence">[]): boolean {
  return findings.length > 0 && findings.every(isEnvironmentFinding);
}

const SEVERITY_ORDER = ["critical", "major", "minor", "info"] as const;

/** "3 findings: 2 major, 1 minor", or "No findings". */
export function findingsSummary(findings: readonly Pick<Finding, "severity">[]): string {
  if (findings.length === 0) return "No findings";
  const parts = SEVERITY_ORDER.flatMap((s) => {
    const n = findings.filter((f) => f.severity === s).length;
    return n > 0 ? [`${n} ${s}`] : [];
  });
  return `${findings.length} ${findings.length === 1 ? "finding" : "findings"}: ${parts.join(", ")}`;
}

/** An agent's short name as the pickers say it ("Antigravity", "Claude"). */
export function agentShortName(provider: string): string {
  const id = runtimeName(provider);
  return AGENTS.find((a) => a.id === id)?.name.replace(/ (Code|CLI)$/, "") ?? provider;
}

/** Who checked: the newest pre-check run's agent, else the newest attempt's, else a plain fallback. */
export function checkedBy(view: Pick<PackageView, "runs" | "checker_attempts">): string {
  const run = [...(view.runs ?? [])].filter((r) => r.role === "pre-check" && r.runtime?.provider).sort((a, b) => (Date.parse(b.queued_at) || 0) - (Date.parse(a.queued_at) || 0))[0];
  if (run?.runtime?.provider) return `Checked by ${agentShortName(run.runtime.provider)}`;
  const att = [...(view.checker_attempts ?? [])].filter((a) => a.checker_runtime && a.checker_runtime !== "unassigned").sort((a, b) => (b.seq ?? 0) - (a.seq ?? 0))[0];
  if (att) return `Checked by ${agentShortName(att.checker_runtime)}`;
  return "Checked by the checker";
}

/** The attempts at this version of the card, newest last. */
function attemptsNow(view: Pick<PackageView, "package" | "checker_attempts">) {
  return (view.checker_attempts ?? []).filter((a) => a.package_revision === view.package.revision);
}

/** "Checked 3 times, inconclusive each time." when the checker was asked more than once; else undefined. */
export function attemptsLine(view: Pick<PackageView, "package" | "checker_attempts">): string | undefined {
  const a = attemptsNow(view);
  if (a.length < 2) return undefined;
  const same = a.every((x) => x.counts_as === a[0]!.counts_as);
  if (same) return `Checked ${a.length} times, ${a[0]!.counts_as} each time.`;
  return `Checked ${a.length} times. The latest result was ${a[a.length - 1]!.counts_as}.`;
}

/* ---------- stages ---------- */

export type StageState = "done" | "current" | "skipped" | "upcoming";
export type StageItem = { id: ColumnId; label: string; state: StageState };

/** The pre-check record, only when it belongs to this version of the card. */
export function currentPre(view: Pick<PackageView, "package" | "pre_check">) {
  const p = view.pre_check;
  return p && p.package_revision === view.package.revision ? p : undefined;
}

/**
 * The named stages with the current one marked. Accepting during the pre-check skips the stages
 * between the check and Accepted; those are marked "skipped", not "done".
 */
export function stageItems(view: Pick<PackageView, "package" | "pre_check">, mode: EngineeringMode): StageItem[] {
  const pkg = view.package;
  const words = MODE_COPY[mode].boardColumns;
  const ids = COLUMNS.map((c) => c.id).filter((id) => id !== "person-verifies" || needsIndependentCheck(pkg));
  const outcome = currentPre(view)?.outcome;
  const at: ColumnId | null = pkg.status === "closed" ? null : boardColumn(pkg, outcome === "pass" ? "passed" : "none", null);
  const here = at === null ? -1 : ids.indexOf(at);
  const skipped = acceptedDuringCheck(view);
  const check = ids.indexOf("agent-check");
  return ids.map((id, i) => {
    // With no column (a closed card) here is -1, so every stage stays upcoming.
    let state: StageState = i < here ? "done" : "upcoming";
    if (i === here) state = "current";
    if (skipped && i > check && i < here) state = "skipped";
    // Accepted is where the card ends, so it reads as done, not as something under way.
    if (pkg.status === "accepted" && i === here) state = "done";
    return { id, label: words[id], state };
  });
}

/** True for work accepted before the checker passed it: the later review steps never happened. */
export function acceptedDuringCheck(view: Pick<PackageView, "package" | "pre_check">): boolean {
  return view.package.status === "accepted" && currentPre(view)?.outcome !== "pass";
}

/** One sentence under the stages: what is happening and what, if anything, the person must do. */
export function stageSentence(view: Pick<PackageView, "package" | "pre_check" | "runs" | "checker_attempts"> & { question?: unknown }): string {
  const pkg = view.package;
  const runs = view.runs ?? [];
  const live = (role: string) => runs.some((r) => r.role === role && r.package_revision === pkg.revision && (r.status === "running" || r.status === "queued"));
  switch (pkg.status) {
    case "draft":
      return "This card is ready. Release it to hand it to an agent.";
    case "released":
    case "in-work":
      if (!live("author") && view.question) return "The agent stopped to ask you something.";
      if (stalledRun(runs, pkg.revision)) return "The agent stopped before it finished. It is waiting for you.";
      return live("author") ? "An agent is working on it. There is nothing for you to do yet." : "Waiting for an agent to take this card.";
    case "in-verification": {
      if (live("pre-check")) return "The checker is looking at the agent's work. There is nothing for you to do yet.";
      const o = currentPre(view)?.outcome;
      if (o === "pass") return "The checker passed this work. It is ready for your sign-off.";
      if (o === "fail") return "The checker found problems. Send it back with a note, or close the card.";
      if (o === "inconclusive") {
        const n = attemptsNow(view).length;
        if (n === 0) return "The checker could not confirm this work. It is waiting for you.";
        return `${n === 1 ? "Checked once" : `Checked ${n} times`} without a clear result. It is waiting for you.`;
      }
      if (stalledRun(runs, pkg.revision)) return "The check stopped before it finished. It is waiting for you.";
      if (testsFailedLast(view)) return "The project's tests failed on the agent's work. It is waiting for you.";
      return "Waiting for the check to start.";
    }
    case "accepted":
      return acceptedDuringCheck(view) ? "You accepted this during the pre-check, so the later review steps were skipped." : "Accepted. The work is done.";
    case "closed":
      return "This card is closed.";
  }
}

/**
 * The project's own tests failed on the newest author work and no check ran after it: no new round
 * starts by itself then, so the card waits for the person.
 */
export function testsFailedLast(view: Pick<PackageView, "package" | "pre_check" | "runs">): boolean {
  if (view.package.status !== "in-verification" || currentPre(view)) return false;
  const runs = (view.runs ?? []).filter((r) => r.package_revision === undefined || r.package_revision === view.package.revision);
  if (runs.some((r) => r.status === "running" || r.status === "queued")) return false;
  const newest = [...runs].sort((a, b) => (Date.parse(b.queued_at) || 0) - (Date.parse(a.queued_at) || 0))[0];
  return newest?.role === "author" && newest.status === "succeeded" && newest.tests?.outcome === "failed";
}

/* ---------- decision ---------- */

/** "today 7:31 PM", or "Dec 7, 7:31 PM" for another day. */
export function whenWords(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "at an unknown time";
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `today ${time}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) })}, ${time}`;
}

/** The decisions that can finish a card, by the status they leave it in. */
const FINISHING_KINDS: Partial<Record<WorkPackage["status"], readonly DecisionKind[]>> = {
  accepted: ["accept", "accept-with-findings"],
  closed: ["reject"],
};

/** The decision that finished this card, if the record has one. */
export function finishingDecision(view: Pick<PackageView, "package" | "decisions">): Decision | undefined {
  const kinds = FINISHING_KINDS[view.package.status] ?? [];
  return [...(view.decisions ?? [])]
    .filter((d) => kinds.includes(d.kind))
    .sort((a, b) => (Date.parse(b.decided_at) || 0) - (Date.parse(a.decided_at) || 0))[0];
}

/** "You accepted this with 3 open findings, today 7:31 PM". */
export function decidedLine(view: Pick<PackageView, "package" | "decisions" | "pre_check">, now: Date = new Date()): string | undefined {
  const d = finishingDecision(view);
  if (!d) return undefined;
  let who = d.actor.kind === "human" ? "You" : d.actor.id;
  if (d.signing_policy) who = "Your signing policy";
  const n = currentPre(view)?.findings.length ?? 0;
  let what: string;
  if (d.kind === "reject") what = "closed this card";
  else if (d.kind === "accept-with-findings") what = n > 0 ? `accepted this with ${n} open ${n === 1 ? "finding" : "findings"}` : "accepted this with a note";
  else what = "accepted this";
  return `${who} ${what}, ${whenWords(d.decided_at, now)}`;
}

/** The person's own note on the decision, but not the stand-in text the app writes when none was typed. */
export function decisionNote(d: Pick<Decision, "reason"> | undefined): string | undefined {
  const r = d?.reason?.trim();
  if (!r) return undefined;
  return (Object.values(NOTE_FALLBACK) as string[]).includes(r) ? undefined : r;
}

/** One line under a decision button: what pressing it really does. */
export function decisionHelp(kind: DecisionKind, findingCount: number): string {
  switch (kind) {
    case "accept-with-findings":
      return findingCount > 0
        ? `Marks this done and records the ${findingCount} ${findingCount === 1 ? "finding" : "findings"} as open. Opens a pull request if there are code changes.`
        : "Marks this done with your note. Opens a pull request if there are code changes.";
    case "accept":
      return "Marks this done. Opens a pull request if there are code changes.";
    case "return":
      return "Moves this card back to Ready as a new version, with your note. You release it again for the agent to try once more.";
    case "reject":
      return "Ends this card. It cannot be reopened.";
    case "release":
      return "Hands this card to an agent.";
  }
}

/* ---------- result and pull request ---------- */

const REPORT_EXT = /\.(md|markdown|pdf|docx)$/i;

/** The output to open as "the report": a document that is not under work/ and not RESPONSE.md. */
export function pickReport(outputs: readonly Artifact[]): Artifact | undefined {
  const ok = outputs.filter((o) => {
    const p = o.path.replace(/^\.?\/+/, "");
    if (!REPORT_EXT.test(p)) return false;
    if (/(^|\/)work\//.test(p)) return false;
    const name = baseName(p).toLowerCase();
    return name !== "response.md" && name !== "changes.patch";
  });
  // The shallowest path first, then the order the outputs were listed in.
  return ok.map((o, i) => ({ o, i, depth: o.path.split("/").length })).sort((a, b) => a.depth - b.depth || a.i - b.i)[0]?.o;
}

export type PullRequestWords = {
  tone: "ok" | "wait" | "none" | "problem";
  /** The main sentence. Never a raw git error. */
  text: string;
  /** True when there was nothing to push (an empty patch), whichever way the server recorded it. */
  noChanges?: true;
  /** What to do, when something went wrong. */
  todo?: string;
  /** The server's own words, for a "Technical detail" disclosure. */
  technical?: string;
};

const EMPTY_PATCH = /no valid patches|allow-empty|nothing to open|no patch for|changes nothing/i;

/** The pull request state in plain words, for every state the server can record. */
export function pullRequestWords(pr: PackageView["pull_request"], hasReport: boolean): PullRequestWords | undefined {
  if (!pr) return undefined;
  const nothingToPush = `No pull request. This card produced ${hasReport ? "a report, not code changes" : "no code changes"}, so there was nothing to push.`;
  switch (pr.state) {
    case "opened":
      return { tone: "ok", text: "A draft pull request was opened." };
    case "opening":
      return { tone: "wait", text: `Opening a draft pull request${pr.branch ? ` from ${pr.branch}` : ""}. This page updates when it is done.` };
    case "no-changes":
      return { tone: "none", noChanges: true, text: nothingToPush, ...(pr.detail ? { technical: pr.detail } : {}) };
    case "landed": {
      const where = pr.branch ? `Committed to ${pr.branch}` : "Applied to your folder";
      return pr.undone
        ? { tone: "none", text: `Undone: the work was taken back out of ${pr.branch ?? "your folder"}.` }
        : { tone: "ok", text: pr.merged ? `${where}, merged with changes made since the card started.` : `${where}.` };
    }
    case "held":
      return { tone: "problem", text: "Not applied to your repository. Nothing in it changed.", todo: pr.detail ?? "Merge the work yourself when you are ready.", ...(pr.detail ? { technical: pr.detail } : {}) };
    case "not-opened": {
      const d = pr.detail ?? "";
      const technical = d || undefined;
      if (EMPTY_PATCH.test(d)) return { tone: "none", noChanges: true, text: nothingToPush, ...(technical ? { technical } : {}) };
      if (/lane/i.test(d) && /local branch/i.test(d))
        return { tone: "none", text: "No pull request. This work is marked as not leaving this computer, so it stays on its local branch.", todo: "Push the branch yourself when it may leave.", ...(technical ? { technical } : {}) };
      if (/share one branch/i.test(d))
        return { tone: "none", text: "No pull request. This request became several cards that share one branch.", todo: "Push the branch yourself once every card is accepted.", ...(technical ? { technical } : {}) };
      if (/only a github repository/i.test(d))
        return { tone: "none", text: "No pull request. Only GitHub repositories get one, so the work stays on its local branch.", ...(technical ? { technical } : {}) };
      const retry = /tries again|tried again|try again/i.test(d);
      return {
        tone: "problem",
        text: "The pull request could not be opened.",
        todo: retry ? "Control Rod tries again the next time it starts. You can also push the branch yourself and open it on GitHub." : "Push the branch yourself and open the pull request on GitHub. The technical detail says what stopped it.",
        ...(technical ? { technical } : {}),
      };
    }
  }
}

/** The pull request number from its address, when it has one. */
export function pullRequestNumber(url: string | undefined): string | undefined {
  return url ? /\/pull\/(\d+)/.exec(url)?.[1] : undefined;
}

/** The one short line a finished card shows on the board. */
export function boardOutcomeLine(view: Pick<PackageView, "package" | "outputs" | "pull_request">): string | undefined {
  if (view.package.status !== "accepted") return undefined;
  const report = pickReport(view.outputs ?? []);
  const pr = view.pull_request;
  const w = pullRequestWords(pr, report !== undefined);
  let prPart: string | undefined;
  if (pr && w) {
    if (pr.state === "opened") {
      const n = pullRequestNumber(pr.url);
      prPart = n ? `Pull request #${n}` : "Pull request opened";
    } else if (pr.state === "opening") prPart = "Opening a pull request";
    else if (pr.state === "landed") prPart = pr.undone ? "Undone" : pr.branch ? `Committed to ${pr.branch}` : "Applied to your folder";
    else if (pr.state === "held") prPart = "Not applied";
    else if (w.tone === "none") prPart = w.noChanges ? "No pull request: no code changes" : "No pull request";
    else prPart = "Pull request not opened";
  }
  const parts = [report ? "Report ready" : undefined, prPart].filter((x): x is string => x !== undefined);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/** Where the work lives: the newest standing author run's branch and folder. */
export function workPlace(view: Pick<PackageView, "package" | "runs">): { branch: string; path: string } | undefined {
  const author = [...(view.runs ?? [])]
    .filter((r) => r.role === "author" && r.package_revision === view.package.revision && r.checkout?.branch && ["queued", "running", "succeeded"].includes(r.status))
    .sort((a, b) => (Date.parse(b.queued_at) || 0) - (Date.parse(a.queued_at) || 0))[0];
  return author?.checkout ? { branch: author.checkout.branch, path: author.checkout.path } : undefined;
}

/** Whether a finished-card block should show for this card. */
export const isFinished = (pkg: Pick<WorkPackage, "status">) => pkg.status === "accepted" || pkg.status === "closed";
