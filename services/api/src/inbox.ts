import type { Db } from "./db/index.js";
import { adminActions, callerFor } from "./admin.js";
import { ACTION_ROLES, highConsequence, holdsHardwareKey, needsOf, signingGaps } from "./authority.js";
import { bindingSentence, plural } from "./binding.js";
import { eventPosition, eventsForDigest } from "./events.js";
import { pendingConfirmation } from "./preparation/subjects.js";
import { currentQualification } from "./tenancy.js";
import { runSubject, scramAttention, scramHolding, scramOfHold } from "./scram.js";
import { budgetOfHold } from "./budgets.js";
import { currentPackage, instructionFilesOf, office, packageActions, subjectOf } from "./work.js";
import type { PackageRow, WorkConfig } from "./work-types.js";

/**
 * The Inbox (specification 12, AttentionItem in 5.11; plan task 3.3): what waits on the viewing
 * person, ordered by gate risk then age, each decision stating exactly what a signature would bind;
 * what waits on someone else, apart; and a six line "since you last looked" digest (OV-01, OV-09).
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- records are validated JSON */
type Json = any;

/** Items older than this count as late in the digest. */
export const LATE_AFTER_MS = 24 * 60 * 60 * 1000;

/** Decisions each kind of item asks for. */
const DECISIONS: Record<string, string[]> = {
  release: ["release"],
  accept: ["accept", "accept-with-findings", "return", "reject"],
  dispute: ["return", "reject", "accept-with-findings"],
  unfinished: ["return", "reject", "accept-with-findings"],
};

/** Items that stand for a run that ended without a verdict the person can accept: requeueing settles them too. */
const ENDED = new Set(["dispute", "unfinished"]);

const RIGOR_TIER: Record<string, number> = { "high-consequence": 0, standard: 1, quick: 2, administrative: 3 };
const GATE_LABEL = ["High consequence gate", "Standard gate", "Quick gate", "Administrative gate"];

/**
 * Gate risk, highest first: a security hold, an agent held waiting, an unknown outcome, a dispute,
 * then gate decisions by consequence (Safety and Material grade or high consequence rigor first).
 */
export function gateRisk(kind: string, pkg: Json | undefined, outcomeUnknown = false): { rank: number; label: string } {
  switch (kind) {
    case "scram":
      return { rank: 0, label: "Security hold" };
    case "permission":
      return { rank: 10, label: "Holds an agent" };
    case "lost":
      return outcomeUnknown ? { rank: 20, label: "Outcome unknown" } : { rank: 21, label: "Run lost" };
    case "question":
      return { rank: 15, label: "An agent asked you" };
    case "dispute":
      return { rank: 30, label: "Check that disagreed" };
    case "unfinished":
      return { rank: 30, label: "Did not finish" };
  }
  const tier = pkg && highConsequence(needsOf(pkg)) ? 0 : (RIGOR_TIER[String(pkg?.rigor_mode)] ?? 1);
  return { rank: 40 + tier, label: GATE_LABEL[tier]! };
}

/** "someone who is an approver or a checker", from the roles that may take an action. */
const who = (roles: readonly string[]) => (roles.length ? `someone who is ${roles.map(article).join(" or ")}` : "someone qualified");
const article = (w: string) => `${/^[aeiou]/i.test(w) ? "an" : "a"} ${w}`;
const refusedForScram = (actions: Json[]) => actions.some((a) => a.reason_code === "scram-stopped");

/**
 * Who resolves a waiting agent's hold, when it is not the viewer; null when the viewer may. An
 * independence hold needs an approver's override (with an attested hardware key for high
 * consequence work, as signing it requires), a pin hold an administrator's pin, a lane hold lane
 * authority, and a preparation hold someone who may return the package for revision. Holds
 * recorded before causes existed stay the owner's.
 */
async function holdResolver(db: Db, cfg: WorkConfig, user: string, run: Json, body: Json, standing: Map<string, Json>, authorities: Set<string>): Promise<{ who: string; why: string } | null> {
  switch (run?.waiting_cause) {
    case "independent-runtime": {
      const needs = needsOf(body ?? {});
      const gaps = await signingGaps(db, user, "override-independence", needs);
      if (gaps.length > 0) return { who: who(ACTION_ROLES["override-independence"]), why: `Overriding independence needs ${gaps.join(" and ")}, which your qualification does not include` };
      if (highConsequence(needs) && !(await holdsHardwareKey(db, user)))
        return { who: `${who(ACTION_ROLES["override-independence"])} with an attested hardware key`, why: "Overriding independence on this grade needs an attested hardware key, and your passkeys have none" };
      return null;
    }
    case "preparation": {
      // A changed preparation basis is recovered by returning the package for a controlled revision:
      // the viewer's return descriptor decides, with every floor it carries (qualification, hardware key).
      const ret = (await packageActions(db, cfg, user, run.package_id)).find((a: Json) => a.command === "return");
      return ret?.allowed ? null : { who: who(ACTION_ROLES.return), why: ret?.reason ?? "Returning the package for revision is not open to you" };
    }
    case "runtime-pin":
      return standing.get("runtime.pin")?.allowed ? null : { who: "an administrator", why: "Pinning a runtime version needs administrator authority" };
    case "lane":
      // No agent is ready at all: signing in to one is open to anyone at this machine.
      if (String(run.waiting_key ?? "").startsWith("no-agent:")) return null;
      return authorities.has("lane") ? null : { who: "someone with lane authority", why: "Changing which runtimes a data lane admits needs lane authority" };
    case "budget":
      return standing.get("budget.set")?.allowed ? null : { who: "someone with policy authority", why: "Raising or lifting a budget needs policy authority" };
    case "usage-limit":
      // A held check can wait a day, and getting another agent ready moves it: open to anyone at this machine (#400).
      if (run.role === "pre-check") return null;
      // Nobody resolves it: the card starts on its own when the agent's limit resets.
      return { who: "the agent's usage limit to reset", why: "It starts on its own then, with nothing for anyone to do" };
    case "service-outage":
      // Nobody resolves it: the card tries again on its own after a short wait.
      return { who: "the agent's service to recover", why: "It tries again on its own, with nothing for anyone to do" };
    case "sandbox":
      // A role's network needs live in its pack's tools file; changing a lane needs lane authority.
      return authorities.has("administrator") ? null : { who: "an administrator", why: "A role's network needs are set in its pack's tools file, which an administrator maintains" };
    default:
      return null;
  }
}

export async function inbox(db: Db, cfg: WorkConfig, user: string, since?: number) {
  const caller = await callerFor(db, user);
  const standing = new Map((await adminActions(db, caller)).map((a: Json) => [a.command, a]));
  const q = await currentQualification(db, caller.memberId);
  const authorities = new Set<string>(q && !q.revoked ? q.authorities : []);
  const mine: Json[] = [];
  const others: Json[] = [];
  for (const it of await office(db, caller.orgId)) {
    const pkg = await currentPackage(db, it.package_id);
    const body = pkg?.body;
    if (it.kind === "lost" || it.kind === "permission" || !pkg) {
      // Holds on runs. A lost run whose outcome is unknown can only be settled by someone who may
      // reconcile; anything else (requeue, stop, a waiting agent) is the owner's to settle.
      const lastRun = (await db.query<{ body: Json }>("select body from runs where package_id = $1 and package_revision = $2 order by created_at desc limit 1", [it.package_id, it.package_revision])).rows[0]?.body;
      const unknown = Boolean(lastRun?.outcome_unknown && !lastRun?.reconciliation);
      const risk = gateRisk(it.kind, body, unknown);
      const item = { ...it, risk, href: { to: "/packages/$id", id: it.package_id, hash: "runs" } };
      if (unknown) {
        // Reconciling is not held by SCRAM; it needs the qualification the package asks of reviewers.
        const gaps = await signingGaps(db, user, "reconcile", needsOf(body ?? {}));
        if (gaps.length === 0) mine.push(item);
        else others.push({ ...item, waiting_on: who(ACTION_ROLES.reconcile), reason: `Reconciling it needs ${gaps.join(" and ")}, which your qualification does not include` });
        continue;
      }
      // Requeueing (and a waiting agent's next run) is refused while SCRAM holds the work.
      const held = await scramHolding(db, await runSubject(db, { role: lastRun?.role ?? "author", package_id: it.package_id }));
      if (held) {
        if (standing.get("scram.restart")?.allowed) mine.push(item);
        else others.push({ ...item, waiting_on: "a restart after SCRAM", scram_id: held.id, reason: `SCRAM ${held.id} has stopped this work: ${held.reason}` });
        continue;
      }
      // A waiting agent goes to whoever may resolve what holds it.
      const resolver = it.kind === "permission" ? await holdResolver(db, cfg, user, lastRun, body, standing, authorities) : null;
      if (resolver === null) mine.push(item);
      else others.push({ ...item, waiting_on: resolver.who, reason: resolver.why });
      continue;
    }
    if (it.kind === "question") {
      // An agent's question is the owner's to answer, unless SCRAM holds the work.
      const item = { ...it, risk: gateRisk("question", body), href: { to: "/packages/$id", id: it.package_id, hash: "question" } };
      const held = await scramHolding(db, { kind: "package", id: pkg.id, ...(body.discipline ? { discipline: String(body.discipline) } : {}) });
      if (held) others.push({ ...item, waiting_on: "a restart after SCRAM", scram_id: held.id, reason: `SCRAM ${held.id} has stopped this work: ${held.reason}` });
      else mine.push(item);
      continue;
    }
    const risk = gateRisk(it.kind, body);
    const s = await subjectOf(db, pkg);
    // A prepared draft whose requirements are ready but unconfirmed asks for the confirmation first.
    if (it.kind === "release" && s.preparation?.blockers.some((x: Json) => x.code === "requirements-unconfirmed")) {
      const pending = await pendingConfirmation(db, pkg.id);
      if (pending) {
        const gaps = await signingGaps(db, user, "confirm", needsOf(body));
        // Confirming Safety or Material work needs the attested hardware key, as the server enforces.
        const keyless = gaps.length === 0 && highConsequence(needsOf(body)) && !(await holdsHardwareKey(db, user));
        const item = { ...it, kind: "confirm", detail: "The requirements are ready to confirm with a passkey; release waits on it.", risk: { rank: risk.rank, label: risk.label },
          binds: `Signing confirms the requirements of revision ${pkg.revision} of ${pkg.id} (sha256:${pending.requirements_digest.value.slice(0, 12)}).`,
          subject_digest: pending.requirements_digest, href: { to: "/packages/$id", id: pkg.id, hash: "preparation" } };
        if (gaps.length === 0 && !keyless) mine.push({ ...item, decisions: ["confirm"] });
        else if (keyless) others.push({ ...item, decisions: [], waiting_on: who(ACTION_ROLES.confirm), reason: "Confirming Safety or Material work needs an attested hardware key, and none of your passkeys is one" });
        else others.push({ ...item, decisions: [], waiting_on: who(ACTION_ROLES.confirm), reason: `Confirming needs ${gaps.join(" and ")}, which your qualification does not include` });
        continue;
      }
    }
    const wanted = DECISIONS[it.kind] ?? [];
    const actions = (await packageActions(db, cfg, user, it.package_id)).filter((a: Json) => wanted.includes(a.command));
    const allowed = actions.filter((a: Json) => a.allowed).map((a: Json) => a.command);
    const instructionFiles = it.kind === "accept" && s.author?.status === "succeeded" ? await instructionFilesOf(db, s.author.id) : [];
    const binds = bindingSentence(it.kind, { ...body, id: pkg.id }, pkg.revision, s.outputs.length, s.verification, s.digest,
      { preparation: Boolean(s.preparation), criterionResults: Boolean(s.criterionResults), instructionFiles });
    const base = { ...it, risk, binds, subject_digest: { algorithm: "sha256", value: s.digest }, href: { to: "/packages/$id", id: it.package_id, hash: "decide" } };
    // A failed or stopped run (or a dispute with no verification yet) can also be settled by requeueing
    // it, which any member may do, except while SCRAM holds the work.
    const held = await scramHolding(db, { kind: "package", id: pkg.id, ...(body.discipline ? { discipline: String(body.discipline) } : {}) });
    const requeueable = ENDED.has(it.kind) && !s.verification && !held;
    if (allowed.length > 0 || requeueable) {
      mine.push({ ...base, decisions: allowed });
    } else if (held && (ENDED.has(it.kind) || refusedForScram(actions))) {
      others.push({ ...base, decisions: [], waiting_on: "a restart after SCRAM", scram_id: held.id, reason: `SCRAM ${held.id} has stopped this work: ${held.reason}` });
    } else {
      const refused = actions.find((a: Json) => !a.allowed);
      const roles = [...new Set(actions.flatMap((a: Json) => a.authority ?? []))] as string[];
      // A SCRAM refusal names its SCRAM; the item carries it, so a view that must not show its reason knows.
      const scramId = refused?.reason_code === "scram-stopped" ? (/^SCRAM (\S+) /.exec(String(refused.reason ?? ""))?.[1] ?? "unrecorded") : undefined;
      others.push({ ...base, decisions: [], waiting_on: scramId ? "a restart after SCRAM" : who(roles),
        ...(scramId ? { scram_id: scramId } : {}), ...(refused?.reason ? { reason: refused.reason } : {}) });
    }
  }
  // Held intake runs belong to captures, not packages, so the office does not list them.
  const intake = await db.query<{ id: string; package_id: string; body: Json; text: string | null }>(
    `select r.id, r.package_id, r.body, c.body->>'text' as text from runs r
       join captures c on c.id = r.package_id
       join object_owners o on o.object_kind = 'capture' and o.object_id = c.id and o.org_id = $1
       join object_owners ro on ro.object_kind = 'run' and ro.object_id = r.id and ro.org_id = $1
      where r.role = 'intake' and r.status = 'queued' and r.body ? 'waiting_reason' order by r.created_at`, [caller.orgId]);
  for (const r of intake.rows) {
    const first = (r.text ?? "").split("\n")[0]!.trim();
    const item = {
      kind: "permission", capture_id: r.package_id, title: `Intake: ${first.length > 80 ? `${first.slice(0, 79)}…` : first || r.package_id}`,
      detail: String(r.body.waiting_reason), since: String(r.body.queued_at ?? new Date().toISOString()), risk: gateRisk("permission", undefined),
      ...scramOfHold(r.body),
      ...budgetOfHold(r.body),
      href: r.body.waiting_cause === "runtime-pin" ? { to: "/roster" } : { to: "/packages" },
    };
    const held = await scramHolding(db, { kind: "capture", id: r.package_id });
    if (held) {
      if (standing.get("scram.restart")?.allowed) mine.push(item);
      else others.push({ ...item, waiting_on: "a restart after SCRAM", scram_id: held.id, reason: `SCRAM ${held.id} has stopped this work: ${held.reason}` });
      continue;
    }
    const resolver = await holdResolver(db, cfg, user, r.body, {}, standing, authorities);
    if (resolver === null) mine.push(item);
    else others.push({ ...item, waiting_on: resolver.who, reason: resolver.why });
  }
  for (const a of await scramAttention(db, caller.orgId)) {
    // What stands between the SCRAM and a full restart, and which next step is this person's.
    const blockers = [
      a.stopping > 0 ? `${plural(a.stopping, "run")} still stopping` : "",
      a.unknown.length > 0 ? `${plural(a.unknown.length, "run")} in scope with an unknown outcome to reconcile` : "",
      a.unreviewed > 0 ? `${plural(a.unreviewed, "stopped run")} to review` : "",
    ].filter(Boolean);
    const mayReview = standing.get("scram.review")?.allowed === true;
    const mayRestart = standing.get("scram.restart")?.allowed === true;
    let mineToo = false;
    let waiting = "";
    let detail: string;
    let hash = "command-scram.restart";
    if (blockers.length > 0) {
      detail = `Before a restart: ${blockers.join("; ")}. Nothing in scope runs until then.`;
      if (a.unreviewed > 0) hash = "command-scram.review";
      // Theirs only if at least one outstanding step is: a review, or reconciling one of the runs
      // judged against that run's own package.
      let mayReconcile = false;
      for (const u of a.unknown) {
        const body = (await currentPackage(db, u.package_id))?.body;
        if ((await signingGaps(db, user, "reconcile", needsOf(body ?? {}))).length === 0) {
          mayReconcile = true;
          break;
        }
      }
      mineToo = (a.unreviewed > 0 && mayReview) || mayReconcile;
      if (!mineToo) waiting = a.unknown.length > 0 ? who(ACTION_ROLES.reconcile) : a.unreviewed > 0 ? "a member to review the stopped runs" : "the daemon to stop the runs";
    } else {
      detail = mayRestart
        ? "Nothing blocks a restart. You may restart it when it is safe."
        : "Nothing blocks a restart. An administrator restarts it.";
      mineToo = mayRestart;
      if (!mineToo) waiting = "an administrator";
    }
    const item = { kind: "scram", scram_id: a.scram.id, title: `SCRAM: ${a.scram.reason}`, detail, since: a.since, risk: gateRisk("scram", undefined), href: { to: "/policies", hash } };
    if (mineToo) mine.push(item);
    else others.push({ ...item, waiting_on: waiting });
  }
  const order = (x: Json, y: Json) => x.risk.rank - y.risk.rank || Date.parse(x.since) - Date.parse(y.since);
  mine.sort(order);
  others.sort(order);
  return { items: mine, waiting_on_others: others, digest: await digestSince(db, since, mine, [...mine, ...others].filter((x) => x.kind === "dispute").length, caller.orgId) };
}

const CHANGE_TYPES: Record<string, string> = {
  "package.drafted": "drafted",
  "package.edited": "edited",
  "package.revising": "sent back for revision",
  "package.output": "with new output",
  "package.pre-checked": "pre-checked",
  "package.scope-drift": "with files changed outside the fix scope",
  "preparation.edited": "with requirements edited",
};
/** Signed acts by people, in words: one, and many. */
const SIGNED_WORDS: Record<string, [string, string]> = {
  "preparation.confirmed": ["requirements confirmation", "requirements confirmations"],
  "run.reconciled": ["run reconciled", "runs reconciled"],
  "run.independence-override": ["independence override", "independence overrides"],
  "scram.pulled": ["SCRAM pulled", "SCRAMs pulled"],
  "quarantine-review.recorded": ["quarantine review", "quarantine reviews"],
  "scram-restart.recorded": ["SCRAM restart", "SCRAM restarts"],
  "person-verification.recorded": ["person verification", "person verifications"],
};
const ADMIN_WORDS: [string, string] = ["administrative act", "administrative acts"];
const DECISION_WORDS: Record<string, string> = {
  release: "released", accept: "accepted", "accept-with-findings": "accepted with findings", return: "returned", reject: "rejected",
};

/**
 * Six lines in words, never event codes (OV-09): changes, signatures, lateness, disputes, gate
 * criteria not yet met, and spend. Without a cursor (a first visit) it returns only the head, so
 * the client starts counting from now.
 */
/**
 * Spend since the cursor (plan task 5.2): agent run time measured for runs that settled since, and any
 * budget that crossed near or over its limit since. Tokens and money are left to the Usage page, where
 * what is not reported can say so.
 */
async function spendLine(db: Db, rows: { type: string; subject: string }[], orgId: string) {
  // Only the viewer's organization: its usage records, and crossings of its own budgets.
  const settled = rows.filter((r) => r.type === "usage-record.recorded").map((r) => r.subject);
  const minutes = settled.length
    ? (await db.query<{ n: number; m: string }>(
        "select count(*)::int as n, coalesce(sum((body->'wall_time'->>'value')::numeric), 0)::text as m from usage_records where id = any($1) and org_id = $2 and body->>'source' = 'measured'",
        [settled, orgId])).rows[0]!
    : { n: 0, m: "0" };
  const crossing = [...new Set(rows.filter((r) => r.type === "budget.crossed").map((r) => r.subject))];
  const crossed = new Set(crossing.length
    ? (await db.query<{ id: string }>("select id from budgets where id = any($1) and org_id = $2 order by id", [crossing, orgId])).rows.map((r) => r.id)
    : []);
  const runs = minutes.n === 0 ? "No run settled." : `${plural(minutes.n, "run")} settled, ${Number(minutes.m).toFixed(2)} minutes of agent run time.`;
  const budgets = crossed.size === 0 ? "" : ` ${plural(crossed.size, "budget")} reached near or over ${crossed.size === 1 ? "its" : "their"} limit: ${[...crossed].join(", ")}.`;
  return { topic: "spend", text: runs + budgets, count: minutes.n + crossed.size };
}

export async function digestSince(db: Db, since: number | undefined, mine: Json[], openDisputes: number, orgId: string) {
  const { head } = await eventPosition(db, orgId);
  if (since === undefined || !Number.isInteger(since) || since < 0 || since > head) return { head, lines: [] };
  // Bounded by the head this answer reports, so marking seen never skips or double counts an event.
  const rows = await eventsForDigest(db, orgId, since, head);

  const changed = new Map<string, Set<string>>();
  // Counted by kind; decisions carry their verb, other acts a noun with its plural.
  const signed: Record<string, number> = {};
  const nouns = new Map<string, [string, string]>();
  let breaker = 0;
  for (const r of rows) {
    const what = CHANGE_TYPES[r.type];
    if (what) {
      if (!changed.has(what)) changed.set(what, new Set());
      changed.get(what)!.add(r.subject);
    }
    if (r.type.startsWith("decision.")) {
      const k = DECISION_WORDS[r.type.slice("decision.".length)] ?? "other decisions";
      signed[k] = (signed[k] ?? 0) + 1;
    } else if (SIGNED_WORDS[r.type] && r.actor === "human") {
      const words = SIGNED_WORDS[r.type]!;
      nouns.set(words[1], words);
      signed[words[1]] = (signed[words[1]] ?? 0) + 1;
    } else if (r.type === "admin.command" && r.signature === "direct" && !r.subject.startsWith("scram.")) {
      // Signed administration (qualifications, passkeys, policy, pins); SCRAM steps are counted above.
      nouns.set(ADMIN_WORDS[1], ADMIN_WORDS);
      signed[ADMIN_WORDS[1]] = (signed[ADMIN_WORDS[1]] ?? 0) + 1;
    }
    if (r.type === "run.breaker") breaker++;
  }
  const packages = new Set([...changed.values()].flatMap((s) => [...s]));
  const changes = packages.size === 0
    ? "No package changed."
    : `${plural(packages.size, "package")} changed: ${[...changed.entries()].map(([w, s]) => `${s.size} ${w}`).join(", ")}.`;
  const signatures = Object.keys(signed).length === 0
    ? "Nothing was signed."
    : `${plural(Object.values(signed).reduce((a, b) => a + b, 0), "signature")}: ${Object.entries(signed).map(([k, n]) => `${n} ${nouns.has(k) ? nouns.get(k)![n === 1 ? 0 : 1] : k}`).join(", ")}.`;
  const late = mine.filter((m) => Date.now() - Date.parse(m.since) > LATE_AFTER_MS).length;
  const lateness = late === 0 ? "Nothing has waited on you more than a day." : `${plural(late, "item")} ${late === 1 ? "has" : "have"} waited on you more than a day.`;
  // Every open dispute, whoever must settle it: "none open" is only said when there are none.
  const disputes = openDisputes;
  const disputeLine = disputes === 0 && breaker === 0
    ? "No checks that disagreed are open."
    : `${plural(disputes, "check that disagreed", "checks that disagreed")} open${breaker > 0 ? `; the breaker stopped ${plural(breaker, "run")}` : ""}.`;
  const gates = await openCriteria(db, orgId);
  const gateLine = gates.criteria === 0
    ? "No gate criteria are open."
    : `${plural(gates.criteria, "gate criterion", "gate criteria")} not yet met across ${plural(gates.packages, "package")} in verification.`;
  return {
    head,
    lines: [
      { topic: "changes", text: changes, count: packages.size },
      { topic: "signatures", text: signatures, count: Object.values(signed).reduce((a, b) => a + b, 0) },
      { topic: "lateness", text: lateness, count: late },
      { topic: "disputes", text: disputeLine, count: disputes },
      { topic: "gates", text: gateLine, count: gates.criteria },
      await spendLine(db, rows, orgId),
    ],
  };
}

/**
 * Readiness as counts (OV-09), from the criteria each package in verification must meet: a
 * criterion is open until an admitted result passes it, and for a package without per criterion
 * results, until its pre-check passes. Absence of a result is never counted as met.
 */
async function openCriteria(db: Db, orgId: string): Promise<{ criteria: number; packages: number }> {
  const pk = await db.query<PackageRow>(
    `select * from (
       select distinct on (p.id) p.* from packages p
         join object_owners o on o.object_kind = 'package' and o.object_id = p.id and o.org_id = $1
         order by p.id, p.revision desc
       ) latest where latest.status = 'in-verification'`, [orgId]);
  let criteria = 0;
  let packages = 0;
  for (const pkg of pk.rows) {
    const s = await subjectOf(db, pkg);
    let open: number;
    if (s.preparation) {
      const inventory: Json[] = s.preparation.snapshot?.criteria ?? [];
      const passed = new Set(((s.criterionResults?.evidence_valid ? s.criterionResults.body?.results : undefined) ?? [])
        .filter((r: Json) => r.outcome === "pass").map((r: Json) => r.criterion_id));
      open = inventory.filter((c) => !passed.has(c.id)).length;
    } else {
      open = s.verification?.outcome === "pass" ? 0 : (pkg.body.acceptance_criteria?.length ?? 0);
    }
    if (open > 0) {
      criteria += open;
      packages++;
    }
  }
  return { criteria, packages };
}
