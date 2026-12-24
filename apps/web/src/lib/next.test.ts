import { describe, expect, it } from "vitest";
import type { ActionDescriptor, AdminView, OfficeItem, PersonVerificationEntry, Run, WorkPackage } from "../api/types.js";
import { pkg } from "../test/fixtures.js";
import { hasOtherQualified, nextLine, stalledRun, type NextInput } from "./next.js";

const allowed = (command: string, label = command): ActionDescriptor => ({ command, label, allowed: true, signature: "direct" });
const refused = (command: string, reason?: string, missing?: string[]): ActionDescriptor => ({ command, label: command, allowed: false, signature: "none", ...(reason ? { reason } : {}), ...(missing ? { missing } : {}) });

/** `column: "person-verifies"` builds a Safety package in verification with a passed pre-check. */
function input(over: Partial<Omit<NextInput, "pkg">> & { status?: WorkPackage["status"]; grade?: WorkPackage["grade"]; column?: "person-verifies" } = {}): NextInput {
  const { status, grade, column, ...rest } = over;
  const p = column === "person-verifies"
    ? pkg({ status: "in-verification", grade: grade ?? "safety" })
    : pkg({ ...(status ? { status } : {}), ...(grade ? { grade } : {}) });
  const office: OfficeItem[] = column === "person-verifies"
    ? [{ kind: "accept", package_id: p.id, package_revision: p.revision, title: "t", detail: "d", since: "2026-10-22T10:00:00Z" }]
    : [];
  return { pkg: p, actions: [], office, verifications: [], originators: [], otherQualifiedVerifier: true, runActive: false, ...rest };
}

describe("nextLine", () => {
  it("asks the person for an agent when none is ready, whatever the lane", () => {
    const why = "No agent is ready to do this. Open Setup to install or sign in to one; it then starts on its own.";
    const run = { id: "R-1", role: "author", status: "queued", waiting_cause: "lane", waiting_key: "no-agent:internal", waiting_reason: why } as never;
    expect(nextLine(input({ status: "released", runActive: true, runs: [run] }))).toEqual({ tone: "needs", text: why });
  });

  it("says a held pre-check needs an independent runtime or an override, not a return for revision", () => {
    const line = nextLine(input({ status: "in-work", actions: [allowed("return", "Return for revision")], heldPreCheck: true }));
    expect(line.tone).toBe("needs");
    expect(line.text).toMatch(/Check waiting/);
    expect(line.command).toBeUndefined();
  });
  it("says a check held for its checker's usage limit waits, until when, and offers Setup (#400)", () => {
    const why = "Codex's usage limit is used up, so this check waits until it resets, at 13:43 UTC on 2026-12-10. To have it checked sooner, open Setup and get another agent ready.";
    const held = { id: "R-2", role: "pre-check", status: "queued", waiting_cause: "usage-limit", waiting_key: "usage-limit:codex", waiting_reason: why } as never;
    expect(nextLine(input({ status: "in-verification", runActive: true, heldPreCheck: true, runs: [held] }))).toEqual({ tone: "needs", text: why, command: "open-setup" });
    // An author held for its own agent's limit starts by itself at the reset: it stays a plain wait.
    const author = { id: "R-1", role: "author", status: "queued", waiting_cause: "usage-limit", waiting_reason: "Codex's usage limit is used up." } as never;
    expect(nextLine(input({ status: "released", runActive: true, runs: [author] }))).toEqual({ tone: "wait", text: "Held: Codex's usage limit is used up." });
  });
  it("does not mark work in progress as Needs you just because Return is open", () => {
    const acts = [refused("release"), refused("accept"), allowed("return", "Return for revision"), allowed("reject", "Reject")];
    expect(nextLine(input({ status: "in-work", actions: acts, runActive: true })).tone).not.toBe("needs");
    expect(nextLine(input({ status: "in-work", actions: acts })).text).not.toMatch(/Return for revision/);
  });
  it("names the first allowed decision as the next line", () => {
    expect(nextLine(input({ actions: [refused("accept"), allowed("release", "Release")] }))).toEqual({ tone: "needs", text: "Release", command: "release" });
  });
  it("says nobody else can verify, naming who is excluded, to every viewer", () => {
    expect(nextLine(input({ grade: "safety", column: "person-verifies", originators: ["ben", "ana"], otherQualifiedVerifier: false })))
      .toEqual({ tone: "block", text: "Needs a qualified reviewer other than ben, ana, who wrote it" });
    expect(nextLine(input({ column: "person-verifies", originators: [], otherQualifiedVerifier: false })).text).toBe("Needs a qualified reviewer");
  });
  it("uses the verified value it is given, not one recomputed from the list", () => {
    // The list holds a pass, but the caller says it could not tell: the column is Needs signature, not Person verifies.
    const base = input({ column: "person-verifies", originators: ["ben"], otherQualifiedVerifier: false });
    const passed: PersonVerificationEntry = { id: "pv1", package_id: base.pkg.id, package_revision: base.pkg.revision, outcome: "pass", covers_current_subject: true, verifier_member_id: "m", criteria: [], recorded_at: "2026-10-22T10:00:00Z" } as unknown as PersonVerificationEntry;
    expect(nextLine({ ...base, verified: null, verifications: [passed] }).tone).not.toBe("block");
    expect(nextLine({ ...base, verified: false, verifications: [passed] }).tone).toBe("block");
  });
  it("is not blocked when another qualified person exists", () => {
    expect(nextLine(input({ column: "person-verifies", originators: ["ben"], otherQualifiedVerifier: true })).tone).toBe("wait");
  });
  it("puts the verification before an allowed Accept on unverified independent-check work", () => {
    const acts = [allowed("accept", "Accept"), allowed("accept-with-findings", "Accept with findings")];
    expect(nextLine(input({ column: "person-verifies", actions: acts }))).toEqual({ tone: "wait", text: "Waiting for a reviewer" });
    // Unknown verification state is not a pass either.
    expect(nextLine(input({ column: "person-verifies", actions: acts, verified: null })).text).not.toMatch(/^Accept/);
    // Return and Reject are always open; they never make the card read Needs you.
    expect(nextLine(input({ column: "person-verifies", actions: [...acts, allowed("return", "Return")] })).text).toBe("Waiting for a reviewer");
  });
  it("is not blocked once the work is verified", () => {
    const v = [{ package_revision: 0, outcome: "pass", covers_current_subject: true }] as PersonVerificationEntry[];
    const out = nextLine(input({ column: "person-verifies", originators: ["ben"], otherQualifiedVerifier: false, verifications: v, actions: [allowed("accept", "Accept")] }));
    expect(out).toEqual({ tone: "needs", text: "Accept", command: "accept" });
  });
  it("waits with the refusal reason when nothing is allowed", () => {
    expect(nextLine(input({ actions: [refused("accept", "The agent pre-check has not finished")] }))).toEqual({ tone: "wait", text: "The agent pre-check has not finished" });
  });
  it("falls back to what the viewer lacks, then to a plain line", () => {
    expect(nextLine(input({ actions: [refused("accept", undefined, ["Safety grade"])] })).text).toBe("Missing: Safety grade");
    expect(nextLine(input()).text).toBe("Nothing to do yet");
  });
  it("says an agent is working while a run is active and nothing is allowed", () => {
    expect(nextLine(input({ status: "in-work", runActive: true, actions: [refused("accept", "no")] }))).toEqual({ tone: "wait", text: "Agent working" });
  });
  it("blocks on a disputed pre-check", () => {
    const p = pkg({ status: "in-verification" });
    const office: OfficeItem[] = [{ kind: "dispute", package_id: p.id, package_revision: p.revision, title: "t", detail: "d", since: "2026-10-22T10:00:00Z" }];
    expect(nextLine({ ...input(), pkg: p, office }).tone).toBe("block");
  });
  it("reads accepted packages as ok", () => {
    expect(nextLine(input({ status: "accepted" })).tone).toBe("ok");
  });
});

const run = (over: Partial<Run>): Run => ({ id: "R-1", role: "pre-check", status: "failed", queued_at: "2026-11-24T18:13:00Z", ...over }) as Run;

describe("a draft", () => {
  it("asks for the release, not an edit nobody needs, when both are open", () => {
    const line = nextLine(input({ status: "draft", actions: [allowed("draft.edit", "Edit draft"), allowed("release", "Release")] }));
    expect(line).toMatchObject({ tone: "needs", text: "Release", command: "release" });
    expect(nextLine(input({ status: "draft", actions: [allowed("draft.edit", "Edit draft")] })).text).toBe("Edit draft");
  });
});

describe("a run that ended without a result", () => {
  const hatches = [allowed("return", "Return for revision"), allowed("reject", "Reject")];
  it("asks the person to run a failed check again, not to return finished work", () => {
    const line = nextLine(input({ status: "in-verification", actions: hatches, runs: [run({ error: "protected login entry is over the byte limit, so the check cannot count" })] }));
    expect(line).toMatchObject({ tone: "needs", text: "The check could not finish. Run it again", command: "requeue", runId: "R-1" });
    expect(line.detail).toMatch(/sign-in folder was too large/);
  });
  it("names a lost or stopped author run in plain words", () => {
    expect(nextLine(input({ status: "in-work", runs: [run({ role: "author", status: "lost" })] })).text).toBe("The agent stopped answering. Run it again");
    expect(nextLine(input({ status: "in-work", runs: [run({ role: "author", status: "stopped" })] })).text).toBe("The agent was stopped. Run it again");
  });
  it("speaks only for the newest run, and not once it was queued again or while another runs", () => {
    const old = run({ id: "R-old", queued_at: "2026-11-24T18:00:00Z" });
    const ok = run({ id: "R-new", status: "succeeded", queued_at: "2026-11-24T18:20:00Z" });
    expect(stalledRun([old, ok])).toBeUndefined();
    expect(stalledRun([run({ requeued_as: "R-2" })])).toBeUndefined();
    // A failure from an earlier revision is history, not this attempt's.
    expect(stalledRun([run({ package_revision: 1 })], 2)).toBeUndefined();
    expect(stalledRun([run({ package_revision: 2 })], 2)?.id).toBe("R-1");
    expect(nextLine(input({ runActive: true, runs: [run({})] })).command).not.toBe("requeue");
  });
  it("sends a run whose outcome is unknown to its run log first, without offering Run again", () => {
    const line = nextLine(input({ runs: [run({ role: "author", status: "failed", outcome_unknown: { since: "2026-11-24T18:14:00Z", reason: "lease expired" } })] }));
    expect(line.tone).toBe("needs");
    expect(line.text).toMatch(/may not have stopped. Open its run log/);
    expect(line.command).toBe("open-run-log");
  });
  it("does not say the daemon stopped answering when the run reported its end without proof every process stopped", () => {
    for (const reason of ["process group containment cannot prove every process of the run stopped", "the daemon sent no proof that every process of the run stopped"]) {
      const line = nextLine(input({ runs: [run({ outcome_unknown: { since: "2026-11-24T18:14:00Z", reason } })] }));
      expect(line).toMatchObject({ tone: "needs", text: "The check could not finish. Open its run log to run it again", command: "open-run-log" });
    }
    const lapsed = nextLine(input({ runs: [run({ outcome_unknown: { since: "2026-11-24T18:14:00Z", reason: "the lease lapsed before the completion arrived" } })] }));
    expect(lapsed.text).toMatch(/may not have stopped/);
  });
  it("does not offer Run again when an earlier failed check blocks another check of the same work", () => {
    const line = nextLine(input({ status: "in-verification", runs: [run({})], checkBlocked: { reason: "A check of this deliverable already failed." } }));
    expect(line.command).toBe("open-checks");
    expect(line.text).toMatch(/earlier check of this work failed/);
  });
  it("puts a stalled run before the verification lines, so an earlier pass cannot hide it", () => {
    const line = nextLine(input({ column: "person-verifies", originators: ["ben"], otherQualifiedVerifier: false, runs: [run({ status: "lost" })] }));
    expect(line.command).toBe("requeue");
  });
  it("says a runner error in plain words on the card, never the runner's own text", () => {
    expect(nextLine(input({ runs: [run({ error: "x".repeat(400) })] })).detail).toBe("It stopped with an error Control Rod doesn't recognise yet. The agent's own words are under Details.");
    const schema = nextLine(input({ runs: [run({ error: "verification.json does not match the schema, so the check cannot count: jsonschema validation failed with 'https://controlrod.test/CheckerFile.json#'" })] }));
    expect(schema.detail).toBe("The checker's answer came back in a form Control Rod could not read, so the check did not count.");
  });
});

describe("hasOtherQualified", () => {
  const member = (id: string, status: "active" | "suspended" | "retired" = "active") => ({ id, org_id: "o", user_name: id, display_name: id, status });
  const qual = (member_id: string, grades: string[], o: { revoked?: boolean; roles?: string[]; disciplines?: string[]; version?: number } = {}) =>
    ({ org_id: "o", member_id, version: o.version ?? 1, roles: o.roles ?? ["checker"], authorities: [], grades, disciplines: o.disciplines ?? [], revoked: o.revoked ?? false });
  const admin = (members: ReturnType<typeof member>[], quals: ReturnType<typeof qual>[]) =>
    ({ members, registry: { qualifications: quals } }) as unknown as AdminView;
  const safety = { grade: "safety" };

  it("counts an active member with a verify role who covers the grade and is not an originator", () => {
    expect(hasOtherQualified(admin([member("me"), member("you")], [qual("you", ["safety"])]), safety, new Set(["me"]))).toBe(true);
  });
  it("ignores originators, other grades, revoked records and inactive members", () => {
    const a = admin([member("me"), member("b"), member("c"), member("d", "suspended")], [qual("me", ["safety"]), qual("b", ["material"]), qual("c", ["safety"], { revoked: true }), qual("d", ["safety"])]);
    expect(hasOtherQualified(a, safety, new Set(["me"]))).toBe(false);
  });
  it("excludes every originator, not only the viewer", () => {
    const a = admin([member("me"), member("ana"), member("you")], [qual("ana", ["safety"]), qual("you", ["safety"])]);
    expect(hasOtherQualified(a, safety, new Set(["ana", "you"]))).toBe(false);
    expect(hasOtherQualified(a, safety, new Set(["ana"]))).toBe(true);
  });
  it("needs a checker, approver or engineer in responsible charge role", () => {
    const only = (roles: string[]) => hasOtherQualified(admin([member("you")], [qual("you", ["safety"], { roles })]), safety, new Set());
    expect(only(["originator", "discipline-lead"])).toBe(false);
    for (const r of ["checker", "approver", "engineer-in-responsible-charge"]) expect(only([r])).toBe(true);
  });
  it("needs the package discipline for Safety and Material work, not for General service", () => {
    const a = admin([member("you")], [qual("you", ["safety", "general-service"], { disciplines: ["civil"] })]);
    expect(hasOtherQualified(a, { grade: "safety", discipline: "mechanical" }, new Set())).toBe(false);
    expect(hasOtherQualified(a, { grade: "safety", discipline: "civil" }, new Set())).toBe(true);
    expect(hasOtherQualified(a, { grade: "general-service", discipline: "mechanical" }, new Set())).toBe(true);
  });
  it("reads only the latest qualification version of each member", () => {
    const a = admin([member("you")], [qual("you", ["safety"], { version: 1 }), qual("you", ["safety"], { version: 2, revoked: true })]);
    expect(hasOtherQualified(a, safety, new Set())).toBe(false);
  });
});

describe("an accepted card's pull request (change record pr-watch)", () => {
  const opened = (watch?: { state: "open" | "merged" | "closed"; checks: "passing" | "failing" | "pending" | "none"; conflicts?: boolean; failing_checks?: string[]; changes_requested?: boolean }) => ({
    state: "opened" as const, url: "https://github.com/o/r/pull/1", at: "2026-11-28T01:00:00Z",
    ...(watch ? { watch: { ...watch, read_at: "2026-11-28T02:00:00Z" } } : {}),
  });
  const line = (pr?: NextInput["pullRequest"]) => nextLine(input({ status: "accepted", ...(pr ? { pullRequest: pr } : {}) }));

  it("says Accepted as before when GitHub has not been read", () => {
    expect(line()).toEqual({ tone: "ok", text: "Accepted" });
    expect(line(opened())).toEqual({ tone: "ok", text: "Accepted" });
    expect(line({ state: "not-opened", detail: "x", at: "2026-11-28T01:00:00Z" })).toEqual({ tone: "ok", text: "Accepted" });
  });

  it("asks for the person only when there is something to do", () => {
    expect(line(opened({ state: "open", checks: "passing" }))).toEqual({ tone: "needs", text: "Pull request ready for you to merge" });
    expect(line(opened({ state: "open", checks: "none" })).tone).toBe("needs");
    expect(line(opened({ state: "open", checks: "failing" }))).toEqual({ tone: "wait", text: "Pull request checks are failing" });
    expect(line(opened({ state: "open", checks: "pending" }))).toEqual({ tone: "wait", text: "Checks running on the pull request" });
    expect(line(opened({ state: "open", checks: "passing", changes_requested: true }))).toEqual({ tone: "wait", text: "A reviewer asked for changes" });
    expect(line(opened({ state: "open", checks: "pending", changes_requested: true })).text).toBe("A reviewer asked for changes");
    expect(line(opened({ state: "merged", checks: "passing" }))).toEqual({ tone: "ok", text: "Merged" });
    expect(line(opened({ state: "closed", checks: "failing" }))).toEqual({ tone: "ok", text: "Pull request closed" });
  });

  it("names the failing check, and says a conflict instead of ready to merge", () => {
    expect(line(opened({ state: "open", checks: "failing", failing_checks: ["api tests"] }))).toEqual({ tone: "wait", text: "Pull request check failing: api tests" });
    expect(line(opened({ state: "open", checks: "failing", failing_checks: ["api tests", "lint", "web"] })).text).toBe("Pull request checks failing: api tests and 2 more");
    expect(line(opened({ state: "open", checks: "passing", conflicts: true }))).toEqual({ tone: "wait", text: "Pull request conflicts with its base" });
  });
});

describe("a card whose agent asked a question", () => {
  it("reads Needs you until the person answers, and not while a run is going", () => {
    const base = input({ status: "in-work" });
    const q: OfficeItem = { kind: "question", package_id: base.pkg.id, package_revision: base.pkg.revision, title: "t", detail: "Metric or imperial?", since: "2026-12-05T10:00:00Z" };
    expect(nextLine({ ...base, office: [q] })).toEqual({ tone: "needs", text: "An agent asked you a question" });
    expect(nextLine({ ...base, office: [q], runActive: true }).text).not.toBe("An agent asked you a question");
    expect(nextLine({ ...base, office: [{ ...q, package_revision: base.pkg.revision + 1 }] }).text).not.toBe("An agent asked you a question");
  });
});

describe("a card whose checker could not tell", () => {
  const acts = [allowed("accept-with-findings", "Accept with findings"), allowed("return", "Return for revision")];
  it("says it needs the person, with the reason, not Being checked", () => {
    const line = nextLine({ ...input({ status: "in-verification", actions: acts }), preOutcome: "inconclusive", runs: [run({ role: "pre-check", status: "succeeded" })] });
    expect(line).toEqual({ tone: "needs", text: "Needs your decision", detail: "The checker could not confirm this work" });
  });
  it("does not say it while a check is queued or running", () => {
    for (const status of ["queued", "running"] as const) {
      const line = nextLine({ ...input({ status: "in-verification", actions: acts, runActive: status === "running" }), preOutcome: "inconclusive", runs: [run({ role: "pre-check", status })] });
      expect(line.text).not.toBe("Needs your decision");
    }
  });
  it("does not say it for a failed or passed check, or outside verification", () => {
    for (const preOutcome of ["fail", "pass"]) {
      expect(nextLine({ ...input({ status: "in-verification", actions: acts }), preOutcome, runs: [] }).text).not.toBe("Needs your decision");
    }
    expect(nextLine({ ...input({ status: "in-work", actions: acts }), preOutcome: "inconclusive", runs: [] }).text).not.toBe("Needs your decision");
  });
});
