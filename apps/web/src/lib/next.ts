import { plainStop } from "./plainError.js";
import type { ActionDescriptor, AdminView, OfficeItem, PackageView, PersonVerificationEntry, Run, WorkPackage } from "../api/types.js";
import { CHECKER_COULD_NOT_CONFIRM, NEEDS_YOUR_DECISION, blockUnverifiedAccept, boardColumn, isVerified, preCheckState, waitsOnPersonAfterCheck } from "./board.js";

export type NextLine = {
  tone: "needs" | "wait" | "block" | "ok";
  text: string;
  command?: string;
  /** The line describes a running agent, even when its start time is unavailable. */
  running?: true;
  /** Set on the line of a run that is executing now: when it started, so the card can show the elapsed time. */
  since?: string;
  /** The run a "requeue" line would queue again. */
  runId?: string;
  /** One more line under the next step: what went wrong, in the runner's words. */
  detail?: string;
};

/**
 * The run that ended without a result and is the card's to fix: the newest author or pre-check run,
 * when it failed, was stopped or was lost and has not been queued again. A failed check is not the author's fault, so the next step is to run it again, not to return the work.
 */
export function stalledRun(runs: readonly Run[] | undefined, revision?: number): Run | undefined {
  // A run of an earlier revision is history: after a return the card is back in Agent working and its
  // new attempt has not been queued yet, so an old failure must not read as this attempt's.
  const newest = [...(runs ?? [])]
    .filter((r) => (r.role === "author" || r.role === "pre-check") && (revision === undefined || r.package_revision === undefined || r.package_revision === revision))
    .sort((a, b) => (Date.parse(b.queued_at) || 0) - (Date.parse(a.queued_at) || 0))[0];
  if (!newest) return undefined;
  if (newest.status !== "failed" && newest.status !== "stopped" && newest.status !== "lost") return undefined;
  if (newest.requeued_as !== undefined) return undefined;
  return newest;
}

/** What to tell the person about a run that ended without a result, and the one thing to do. */
export function stalledLine(run: Run, checkBlocked?: { reason?: string }): NextLine {
  const who = run.role === "pre-check" ? "The check" : "The agent";
  const what =
    run.status === "lost" ? `${who} stopped answering` : run.status === "stopped" ? `${who} was stopped` : `${who} could not finish`;
  // The plain sentence, not the runner's own text: that stays one click away in the run log.
  const detail = plainStop(run.error, run.failure_kind)?.what;
  // A check of this same deliverable already failed: the server refuses another until the author
  // revises it or the owner signs an override, so Run again would only be refused.
  if (run.role === "pre-check" && checkBlocked) {
    return {
      tone: "needs",
      text: `${what}, and an earlier check of this work failed. Revise it, or sign an override to check it again`,
      command: "open-checks",
      runId: run.id,
      ...(detail ? { detail: detail.length > 160 ? `${detail.slice(0, 157)}...` : detail } : {}),
    };
  }
  // Its process may still be running somewhere: requeue stays shut until the run log settles it.
  if (run.outcome_unknown !== undefined && run.reconciliation === undefined) {
    return {
      tone: "needs",
      // A run that reported its end is not one that stopped answering: say which.
      text: /lease|restarted|renewing/.test(run.outcome_unknown.reason ?? "")
        ? `${what}, and it may not have stopped. Open its run log to confirm, then run it again`
        : `${what}. Open its run log to run it again`,
      command: "open-run-log",
      runId: run.id,
      ...(detail ? { detail: detail.length > 160 ? `${detail.slice(0, 157)}...` : detail } : {}),
    };
  }
  return {
    tone: "needs",
    text: `${what}. Run it again`,
    command: "requeue",
    runId: run.id,
    ...(detail ? { detail: detail.length > 160 ? `${detail.slice(0, 157)}...` : detail } : {}),
  };
}

/** What a running run is doing, in the board's words ("Agent working", "Being checked"). */
const RUN_ROLE_WORD: Record<Run["role"], string> = {
  intake: "Reading your request",
  author: "Agent working",
  "pre-check": "Being checked",
  "requirements-preparer": "Preparing the requirements",
  "technical-preparer": "Preparing the technical inputs",
};

/** The run a card's status line speaks for: one that is running, else the first queued. */
export function activeRun(runs: readonly Run[] | undefined): Run | undefined {
  return runs?.find((r) => r.status === "running") ?? runs?.find((r) => r.status === "queued");
}

/**
 * "Writing tests" from the run's label (written by the runner, never raw model text), or what the
 * role is doing ("Agent working") when it has none; "Waiting for a free agent" while it only waits.
 */
export function runLine(run: Run | undefined): NextLine {
  if (!run) return { tone: "wait", text: "Agent working" };
  const label = run.label?.trim();
  if (run.status === "running") {
    return { tone: "wait", running: true, text: label && label.length > 0 ? label : RUN_ROLE_WORD[run.role] ?? "Agent working", ...(run.started_at ? { since: run.started_at } : {}) };
  }
  return { tone: "wait", text: label && label.length > 0 ? label : run.role === "pre-check" ? "Waiting for a free checker" : "Waiting for a free agent" };
}

export type NextInput = {
  pkg: WorkPackage;
  actions: ActionDescriptor[];
  office: OfficeItem[];
  verifications: PersonVerificationEntry[];
  /**
   * Whether a passing person verification is recorded, exactly as the card's column was chosen with it.
   * null means not known. Leave it out to derive it from `verifications`.
   */
  verified?: boolean | null;
  /** The people who originated the work (user names, from the package view), first originator first. */
  originators: string[];
  /** Whether someone other than every originator could verify it (see hasOtherQualified). */
  otherQualifiedVerifier: boolean;
  runActive: boolean;
  /**
   * Whether a queued pre-check is held for want of a runtime independent of the author's. The work is
   * not the person's to return then: the check has not run. Found by the live persona pass.
   */
  heldPreCheck?: boolean;
  /** The outcome of the latest pre-check (the package view's pre_check.outcome), when there is one. */
  preOutcome?: string;
  /** Runs for the current revision, or explicit hold metadata from a queued run. */
  runs?: readonly Run[];
  waitingReason?: string;
  waitingCause?: Run["waiting_cause"];
  /** The server's refusal of another check of this deliverable (a sticky fail with no unused override). */
  checkBlocked?: { reason?: string } | undefined;
  /** Where accepted work went, with what GitHub last said about its pull request (change record pr-watch). */
  pullRequest?: PackageView["pull_request"];
};

/**
 * An accepted card's line once its pull request is out: what GitHub last said, in fixed words. A draft
 * counts as ready, since Control Rod always opens drafts. Unread, the line is "Accepted" as before.
 */
export function acceptedLine(pr: PackageView["pull_request"]): NextLine {
  const w = pr?.state === "opened" ? pr.watch : undefined;
  if (w?.state === "merged") return { tone: "ok", text: "Merged" };
  if (w?.state === "closed") return { tone: "ok", text: "Pull request closed" };
  // The card is accepted: it asks nothing more of the person. What happens on the pull request is
  // news about that pull request, so it is shown as waiting, never as "Needs you".
  if (w?.conflicts) return { tone: "wait", text: "Pull request conflicts with its base" };
  if (w?.checks === "failing") return { tone: "wait", text: failingWords(w.failing_checks) };
  if (w?.changes_requested) return { tone: "wait", text: "A reviewer asked for changes" };
  if (w?.checks === "pending") return { tone: "wait", text: "Checks running on the pull request" };
  if (w) return { tone: "needs", text: "Pull request ready for you to merge" };
  return { tone: "ok", text: "Accepted" };
}

/** "Pull request check failing: api tests", "Pull request checks failing: api tests and 2 more", or the plain words without names. */
export function failingWords(names: readonly string[] | undefined): string {
  const list = (names ?? []).filter(Boolean);
  if (list.length === 0) return "Pull request checks are failing";
  if (list.length === 1) return `Pull request check failing: ${list[0]}`;
  return `Pull request checks failing: ${list[0]} and ${list.length - 1} more`;
}

/** Why an action is refused, in the API's own words where it gave them. */
function refusalText(a: ActionDescriptor): string {
  if (a.reason) return a.reason;
  if (a.missing && a.missing.length > 0) return `Missing: ${a.missing.join(", ")}`;
  return `${a.label} is not available yet`;
}

/**
 * The one line on a card that says what happens next: the first allowed action, or why the card waits,
 * or that it is blocked for want of a second qualified person (spec 6.2, O6).
 */
/** A queued run held because no agent at all is ready (services/api work.ts, `no-agent:`), whatever its lane. */
export const isNoAgentHold = (run: Pick<Run, "waiting_key">): boolean => run.waiting_key?.startsWith("no-agent:") === true;

/** Decisions a person may always take on live work; they never make the card's next line. */
const ESCAPE_HATCHES: ReadonlySet<string> = new Set(["return", "reject"]);

export function nextLine(i: NextInput): NextLine {
  const { pkg } = i;
  if (pkg.status === "accepted") return acceptedLine(i.pullRequest);
  if (pkg.status === "closed") return { tone: "ok", text: "Closed" };

  // A run that ended without a result needs the person, and the step is to run it again. Returning
  // the work would send a finished author back over a check that never ran. It comes before the
  // verification lines: an earlier pass must not hide a later run that needs recovering.
  const stalled = i.runActive ? undefined : stalledRun(i.runs, pkg.revision);
  if (stalled) return stalledLine(stalled, i.checkBlocked);

  // The author stopped to ask: the card waits on the person's answer.
  const asked = i.runActive ? undefined : i.office.find((o) => o.kind === "question" && o.package_id === pkg.id && o.package_revision === pkg.revision);
  if (asked) return { tone: "needs", text: "An agent asked you a question" };

  const verified = i.verified !== undefined ? i.verified : isVerified(pkg, i.verifications);
  const column = boardColumn(pkg, preCheckState(pkg, i.office), verified);
  // O6: shown to every viewer, since nobody can clear the step, and naming who is excluded and why.
  if (column === "person-verifies" && !i.otherQualifiedVerifier) {
    const who = i.originators.length > 0 ? ` other than ${i.originators.join(", ")}, who wrote it` : "";
    return { tone: "block", text: `Needs a qualified reviewer${who}` };
  }

  const queuedHold = i.runs?.find((r) => r.status === "queued" && (r.waiting_reason !== undefined || r.waiting_cause !== undefined));
  const holdReason = i.waitingReason ?? queuedHold?.waiting_reason;
  const holdCause = i.waitingCause ?? queuedHold?.waiting_cause;
  const hasExplicitHold = holdReason !== undefined || holdCause !== undefined;
  const isIndependenceHold = hasExplicitHold
    ? holdCause === "independent-runtime" ||
      (holdCause === undefined &&
        (i.heldPreCheck || queuedHold?.role === "pre-check") &&
        (holdReason === undefined || /independent runtime/i.test(holdReason)))
    : Boolean(i.heldPreCheck);

  // No agent is ready at all: only the person can fix that, so the card asks for it in the Inbox's words.
  const noAgent = i.runs?.find((r) => r.status === "queued" && isNoAgentHold(r));
  if (noAgent) return { tone: "needs", text: noAgent.waiting_reason ?? "No agent is ready. Open Setup." };

  // A check held for its checker's usage limit can wait a day (#400): the card says so in the server's
  // words (whose limit, until when) and offers Setup, where another agent can be made ready to take it.
  const limitHeld = i.runs?.find((r) => r.status === "queued" && r.role === "pre-check" && r.waiting_cause === "usage-limit");
  if (limitHeld) return { tone: "needs", text: limitHeld.waiting_reason ?? "The check waits for its agent's usage limit to reset", command: "open-setup" };

  if (isIndependenceHold) {
    return {
      tone: "needs",
      text: holdReason ? `Check waiting: ${holdReason}` : "Check waiting for an agent other than the author's, or your signed override",
    };
  }

  // The checker could not tell and nothing is queued or running: only the person can move the card.
  if (!i.runActive && waitsOnPersonAfterCheck(pkg, i.preOutcome, i.runs)) {
    return { tone: "needs", text: NEEDS_YOUR_DECISION, detail: CHECKER_COULD_NOT_CONFIRM };
  }

  // Ruling 16: the verification outranks an allowed accept (screen-only until D-4; see blockUnverifiedAccept).
  const offered = blockUnverifiedAccept(pkg, i.actions, verified);
  // Only a step that moves the work forward makes a card read "Needs you". Return and Reject are
  // always open on live work (with a reason), so naming them would mark every card in work as
  // waiting on a person when nothing is asked of anyone.
  // Editing a draft is optional: when the draft can also be released, the card asks for that.
  const forward = offered.filter((a) => a.allowed && !ESCAPE_HATCHES.has(a.command));
  const first = forward.find((a) => a.command !== "draft.edit") ?? forward[0];
  if (first) return { tone: "needs", text: first.label, command: first.command };

  if (column === "person-verifies") return { tone: "wait", text: "Waiting for a reviewer" };
  if (preCheckState(pkg, i.office) === "disputed") return { tone: "block", text: "The check found problems with this work" };
  if (hasExplicitHold) return { tone: "wait", text: holdReason ? `Held: ${holdReason}` : `Held: ${holdCause}` };
  if (i.runActive) return runLine(activeRun(i.runs));

  const refused = offered.find((a) => !a.allowed);
  return { tone: "wait", text: refused ? refusalText(refused) : "Nothing to do yet" };
}

/** The verify role set, as the server's ACTION_ROLES.verify (services/api/src/authority.ts). */
const VERIFY_ROLES = ["checker", "approver", "engineer-in-responsible-charge"];

/**
 * Whether some member other than every originator could verify the work, by the server's rules as
 * far as the web can see them (services/api/src/person-verification.ts admissible, authority.ts
 * gapsIn): an active member whose latest qualification version is not revoked, holds a verify role,
 * covers the grade and, for Safety and Material work with a discipline, that discipline.
 * `excluded` holds the originators' member ids. Licence currency for Safety work is not visible to
 * the web, so a lapsed licence can make this say yes when the server would refuse; Task 7 reads
 * eligibility from the server instead.
 */
export function hasOtherQualified(admin: AdminView, needs: { grade: string; discipline?: string }, excluded: ReadonlySet<string>): boolean {
  const active = new Set(admin.members.filter((m) => m.status === "active").map((m) => m.id));
  const latest = new Map<string, AdminView["registry"]["qualifications"][number]>();
  for (const q of admin.registry.qualifications) {
    const seen = latest.get(q.member_id);
    if (!seen || q.version > seen.version) latest.set(q.member_id, q);
  }
  const grade = needs.grade || "general-service";
  return [...latest.values()].some(
    (q) =>
      !q.revoked &&
      active.has(q.member_id) &&
      !excluded.has(q.member_id) &&
      q.roles.some((r) => VERIFY_ROLES.includes(r)) &&
      q.grades.includes(grade as never) &&
      (grade === "general-service" || !needs.discipline || q.disciplines.includes(needs.discipline)),
  );
}
