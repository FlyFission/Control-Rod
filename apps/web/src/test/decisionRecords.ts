import type { AttentionItem, CrEvent, PackageView, WorkPackage } from "../api/types.js";
import { pkg, view } from "./fixtures.js";

/** Made-up records for the decision log: one card for each way a decision can turn out. */

const HUMAN = { kind: "human", id: "ben" };
const CONTROL_PLANE = { kind: "system", id: "control-plane" };
export const POLICY = { kind: "system", id: "policy:SP-0004" };
export const AGENT = { kind: "agent", id: "site-author" };
export const digest = (c: string) => c.repeat(64);

export function event(seq: number, type: string, subject: string, actor: { kind: string; id: string }, data: Record<string, unknown> = {}, at?: string): CrEvent {
  const when = at ?? new Date(Date.UTC(2026, 11, 1, 8) + seq * 3_600_000).toISOString();
  return { seq, type, subject, actor, data, at: when, prev_hash: digest("0"), hash: digest("1") } as unknown as CrEvent;
}

export const PUMP_QUESTION = {
  revision: 1,
  round: 1,
  run: "R-31",
  question: "Should the scope cover the pump's foundation, or only the pump and its piping?",
  options: [
    { label: "Pump and piping only", consequence: "The foundation stays with the civil package, and this scope is ready sooner." },
    { label: "Include the foundation", consequence: "One contractor owns the whole job. The civil lead has to review it too." },
  ],
  recommended: 0,
  reason: "The civil package already lists this foundation.",
};
const FORMAT_QUESTION = {
  revision: 0,
  round: 1,
  run: "R-12",
  question: "Which layout should the valve list use?",
  options: [{ label: "The site template", consequence: "It matches the lists already issued." }, { label: "The vendor's layout", consequence: "Someone has to map the columns by hand." }],
  recommended: 0,
  reason: "The other lists on this project use the site template.",
};
const TRAY_QUESTION = {
  revision: 0,
  round: 1,
  run: "R-8",
  question: "Two routes fit. Which one should the plan show?",
  options: [{ label: "North wall", consequence: "Shorter, but it shares a wall with the steam line." }, { label: "Under the floor", consequence: "Longer, and clear of the steam line." }],
  recommended: 0,
  reason: "It is the shorter route.",
};

/** Oldest first. Sequence numbers start at 1 and run unbroken, as the chain's do. */
export const CHAIN: CrEvent[] = [
  event(1, "project.signing-policy-set", "plant-a", { kind: "human", id: "MEM-1" }, { policy: "SP-0003", version: 3, preset: "strict", steps: { release: "click", accept: "passkey" } }),
  // WP-0102: released and accepted by a person, over the agent's advice on the route; a stored file changed later.
  event(2, "decision.release", "WP-0102", HUMAN, { revision: 0, decision: "DEC-0001", subject_digest: digest("a"), status: "released" }),
  event(3, "package.question", "WP-0102", AGENT, TRAY_QUESTION),
  event(4, "package.answer", "WP-0102", HUMAN, { revision: 0, round: 1, run: "R-8", choice: 1, text: "Keep it away from the steam line." }),
  event(5, "package.output", "WP-0102", CONTROL_PLANE, { revision: 0, round: 1, status: "in-verification" }),
  event(6, "package.pre-checked", "WP-0102", CONTROL_PLANE, { revision: 0, round: 1, outcome: "pass", findings: 0 }),
  event(7, "decision.accept", "WP-0102", HUMAN, { revision: 0, decision: "DEC-0002", subject_digest: digest("b"), status: "accepted" }),
  // WP-0103: the signing policy took both steps, and answered the agent's question.
  event(8, "project.signing-policy-set", "plant-a", { kind: "human", id: "MEM-1" }, { policy: "SP-0004", version: 4, preset: "balanced", steps: { release: "auto", accept: "auto" } }),
  event(9, "decision.release", "WP-0103", POLICY, { revision: 0, decision: "DEC-0003", subject_digest: digest("c"), status: "released", signing_policy: "SP-0004", policy_version: 4 }),
  event(10, "package.question", "WP-0103", AGENT, FORMAT_QUESTION),
  event(11, "package.answer", "WP-0103", CONTROL_PLANE, { revision: 0, round: 1, run: "R-12", choice: 0, by_policy: { rule: "question-timeout", waited_seconds: 600, timeout_seconds: 600, policy: "SP-0004" } }),
  event(12, "package.output", "WP-0103", CONTROL_PLANE, { revision: 0, round: 1, status: "in-verification" }),
  event(13, "package.pre-checked", "WP-0103", CONTROL_PLANE, { revision: 0, round: 1, outcome: "pass", findings: 0 }),
  event(14, "decision.accept", "WP-0103", POLICY, { revision: 0, decision: "DEC-0004", subject_digest: digest("d"), status: "accepted", signing_policy: "SP-0004", policy_version: 4 }),
  // WP-0101: released, checked, sent back, and now on version 2 with a question open.
  event(15, "decision.release", "WP-0101", HUMAN, { revision: 0, decision: "DEC-0005", subject_digest: digest("e"), status: "released", signing_policy: "SP-0004", policy_version: 4 }),
  event(16, "package.output", "WP-0101", CONTROL_PLANE, { revision: 0, round: 1, status: "in-verification" }),
  event(17, "package.pre-checked", "WP-0101", CONTROL_PLANE, { revision: 0, round: 1, outcome: "fail", findings: 2 }),
  event(18, "decision.return", "WP-0101", HUMAN, { revision: 0, decision: "DEC-0006", subject_digest: digest("f"), status: "draft" }),
  event(19, "decision.release", "WP-0101", HUMAN, { revision: 1, decision: "DEC-0007", subject_digest: digest("2"), status: "released" }),
  event(20, "output.mismatch", "WP-0102", CONTROL_PLANE, { revision: 0, run: "R-8", name: "tray-plan.pdf", recorded: digest("3"), actual: digest("4") }),
  // WP-0104: waits for a person because the policy would not accept it.
  event(21, "decision.release", "WP-0104", POLICY, { revision: 0, decision: "DEC-0008", subject_digest: digest("5"), status: "released", signing_policy: "SP-0004", policy_version: 4 }),
  event(22, "package.output", "WP-0104", CONTROL_PLANE, { revision: 0, round: 1, status: "in-verification" }),
  event(23, "package.pre-checked", "WP-0104", CONTROL_PLANE, { revision: 0, round: 1, outcome: "pass", findings: 1 }),
  event(24, "decision.auto-skipped", "WP-0104", POLICY, { kind: "accept", revision: 0, policy: "SP-0004", reason: "findings", detail: "The check passed with a finding, so a person decides." }),
  event(25, "package.question", "WP-0101", AGENT, PUMP_QUESTION),
];

export const CARDS: WorkPackage[] = [
  pkg({ id: "WP-0101", revision: 1, title: "Cooling water pump replacement scope", status: "in-work" }),
  pkg({ id: "WP-0102", revision: 0, title: "Cable tray routing, Area 2", status: "accepted" }),
  pkg({ id: "WP-0103", revision: 0, title: "Valve list, first issue", status: "accepted" }),
  pkg({ id: "WP-0104", revision: 0, title: "Outage work list, week 1", status: "in-verification" }),
];

const { run, ...asked } = PUMP_QUESTION;
export const QUESTION_ITEM = {
  kind: "question",
  package_id: "WP-0101",
  package_revision: 1,
  title: "Cooling water pump replacement scope",
  detail: "The agent asks before it goes on.",
  since: CHAIN[24]!.at,
  risk: { rank: 3, label: "question" },
  question: { package_id: "WP-0101", run_id: run, asked_at: CHAIN[24]!.at, ...asked },
  href: { to: "/packages/$id", id: "WP-0101" },
} as AttentionItem;
export const ACCEPT_ITEM = {
  kind: "accept",
  package_id: "WP-0104",
  package_revision: 0,
  title: "Outage work list, week 1",
  detail: "The check passed with one finding.",
  since: CHAIN[22]!.at,
  risk: { rank: 5, label: "decision" },
  binds: "Signing binds version 1 of WP-0104.",
  decisions: ["accept", "accept-with-findings", "return", "reject"],
  href: { to: "/packages/$id", id: "WP-0104" },
} as AttentionItem;

export const INBOX = { items: [ACCEPT_ITEM, QUESTION_ITEM], waiting_on_others: [] as AttentionItem[] };

const REASONS: Record<string, { reason: string; signature: string }> = {
  "DEC-0002": { reason: "The route clears the steam line and the plan matches the walkdown.", signature: "made-up-signature" },
  "DEC-0006": { reason: "The hold points have no owner. Name one for each.", signature: "" },
};

/** The card view, with the decisions the chain records for it. */
export function cardView(id: string): PackageView {
  const decisions = CHAIN.filter((e) => e.subject === id && /^decision\.(release|accept|return)$/.test(e.type)).map((e) => {
    const d = e.data as unknown as { decision: string; revision: number; signing_policy?: string; policy_version?: number };
    const kept = REASONS[d.decision];
    return {
      id: d.decision,
      package_id: id,
      package_revision: d.revision,
      reason: kept?.reason ?? "",
      assertion: { signature: kept?.signature ?? "" },
      ...(d.signing_policy ? { signing_policy: { id: d.signing_policy, version: d.policy_version } } : {}),
    };
  });
  return view({ decisions: decisions as unknown as PackageView["decisions"] }, CARDS.find((c) => c.id === id)!);
}
