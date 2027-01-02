import { describe, expect, it } from "vitest";
import { pkg } from "../../test/fixtures.js";
import { ACCEPT_ITEM, AGENT, CARDS, CHAIN, event, INBOX, POLICY, PUMP_QUESTION, QUESTION_ITEM } from "../../test/decisionRecords.js";
import { decisionLog, type LogInput, searchLog } from "./model.js";

const ME = { kind: "human", id: "ben" };
const waiting = { mine: INBOX.items, others: INBOX.waiting_on_others };
const read = (over: Partial<LogInput> = {}) => decisionLog({ events: CHAIN, complete: true, waiting, packages: CARDS, ...over });
const at = (log: ReturnType<typeof read>, seq: number) => log.past.find((e) => e.seqs.includes(seq))!;

describe("the decision log", () => {
  it("is empty for an empty record", () => {
    expect(read({ events: [], waiting: { mine: [], others: [] }, packages: [] })).toEqual({ open: [], past: [] });
  });

  it("puts what waits first, with the question's options, and never lists it as decided", () => {
    const log = read();
    expect(log.open.map((e) => e.headline)).toEqual(["Accept this work?", PUMP_QUESTION.question]);
    const q = log.open[1]!;
    expect(q.options).toEqual([
      { ...PUMP_QUESTION.options[0], recommended: true, chosen: false },
      { ...PUMP_QUESTION.options[1], recommended: false, chosen: false },
    ]);
    expect(q.who).toBeUndefined();
    expect(q.chose).toBeUndefined();
    expect(at(log, 25)).toBeUndefined();
  });

  it("keeps the reason and the decision owner once when the Inbox repeats the check", () => {
    for (const detail of [ACCEPT_ITEM.detail, "Pre-check passed. Review and accept."]) {
      const log = read({ waiting: { mine: [{ ...ACCEPT_ITEM, detail }], others: [] } });
      expect(log.open[0]!.why).toEqual(["The check passed with a finding, so a person decides."]);
    }
  });

  it("keeps distinct check details and the reason another reviewer must decide", () => {
    const item = { ...ACCEPT_ITEM, detail: "The check passed with two findings.", waiting_on: "a reviewer", reason: "You wrote it." };
    const entry = read({ waiting: { mine: [], others: [item] } }).open[0]!;
    expect(entry.waitingOn).toBe("a reviewer");
    expect(entry.why).toEqual([item.detail, item.reason, "The check passed with a finding, so a person decides."]);
  });

  it("keeps an unrelated policy reason and falls back to the Inbox without a matching record", () => {
    const skip = event(1, "decision.auto-skipped", ACCEPT_ITEM.package_id!, POLICY, { kind: "accept", revision: 0, detail: "The policy changed." });
    expect(read({ events: [skip] }).open[0]!.why).toEqual([ACCEPT_ITEM.detail, "Control Rod left this to a person: The policy changed."]);
    expect(read({ events: [] }).open[0]!.why).toEqual([ACCEPT_ITEM.detail]);
  });

  it("distinguishes a person mentioned in a reason from the person making the decision", () => {
    const release = event(2, "decision.release", "WP-0104", ME, { revision: 0, decision: "DEC-1" });
    const reason = (detail: string) => {
      const skip = event(1, "decision.auto-skipped", release.subject, POLICY, { kind: "release", revision: 0, detail });
      return at(read({ events: [skip, release] }), 2).why;
    };
    const busy = "An administrative change was in progress; the card waits for a person.";
    expect(reason(busy)).toEqual([busy]);
    expect(reason("A person edited the draft.")).toEqual(["Control Rod left this to a person: A person edited the draft."]);
  });

  it("lists past decisions newest first, whatever order the events arrive in, once each", () => {
    const log = read({ events: [...CHAIN, ...CHAIN].reverse() });
    expect(log.past.map((e) => e.seqs.at(-1))).toEqual([21, 19, 18, 15, 14, 11, 9, 8, 7, 4, 2, 1]);
  });

  it("joins a question to its answer and keeps the recommendation the person did not take", () => {
    const e = at(read(), 4);
    expect(e).toMatchObject({ kind: "question", state: "decided", chose: "Under the floor", wrote: "Keep it away from the steam line.", who: { hand: "person", id: "ben" }, seqs: [3, 4], runId: "R-8" });
    expect(e.options!.map((o) => [o.recommended, o.chosen])).toEqual([[true, false], [false, true]]);
  });
});

describe("whose hand it was", () => {
  it("shows a policy answer and policy decisions as the policy's, and says no person chose", () => {
    const log = read();
    for (const seq of [9, 11, 14]) expect(at(log, seq).who!.hand).toBe("policy");
    expect(at(log, 11).why.join(" ")).toContain("Nobody answered for 10 minutes");
    expect(at(log, 11).why.join(" ")).toContain("No person chose it.");
    expect(at(log, 14).why.join(" ")).toContain("No person pressed or signed it.");
  });
  it("keeps a policy answer the policy's even if the entry names a person", () => {
    const events = [event(1, "package.question", "WP-1", AGENT, PUMP_QUESTION), event(2, "package.answer", "WP-1", ME, { run: "R-31", choice: 0, by_policy: { rule: "question-timeout" } })];
    expect(read({ events }).past[0]!.who!.hand).toBe("policy");
  });
  it("keeps a person's press the person's when a policy only said how to sign", () => {
    expect(at(read(), 15)).toMatchObject({ who: { hand: "person", id: "ben" }, underPolicyVersion: 4 });
  });
  it("never shows an agent as a person, in an answer or at a gate", () => {
    const events = [
      event(1, "package.question", "WP-1", AGENT, PUMP_QUESTION),
      event(2, "package.answer", "WP-1", AGENT, { run: "R-31", choice: 0 }),
      event(3, "decision.accept", "WP-1", AGENT, { revision: 1, decision: "DEC-1" }),
      event(4, "run.independence-override", "R-31", AGENT, { package: "WP-1", revision: 1, reason: "x" }),
    ];
    const { past } = read({ events });
    expect(past.map((e) => e.who!.hand)).toEqual(["agent", "agent"]);
    expect(searchLog(past, "", "person")).toEqual([]);
  });
  it("does not credit a policy when a system entry names none", () => {
    const [e] = read({ events: [event(1, "decision.release", "WP-1", { kind: "system", id: "control-plane" }, { revision: 0 })] }).past;
    expect(e!.who!.hand).toBe("system");
    expect(e!.missing).toContain("The entry names no policy that let Control Rod do this.");
  });
});

describe("decisions set aside later", () => {
  it("keeps both and points each at the other", () => {
    const log = read();
    const [released, back] = [at(log, 15), at(log, 18)];
    expect(released.setAsideBy).toMatchObject({ key: back.key, headline: "Sent back version 1" });
    expect(back.setsAside.map((r) => r.key)).toEqual([released.key]);
    expect(released.headline).toBe("Released version 1");
  });
  it("leaves the next version's decisions alone", () => {
    expect(at(read(), 19).setAsideBy).toBeUndefined();
  });
  it("replaces a standing setting with the next one for the same project only", () => {
    const log = read();
    expect(at(log, 1).setAsideBy!.key).toBe(at(log, 8).key);
    const other = read({ events: [event(1, "project.autonomy-set", "a", ME, { from: 0, to: 1 }), event(2, "project.autonomy-set", "b", ME, { from: 0, to: 2 })] });
    expect(other.past.every((e) => !e.setAsideBy)).toBe(true);
  });
  it("does not claim that sending work back took an answer back", () => {
    const events = [event(1, "package.question", "WP-1", AGENT, PUMP_QUESTION), event(2, "package.answer", "WP-1", ME, { run: "R-31", revision: 1, choice: 0 }), event(3, "decision.return", "WP-1", ME, { revision: 1 })];
    expect(at(read({ events }), 2).setAsideBy).toBeUndefined();
  });
  it("shows a question nobody answered as lapsed, replaced by the next one on the card", () => {
    const events = [event(1, "package.question", "WP-0101", AGENT, { ...PUMP_QUESTION, run: "R-30", question: "First?" }), event(2, "package.question", "WP-0101", AGENT, PUMP_QUESTION), event(3, "package.answer", "WP-0101", ME, { run: "R-31", choice: 0 })];
    const first = at(read({ events, waiting: { mine: [], others: [] } }), 1);
    expect(first).toMatchObject({ state: "lapsed", setAsideBy: { headline: PUMP_QUESTION.question } });
    expect(first.who).toBeUndefined();
    expect(first.missing).toContain("No answer was recorded, and it is no longer waiting for one.");
  });
});

describe("work that changed since", () => {
  it("flags a stored file that stopped matching", () => {
    expect(at(read(), 7).since).toEqual({ state: "changed", text: "A stored file stopped matching its recorded digest afterwards (entry 20)." });
  });
  it("flags a decision on an earlier version, but not a return for opening the next one", () => {
    const log = read();
    expect(at(log, 15).since).toMatchObject({ state: "changed", text: "The card is now version 2. This was about version 1." });
    expect(at(log, 18).since!.state).toBe("same");
  });
  it("flags new output after an override", () => {
    const events = [event(1, "package.recheck-override", "WP-0102", ME, { revision: 0, reason: "One more." }), event(2, "package.output", "WP-0102", AGENT, { revision: 0, round: 2 })];
    expect(at(read({ events }), 1).since!.state).toBe("changed");
  });
  it("does not call its own aftermath a change", () => {
    expect(at(read(), 14).since!.state).toBe("same");
  });
  it("keeps proved changes when cards or later entries are unavailable", () => {
    expect(at(read({ packages: undefined, eventsCurrent: false }), 7).since?.state).toBe("changed");
    expect(at(read({ packagesCurrent: false }), 15).since?.text).toContain("had reached");
    expect(at(read({ inboxCurrent: false }), 14).since?.state).toBe("same");
  });
  it("says it cannot tell when the cards are missing or the card is not listed", () => {
    expect(at(read({ packages: undefined }), 14).since!.state).toBe("unknown");
    expect(at(read({ packages: [] }), 14).since!.state).toBe("unknown");
  });
});

describe("what it rested on, and what is missing", () => {
  it("names the check before the decision, on the same version", () => {
    const log = read();
    expect(at(log, 7).check).toEqual({ state: "found", seq: 6, outcome: "pass", round: 1, findings: 0, newerWork: false });
    expect(at(log, 18).check).toMatchObject({ outcome: "fail", findings: 2 });
    expect(at(log, 2).check).toBeUndefined();
  });
  it("says when output came after the check", () => {
    const events = [event(1, "package.pre-checked", "WP-1", AGENT, { revision: 0, outcome: "pass" }), event(2, "package.output", "WP-1", AGENT, { revision: 0 }), event(3, "decision.accept", "WP-1", ME, { revision: 0 })];
    expect(at(read({ events }), 3).check).toMatchObject({ newerWork: true });
  });
  it("tells no check apart from a check it has not read", () => {
    const events = [event(9, "decision.accept", "WP-1", ME, { revision: 0 })];
    expect(read({ events }).past[0]!.check).toEqual({ state: "none" });
    expect(read({ events, complete: false }).past[0]!.check).toEqual({ state: "not-read" });
  });
  it("says so when only the answer has been read", () => {
    const [e] = read({ events: [event(9, "package.answer", "WP-1", ME, { run: "R-1", choice: 1 })], complete: false }).past;
    expect(e).toMatchObject({ chose: "Option 2", missing: ["The question is not in the history read so far, only its answer."] });
  });
  it("trusts an answer on the chain over an older Inbox read", () => {
    const log = read({ events: [...CHAIN, event(26, "package.answer", "WP-0101", ME, { run: "R-31", choice: 0 })] });
    expect(log.open.map((e) => e.kind)).toEqual(["waiting"]);
    expect(at(log, 26).state).toBe("decided");
  });
  it("shows a waiting question whose entry has not been read yet", () => {
    const log = read({ events: [], complete: false });
    expect(log.open[1]).toMatchObject({ headline: PUMP_QUESTION.question, at: QUESTION_ITEM.since, seqs: [] });
  });
  it("does not call a question closed when the Inbox could not be read", () => {
    expect(at(read({ waiting: undefined }), 25).missing.at(-1)).toContain("it may still be open");
  });
  it("names who an item waits on when it is not the viewer", () => {
    const log = read({ waiting: { mine: [], others: [{ ...ACCEPT_ITEM, waiting_on: "a mechanical reviewer", reason: "You wrote it." }, QUESTION_ITEM] } });
    expect(log.open.map((e) => e.waitingOn)).toEqual(["a mechanical reviewer", "someone else"]);
    expect(log.open[0]!.why).toContain("You wrote it.");
  });
  it("survives malformed data", () => {
    const events = [event(1, "package.question", "WP-1", AGENT, { run: 4, options: [null, 7], recommended: "x" }), event(2, "decision.accept", "WP-1", ME, { revision: "one" }), { ...event(3, "decision.reject", "WP-1", ME), data: undefined } as never];
    expect(read({ events }).past).toHaveLength(3);
  });
  it("ignores events that are not decisions", () => {
    expect(read({ events: [event(1, "run.reconciled", "R-1", { kind: "daemon", id: "d" }, { package: "WP-1" }), event(2, "package.created", "WP-1", ME)] }).past).toEqual([]);
  });
});

describe("search", () => {
  const { past } = read();
  it("finds every word, in any order, across question, options, card and person", () => {
    expect(searchLog(past, "steam NORTH", "all").map((e) => e.seqs.at(-1))).toEqual([4]);
    expect(searchLog(past, "valve list", "all").map((e) => e.seqs.at(-1))).toEqual([14, 11, 9]);
    expect(searchLog(past, "no such words", "all")).toEqual([]);
  });
  it("narrows by whose hand, by later change and by set aside", () => {
    expect(searchLog(past, "", "policy").map((e) => e.seqs.at(-1))).toEqual([21, 14, 11, 9]);
    expect(searchLog(past, "", "changed").map((e) => e.seqs.at(-1))).toEqual([15, 7]);
    expect(searchLog(past, "", "set-aside").map((e) => e.seqs.at(-1))).toEqual([15, 1]);
  });
  it("reads a long record quickly", () => {
    const events = Array.from({ length: 6000 }, (_, i) => event(i + 1, "decision.release", `WP-${i % 1500}`, i % 2 ? ME : POLICY, { revision: Math.floor(i / 1500), signing_policy: i % 2 ? undefined : "SP-1" }));
    const start = performance.now();
    const log = read({ events, packages: Array.from({ length: 1500 }, (_, i) => pkg({ id: `WP-${i}` })) });
    expect(log.past).toHaveLength(6000);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("the evidence for a skipped automatic decision", () => {
  const card = "WP-0104";
  const skip = (over: Record<string, unknown> = {}) =>
    event(10, "decision.auto-skipped", card, POLICY, { kind: "accept", revision: 0, policy: "SP-4", detail: "Manual review required.", ...over });
  const act = (kind: string, over: Record<string, unknown> = {}) =>
    event(12, "decision." + kind, card, ME, { revision: 0, decision: "D-12", ...over });
  const why = (events: LogInput["events"]) => at(read({ events }), 12).why.join(" ");
  const reason = "Manual review required.";

  it.each(["default_rigor", "default_context_profile", "qa_overlays", "lanes"])(
    "expires a pending reason only across a relevant project update to %s", field => {
      const update = event(11, "project.updated", "general", ME, { fields: ["name", field] });
      const events = [skip(), update];
      expect(read({ events }).open[0]!.why.join(" ")).not.toContain(reason);
      expect(why([...events, act("accept")])).not.toContain(reason);
      expect(why([skip(), { ...update, subject: "other" }, act("accept")])).toContain(reason);
      expect(why([skip(), act("accept"), { ...update, seq: 13 }])).toContain(reason);
      expect(why([{ ...update, seq: 9 }, skip(), act("accept")])).toContain(reason);
    },
  );

  it("keeps a skip across a rename or repoint but treats unknown project scope conservatively", () => {
    const update = event(11, "project.updated", "general", ME, { fields: ["name", "workspace_root", "work_lanes", "default_workflow"] });
    expect(why([skip(), update, act("accept")])).toContain(reason);
    expect(why([skip(), { ...update, data: {} }, act("accept")])).not.toContain(reason);
    const events = [skip(), event(11, "project.updated", "other", ME, { fields: ["qa_overlays"] }), act("accept")];
    expect(at(read({ events, packages: undefined }), 12).why.join(" ")).not.toContain(reason);
  });

  it.each(["return", "reject", "accept-with-findings", "release"])("does not apply an accept skip to %s", (kind) => {
    expect(why([skip(), act(kind)])).not.toContain(reason);
  });
  it.each([
    ["package.output", card, { revision: 0, round: 2 }],
    ["package.pre-checked", card, { revision: 0, round: 1, outcome: "pass" }],
    ["package.revising", card, { revision: 0, round: 2 }],
    ["package.recheck-override", card, { revision: 0 }],
    ["package.edited", card, {}],
    ["run.queued", "R-2", { package: card, role: "pre-check", round: 2 }],
    ["run.started", "R-2", { package: card, role: "author", round: 2 }],
    ["project.signing-policy-set", "general", { policy: "SP-4", version: 2 }],
    ["project.signing-policy-set", "general", { policy: "SP-new" }],
    ["settings.default-signing-policy-set", "org", { policy: "SP-4" }],
    ["decision.return", card, { revision: 0 }],
    ["decision.auto-skipped", card, { kind: "accept" }],
  ] as const)("expires an open or historical reason after %s", (type, subject, data) => {
    const events = [skip(), event(11, type, subject, POLICY, data)];
    expect(read({ events }).open[0]!.why.join(" ")).not.toContain(reason);
    expect(why([...events, act("accept")])).not.toContain(reason);
  });
  it("keeps contemporaneous history across later changes and unrelated projects", () => {
    const events = [skip(), event(11, "project.signing-policy-set", "elsewhere", ME, { policy: "SP-other" }), act("accept"), event(13, "package.output", card, AGENT)];
    const log = read({ events, complete: false });
    expect(at(log, 12).why.join(" ")).toContain(reason);
    expect(log.open[0]!.why.join(" ")).not.toContain(reason);
    expect(why([act("accept")])).not.toContain(reason);
    expect(why([skip(), act("accept", { signing_policy: "SP-new" })])).not.toContain(reason);
  });
  it("preserves a release across its own first queued author run", () => {
    const queued = event(11, "run.queued", "R-1", POLICY, { package: card, role: "author", round: 1 });
    expect(why([skip({ kind: "release" }), queued, act("release")])).toContain(reason);
    expect(why([skip({ kind: "release" }), event(11, "package.edited", card, ME), act("release")])).not.toContain(reason);
  });
  it("never matches unknown or invalid revisions, or an empty card", () => {
    for (const revision of [undefined, -1, "0", 0.5]) expect(why([skip({ revision }), act("accept", { revision })])).not.toContain(reason);
    expect(why([skip(), act("accept")].map(e => ({ ...e, subject: "" })))).not.toContain(reason);
    expect(why([skip({ revision: 1 }), act("accept")])).not.toContain(reason);
    expect(why([skip({ detail: {} }), act("accept")])).not.toContain(reason);
    expect(why([skip(), act("accept")].map(e => e.seq === 10 ? { ...e, subject: "other" } : e))).not.toContain(reason);
  });
  it("does not reuse a skip for a stale Inbox revision or malformed actor", () => {
    const packages = [pkg({ id: card, revision: 1 })];
    expect(read({ events: [skip()], packages }).open[0]!.why.join(" ")).not.toContain(reason);
    expect(why([{ ...skip(), actor: null } as never, act("accept")])).not.toContain(reason);
    expect(why([skip(), act("accept", { decision: undefined })])).not.toContain(reason);
    expect(why([skip({ policy: {} }), act("accept")])).not.toContain(reason);
  });

  it("retains a known project policy when only the organization default changes", () => {
    const own = event(8, "project.signing-policy-set", "general", ME, { policy: "SP-4" });
    const change = event(11, "settings.default-signing-policy-set", "org", ME, { policy: "SP-other" });
    expect(why([own, skip(), change, act("accept")])).toContain(reason);
    expect(why([skip(), change, act("accept")])).not.toContain(reason);
  });

  it("uses only the newest eligible skip, even at a page boundary", () => {
    const latest = { ...skip({ detail: "New reason." }), seq: 11 };
    const log = read({ events: [skip(), latest], complete: false });
    expect(log.open[0]!.why.join(" ")).toContain("New reason.");
    expect(log.open[0]!.why.join(" ")).not.toContain(reason);
    expect(why([skip(), latest, act("accept")])).not.toContain(reason);
  });

  it("does not treat a malformed answer marker as a policy answer", () => {
    const answer = event(12, "package.answer", card, ME, { run: "R", text: "Okay", by_policy: null });
    expect(at(read({ events: [answer] }), 12).who?.hand).toBe("person");
  });

  it("does not invent a check basis or a dangling colon for an unversioned decision", () => {
    const log = read({ events: [event(1, "package.pre-checked", card, AGENT), act("accept-with-findings", { revision: undefined })] });
    expect(at(log, 12).headline).toBe("Accepted with findings");
    expect(at(log, 12).check?.state).not.toBe("found");
  });
});

describe("evidence boundaries", () => {
  const id = "WP-0103";
  const accept = event(5, "decision.accept", id, ME, { revision: 0 });
  const check = (seq: number, outcome: string, round = 1) => event(seq, "package.pre-checked", id, AGENT, { revision: 0, round, outcome });

  it.each(["pass", "fail"])("keeps a %s before an inconclusive retry in the same round", outcome => {
    const events = [check(1, outcome), check(2, "inconclusive"), check(3, "inconclusive"), accept];
    expect(at(read({ events }), 5).check).toMatchObject({ seq: 1, outcome, retrySeq: 3 });
  });

  it("stops at a new round, new output or a different deliverable", () => {
    const first = check(1, "pass");
    const last = check(3, "inconclusive");
    for (const events of [
      [first, check(3, "inconclusive", 2)],
      [first, event(2, "package.output", id, AGENT, { revision: 0 }), last],
      [first, check(2, "fail", 2), last],
      [first, event(3, last.type, id, AGENT, { revision: 0, outcome: "inconclusive" })],
    ]) expect(at(read({ events: [...events, accept] }), 5).check).toMatchObject({ seq: 3 });
  });

  it("does not attach an older file mismatch to a new acceptance", () => {
    const events = [event(1, "decision.accept", "WP-0101", ME, { revision: 1 }),
      event(2, "output.mismatch", "WP-0101", AGENT, { revision: 0 })];
    expect(at(read({ events }), 1).since?.state).toBe("same");
  });

  it("distinguishes preparation changes from the return itself", () => {
    const confirm = event(1, "preparation.confirmed", id, ME);
    const back = event(3, "decision.return", id, ME, { revision: 0 });
    const revised = event(2, "preparation.revised", id, ME, { preparation_revision: 2 });
    expect(at(read({ events: [confirm] }), 1).since?.state).toBe("unknown");
    const log = read({ events: [confirm, revised, back], packages: [{ id, title: id, revision: 1 }] });
    expect(at(log, 1).since).toMatchObject({ state: "changed", text: expect.stringMatching(/preparation/i) });
    expect(at(log, 3).since?.state).toBe("same");
    expect(at(read({ events: [confirm, back] }), 1).since?.text).toMatch(/sent back/i);
    expect(at(read({ events: [back, { ...revised, seq: 4 }] }), 3).since?.state).toBe("changed");
  });

  it("preserves an unfamiliar policy rule without inventing a timeout or a person", () => {
    const answer = event(1, "package.answer", id, ME, { run: "R", text: "Okay", by_policy: { rule: "future-rule", policy: { id: "SP-1" } } });
    const entry = at(read({ events: [answer] }), 1);
    expect(entry.who?.hand).toBe("policy");
    expect(entry.policyId).toBe("SP-1");
    expect(entry.why.join(" ")).toContain("future-rule");
    expect(entry.why.join(" ")).not.toMatch(/timeout|recommended|Nobody/);
  });

  it("avoids invalid versions and option numbers", () => {
    const answer = event(1, "package.answer", id, ME, { run: "R", revision: -1, choice: -1 });
    const entry = at(read({ events: [answer] }), 1);
    expect(entry.chose).toBeUndefined();
    expect(entry.card?.revision).toBeUndefined();
  });
});

it("does not infer a person or an automatic choice from malformed policy data", () => {
  for (const by_policy of [true, {}, { rule: 4 }, { rule: " " }]) {
    const answer = event(1, "package.answer", "WP-0103", ME, { run: "R", text: "Okay", by_policy });
    const entry = at(read({ events: [answer] }), 1);
    expect(entry.who?.hand).toBe("unknown");
    expect(entry.wrote).toBe("Okay");
    expect(entry.why).toEqual([]);
  }
});

it("does not clear a version when a mismatch lacks a revision", () => {
  const events = [event(1, "decision.accept", "WP-0103", ME, { revision: 0 }), event(2, "output.mismatch", "WP-0103", AGENT)];
  expect(at(read({ events }), 1).since?.state).toBe("unknown");
});

it("ignores invalid option indices even when an answer includes text", () => {
  const events = [event(1, "package.question", "WP-0103", AGENT, { ...PUMP_QUESTION, recommended: -1 }),
    event(2, "package.answer", "WP-0103", ME, { run: "R-31", choice: 9, text: "New route" })];
  const entry = at(read({ events }), 2);
  expect(entry.chose).toBeUndefined();
  expect(entry.wrote).toBe("New route");
  expect(entry.options?.some(o => o.chosen || o.recommended)).toBe(false);
});

describe("recorded policy and digest evidence", () => {
  const card = "WP-0103";
  it.each([0, -1, 1.5, 2147483648])("rejects invalid policy version %s across sources", version => {
    const ref = { id: "SP-1", version };
    const events = [
      event(1, "project.signing-policy-set", "general", ME, { policy: ref.id, version }),
      event(2, "package.answer", card, POLICY, { run: "R", text: "Yes", by_policy: { rule: "rule", policy: ref } }),
      event(3, "package.pre-checked", card, AGENT, { revision: 0, shared_runtime: true, shared_runtime_policy: ref }),
      event(4, "decision.accept", card, POLICY, { revision: 0, signing_policy: ref.id, policy_version: version }),
    ];
    const log = read({ events });
    expect(at(log, 1).chose).not.toContain("version");
    expect(at(log, 2).underPolicyVersion).toBeUndefined();
    const gate = at(log, 4);
    expect(gate.underPolicyVersion).toBeUndefined();
    expect(gate.invalidGateEvidence).toBe(true);
    expect(gate.check).toMatchObject({ runtime: "Shared runtime · policy SP-1." });
  });

  it.each(["invalid", "g".repeat(64), "a".repeat(96), " " + "a".repeat(64)])(
    "does not infer a digest algorithm from bare event text (%s)", subject_digest => {
      const gate = at(read({ events: [event(1, "decision.accept", card, ME, { revision: 0, subject_digest })] }), 1);
      expect(gate.subjectDigest).toBeUndefined();
      expect(gate.invalidGateEvidence).toBe(true);
    },
  );

  it.each([
    { algorithm: "sha256", value: "a".repeat(96) },
    { algorithm: "sha384", value: "a".repeat(64) },
    { algorithm: "unknown", value: "a".repeat(64) },
    { value: "a".repeat(64) },
  ])("does not relabel invalid requirements evidence %j", requirements_digest => {
    const events = [event(1, "preparation.confirmed", card, ME, { requirements_digest })];
    expect(at(read({ events }), 1).subjectDigest).toBeUndefined();
  });
});

describe("output evidence at a decision", () => {
  const id = "WP-0103";
  const output = event(1, "package.output", id, AGENT, { revision: 0, round: 1 });
  const check = (seq: number, outcome: string, round = 1) => event(seq, "package.pre-checked", id, AGENT, { revision: 0, round, outcome });
  const pass = check(2, "pass");
  const mismatch = event(3, "output.mismatch", id, POLICY, { revision: 0, run: "R-1", name: "plan" });
  const retry = check(4, "inconclusive");
  const accept = event(6, "decision.accept", id, ME, { revision: 0 });
  const basis = (events: LogInput["events"], complete = true) => at(read({ events: [...events, accept], complete }), 6).check;

  it.each(["pass", "fail"])("preserves the observation before a %s even in partial history", outcome => {
    const events = [output, { ...mismatch, seq: 2 }, check(3, outcome), { ...accept, seq: 4 }];
    for (const complete of [true, false]) {
      expect(at(read({ events, complete, eventsCurrent: complete }), 4).check).toMatchObject({
        seq: 3, outcome, mismatches: [{ seq: 2, uncertain: false }],
      });
    }
  });

  it("never revives a check across output or work even with a later mismatch", () => {
    for (const type of ["package.output", "package.edited", "preparation.revised"]) {
      const moved = event(3, type, id, AGENT, { revision: 0, round: 1 });
      for (const seq of [4, 5]) {
        const result = basis([pass, moved, { ...mismatch, seq }, check(seq === 4 ? 5 : 4, "inconclusive")]);
        expect(result).toMatchObject({ seq: seq === 4 ? 5 : 4, outcome: "inconclusive" });
        expect(result).not.toHaveProperty("prior");
        expect(result).not.toHaveProperty("retrySeq");
      }
    }
  });

  it("separates repeated observations by check, retry, latest output and version certainty", () => {
    const notice = (seq: number) => ({ ...mismatch, seq });
    const events = [
      output, notice(2), notice(3), { ...output, seq: 4 }, notice(5), check(6, "pass"),
      notice(7), event(8, "output.mismatch", id, POLICY, { revision: "0" }),
      event(9, "output.mismatch", id, POLICY), check(10, "inconclusive"), notice(11),
      { ...accept, seq: 12 }, notice(13), { ...output, seq: 14 },
    ];
    const entry = at(read({ events: events.reverse(), complete: false, eventsCurrent: false }), 12);
    expect(entry.check).toMatchObject({
      seq: 10, prior: { seq: 6 }, mismatches: [
        { seq: 3, count: 2, latestOutput: 4, uncertain: false },
        { seq: 5, count: 1, latestOutput: 4, uncertain: false },
        { seq: 7, count: 1, uncertain: false },
        { seq: 9, count: 2, uncertain: true },
        { seq: 11, count: 1, uncertain: false },
      ],
    });
    expect(entry.since?.text).toContain("entry 13");
  });

  it("keeps only the relevant version and uncertain notices when no check was read", () => {
    const events = [0, 1, 2, -1].map((revision, i) => event(i + 1, "output.mismatch", id, POLICY, { revision }));
    const decision = event(5, "decision.accept", id, ME, { revision: 1 });
    for (const complete of [true, false]) {
      expect(at(read({ events: [...events, decision], complete }), 5).check).toMatchObject({
        state: complete ? "none" : "not-read", mismatches: [{ seq: 2, uncertain: false }, { seq: 4, uncertain: true }],
      });
    }
    expect(at(read({ events: [...events, { ...decision, data: {} }] }), 5).check).toEqual({ state: "unknown-version" });
  });

  it("dates a mismatch independently of a fresh round or an uninterrupted retry", () => {
    expect(basis([pass, mismatch, check(4, "fail", 2), check(5, "inconclusive", 2)])).toMatchObject({
      seq: 4, retrySeq: 5, outcome: "fail", mismatches: [{ seq: 3 }],
    });
    expect(basis([output, mismatch, retry, check(5, "pass")])).toMatchObject({
      seq: 5, outcome: "pass", mismatches: [{ seq: 3 }],
    });
  });

  it("keeps the recorded pass and identifies a mismatch before acceptance", () => {
    const events = [output, pass, mismatch, accept];
    const entry = at(read({ events }), 6);
    expect(entry.check).toMatchObject({ outcome: "pass", seq: 2, newerWork: false, mismatches: [{ seq: 3, uncertain: false }] });
    expect(entry.since?.state).toBe("same");
  });

  it("does not carry a pass across a mismatch into an inconclusive retry", () => {
    expect(basis([output, pass, mismatch, retry])).toMatchObject({
      outcome: "inconclusive", seq: 4, mismatches: [{ seq: 3 }], prior: { seq: 2, outcome: "pass" },
    });
    expect(basis([mismatch, retry], false)).toMatchObject({ outcome: "inconclusive", mismatches: [{ seq: 3 }] });
    expect(basis([pass, retry, { ...mismatch, seq: 5 }])).toMatchObject({ seq: 2, retrySeq: 4, mismatches: [{ seq: 5 }] });
  });

  it.each([undefined, -1, "0", 0.5, 2147483648])("treats revision %s as uncertain for both output events", revision => {
    for (const type of ["package.output", "output.mismatch"]) {
      const boundary = event(3, type, id, AGENT, { revision });
      const notice = type === "package.output" ? { uncertainOutput: { seq: 3 } } : { mismatches: [{ seq: 3, uncertain: true }] };
      expect(basis([pass, boundary])).toMatchObject({ seq: 2, newerWork: false, ...notice });
      expect(basis([pass, boundary, retry])).toMatchObject({ seq: 4, outcome: "inconclusive", ...notice });
    }
  });

  it("keeps unrelated evidence separate and resets on a fresh check or round", () => {
    for (const type of ["package.output", "output.mismatch"]) {
      for (const other of [event(3, type, id, AGENT, { revision: 1 }), event(3, type, "other", AGENT)]) {
        expect(basis([pass, other, retry])).toEqual(basis([pass, retry]));
      }
    }
    expect(basis([pass, mismatch, check(4, "fail")])).toMatchObject({ seq: 4, outcome: "fail", mismatches: [{ seq: 3 }] });
    expect(basis([pass, mismatch, check(4, "inconclusive", 2)])).toMatchObject({ seq: 4, outcome: "inconclusive" });
    expect(basis([pass, { ...mismatch, seq: 7 }])).toEqual(basis([pass]));
    expect(basis([mismatch], false)).toMatchObject({ state: "not-read", mismatches: [{ seq: 3 }] });
  });

  it("tracks the version a return opened, only after the return", () => {
    const back = event(2, "decision.return", id, ME, { revision: 0 });
    const since = (seq: number, revision: unknown) => at(read({
      events: [back, event(seq, "output.mismatch", id, POLICY, { revision })], packages: [{ id, title: id, revision: 1 }],
    }), 2).since;
    expect(since(3, 1)).toMatchObject({ state: "changed", text: expect.stringMatching(/digest.*entry 3/) });
    const later = [back, event(3, "package.output", id, AGENT, { revision: 1 }), event(4, "output.mismatch", id, POLICY, { revision: 1 })];
    expect(at(read({ events: later, packages: [{ id, title: id, revision: 1 }] }), 2).since?.text).toMatch(/digest.*entry 4/);
    expect(since(1, 1)?.state).toBe("same");
    expect(since(3, 0)?.state).toBe("same");
    expect(since(3, undefined)?.state).toBe("unknown");
  });

  it("distinguishes closing a version from editing it, including after a return", () => {
    const release = event(1, "decision.release", id, ME, { revision: 0 });
    const reject = event(3, "decision.reject", id, ME, { revision: 0 });
    const log = read({ events: [release, reject] });
    expect(at(log, 1).since).toMatchObject({ state: "ended", text: expect.stringMatching(/rejected.*entry 3/i) });
    expect(searchLog(log.past, "", "changed")).toEqual([]);
    const back = event(1, "decision.return", id, ME, { revision: 0 });
    expect(at(read({ events: [back, { ...reject, data: { revision: 1 } }] }), 1).since?.state).toBe("ended");
    const confirm = event(1, "preparation.confirmed", id, ME);
    const earlier = at(read({ events: [confirm, reject] }), 1);
    expect(earlier.setAsideBy).toBeUndefined();
    expect(earlier.since?.state).toBe("unknown");
  });
});

it("does not rewrite a recorded skip on unrelated workspace or authority events", () => {
  for (const type of ["signer-qualification.recorded", "authenticator-credential.revoked", "project.workspace-updated"]) {
    const change = event(26, type, "general", ME, { lane: "restricted", revoked: true });
    expect(read({ events: [...CHAIN, change] }).open[0]!.why).toEqual(read().open[0]!.why);
  }
});

describe("checker records before a decision", () => {
  const id = "WP-0101";
  const output = event(1, "package.output", id, POLICY, { revision: 0, round: 1 });
  const verdict = event(2, "package.pre-checked", id, AGENT, { revision: 0, round: 1, outcome: "pass" });
  const attempt = (seq: number, outcome: string, over: Record<string, unknown> = {}) =>
    event(seq, "package.checker-attempt", id, POLICY, {
      revision: 0, round: 1, attempt: `CA-${seq}`, run_id: `R-${seq}`, outcome,
      counts_as: outcome === "pass" || outcome === "fail" ? outcome : "inconclusive", ...over,
    });
  const decision = event(10, "decision.return", id, ME, { revision: 0 });

  it("keeps a timeout without a verdict", () => {
    const events = [output, attempt(2, "timeout"), decision];
    expect(at(read({ events }), 10).check).toMatchObject({
      state: "none", records: [{ seq: 2, outcome: "timeout", round: 1, countsAs: "inconclusive" }],
    });
  });

  it("retains a timeout recorded after a pass without turning it into a retry", () => {
    const events = [output, verdict, attempt(3, "timeout"), { ...decision, type: "decision.accept" }];
    const check = at(read({ events }), 10).check;
    expect(check).toMatchObject({ seq: 2, outcome: "pass", records: [{ seq: 3, outcome: "timeout" }] });
    expect(check).not.toHaveProperty("retrySeq");
  });
  it("keeps repeated records in chain order without assigning them to another version or card", () => {
    const events = [attempt(1, "quota"), attempt(2, "quota"), attempt(3, "cancelled", { round: 2 }),
      attempt(4, "error", { digest_unknown: true }), attempt(5, "timeout", { revision: 1 }),
      { ...attempt(6, "timeout"), subject: "other" }, attempt(7, "error", { revision: "0", round: null }),
      event(8, "package.check-refused", id, POLICY, { revision: 0, code: "sticky-fail" }),
      { ...verdict, seq: 9 }, decision, attempt(11, "timeout")];
    const check = at(read({ events: events.reverse(), complete: false, eventsCurrent: false }), 10).check;
    expect(check).toMatchObject({ seq: 9, records: [
      { seq: 1, outcome: "quota" }, { seq: 2, outcome: "quota" }, { seq: 3, outcome: "cancelled", round: 2 },
      { seq: 4, outcome: "error", digestUnknown: true }, { seq: 7, uncertain: true }, { seq: 8, kind: "refusal" },
    ] });
  });

  it.each(["pass", "fail", "inconclusive"])("keeps an isolated %s attempt separate from a verdict", outcome => {
    const record = attempt(3, outcome);
    expect(at(read({ events: [record, decision], complete: false }), 10).check).toMatchObject({
      state: "not-read", records: [{ kind: "attempt", outcome }],
    });
    const events = [{ ...verdict, data: { ...verdict.data, outcome } }, record, decision];
    expect(at(read({ events }), 10).check).toMatchObject({ seq: 2, outcome, records: [{ seq: 3 }] });
  });

  it("does not carry a result through a work change or a mismatch with attempt records present", () => {
    for (const type of ["package.output", "package.revising", "package.edited", "output.mismatch"]) {
      const events = [output, verdict, attempt(3, "pass"), event(4, type, id, POLICY, { revision: 0 }),
        attempt(5, "error"), { ...verdict, seq: 6, data: { ...verdict.data, outcome: "inconclusive" } },
        attempt(7, "inconclusive"), decision];
      const check = at(read({ events }), 10).check;
      expect(check).toMatchObject({ seq: 6, outcome: "inconclusive" });
      expect(check).not.toHaveProperty("retrySeq");
      if (type === "output.mismatch") expect(check).toMatchObject({ mismatches: [{ seq: 4 }] });
    }
  });

});

describe("settled Inbox gates", () => {
  const id = ACCEPT_ITEM.package_id!;
  const settled = event(26, "decision.accept", id, ME, { revision: 0, decision: "D-26" });
  it.each(["mine", "others"])("removes a stale acceptance for %s", group => {
    const waiting = { mine: [], others: [], [group]: [ACCEPT_ITEM] };
    expect(read({ events: [...CHAIN, settled], waiting, inboxCurrent: false }).open).toEqual([]);
  });
  it.each([
    ["release", "release"], ["accept", "accept-with-findings"], ["accept", "return"],
    ["accept", "reject"], ["dispute", "return"], ["unfinished", "reject"],
  ] as const)("settles %s with %s even in partial reads", (kind, act) => {
    const waiting = { mine: [{ ...ACCEPT_ITEM, kind }], others: [] };
    const events = [{ ...settled, type: "decision." + act }];
    expect(read({ events, waiting, complete: false, eventsCurrent: false }).open).toEqual([]);
  });

  it("keeps a release settled through normal output and review, but allows another draft", () => {
    const release = { ...ACCEPT_ITEM, kind: "release" as const, decisions: ["release" as const] };
    const waiting = { mine: [release], others: [] };
    const events = CHAIN.filter(e => e.subject === id);
    expect(read({ events, waiting }).open).toEqual([]);
    expect(read({ events: [...events, settled], waiting }).open).toEqual([]);
    for (const type of ["decision.auto-skipped", "package.edited", "package.drafted"]) {
      const reopened = event(27, type, id, POLICY, { kind: "release", revision: 0 });
      expect(read({ events: [...events, reopened], waiting }).open[0]?.item).toEqual(release);
    }
  });

  it("keeps different steps, uncertain identities and other tasks regardless of timestamps", () => {
    const mine = [
      ...(["release", "dispute", "confirm", "permission", "lost", "scram", "unfinished"] as const)
        .map(kind => ({ ...ACCEPT_ITEM, kind })),
      ...[1, undefined, -1, "0"].map(package_revision => ({ ...ACCEPT_ITEM, package_revision } as typeof ACCEPT_ITEM)),
      { ...ACCEPT_ITEM, package_id: "another" }, QUESTION_ITEM,
    ];
    const waiting = { mine, others: [] };
    expect(read({ events: [settled], waiting }).open.map(e => e.item)).toEqual(mine);
    for (const revision of [undefined, -1, 1, "0"]) {
      const events = [{ ...settled, data: { revision } }];
      expect(read({ events }).open[0]?.item).toEqual(ACCEPT_ITEM);
    }
  });

  it("keeps a reopened gate, a conflicting subject or a new revision", () => {
    for (const type of ["package.output", "package.pre-checked", "package.revising", "package.edited", "decision.auto-skipped"]) {
      const events = [settled, event(27, type, id, POLICY, { revision: 0, kind: "accept" })];
      expect(read({ events }).open[0]?.item).toEqual(ACCEPT_ITEM);
      expect(read({ events: [...events, { ...settled, seq: 28 }] }).open.map(e => e.item)).toEqual([QUESTION_ITEM]);
    }
    const item = { ...ACCEPT_ITEM, subject_digest: { algorithm: "sha256" as const, value: "b".repeat(64) } };
    const events = [{ ...settled, data: { revision: 0, subject_digest: "a".repeat(64) } }];
    expect(read({ events, waiting: { mine: [item], others: [] } }).open).toHaveLength(1);
    const back = { ...settled, type: "decision.return" };
    const draft = { ...ACCEPT_ITEM, kind: "release" as const, package_revision: 1 };
    expect(read({ events: [back], waiting: { mine: [draft], others: [] } }).open[0]?.item).toEqual(draft);
  });

});
