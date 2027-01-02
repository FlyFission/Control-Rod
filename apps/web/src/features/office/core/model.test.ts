import { trimShift } from "./useShift.js";
import { describe, expect, it } from "vitest";
import type { ActiveRunSummary, AgentFigure, AttentionItem, CrEvent, WorkPackage } from "../../../api/types.js";
import { type CoreCard, IN_CORE, coreCards, headline, latticeFor, quarters, rodPosition, seat } from "./model.js";
import { buildShift, eventStep, lastWords, moment, readings, stateAt } from "./shift.js";

const NOW = Date.parse("2026-12-30T16:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const figure = (id: string, over: Partial<AgentFigure> = {}) =>
  ({ id: `R-${id}`, package_id: id, title: id, role: "author", state: "working", cause: "c", since: ago(5), place: "process", run_status: "running", href: { to: "/packages/$id", id }, ...over }) as AgentFigure;
const pkg = (id: string, status: string, project = "p1") => ({ id, title: `Card ${id}`, status, project }) as unknown as WorkPackage;
const ask = (id: string, kind = "accept") => ({ kind, package_id: id, title: id, detail: "Ready", since: ago(90) }) as unknown as AttentionItem;
const card = (id: string, state: CoreCard["state"], over: Partial<CoreCard> = {}): CoreCard => ({ id, title: id, state, isPackage: true, ...over });

describe("what each card is", () => {
  it("starts with both kinds of hold inserted and running rods withdrawn", () => {
    expect([rodPosition("hold"), rodPosition("trip"), rodPosition("work"), rodPosition("check")]).toEqual([0, 0, 1, 1]);
  });

  const state = (f: Partial<AgentFigure>) => coreCards({ figures: [figure("A", f)] })[0]!.state;
  it("glows only for a card an agent is working on", () => {
    expect(state({})).toBe("work");
    expect(state({ role: "pre-check" })).toBe("check");
    expect(state({ state: "waiting", place: "interface" })).toBe("idle");
    expect(state({ state: "changed" })).toBe("changed");
  });
  it("puts a rod in what waits on the viewer, a red one in what a SCRAM holds, and stopped work in the cage", () => {
    expect(state({ state: "needs", place: "your-office" })).toBe("hold");
    expect(state({ state: "stuck", place: "quarantine" })).toBe("trip");
    expect(state({ state: "stuck", place: "review" })).toBe("stopped");
    expect(state({ state: "waiting", place: "bench", run_status: "queued" })).toBe("fresh");
  });
  it("adds cards with no agent, takes the Inbox as what waits on the viewer, and drops closed cards", () => {
    const cards = coreCards({
      figures: [figure("A"), figure("B", { state: "stuck", place: "review" }), figure("X")],
      packages: [pkg("A", "in-work"), pkg("B", "in-work"), pkg("C", "draft"), pkg("D", "accepted"), pkg("E", "draft"), pkg("F", "released"), pkg("X", "closed")],
      inbox: [ask("A"), ask("B", "unfinished"), ask("E", "release")],
      runs: [{ id: "R-A", runtime: { provider: "codex" } } as ActiveRunSummary],
    });
    expect(Object.fromEntries(cards.map((c) => [c.id, c.state]))).toEqual({ A: "work", B: "hold", C: "fresh", D: "done", E: "hold", F: "idle" });
    expect(cards.find((c) => c.id === "A")!.agent).toBe("codex");
  });
});

describe("the headline", () => {
  it("says what runs, what waits and how long the oldest has waited", () => {
    const cards = [card("A", "work"), card("B", "hold", { since: ago(60 * 24 * 9) }), card("C", "hold", { since: ago(10) })];
    expect(headline(cards, undefined, NOW)).toEqual({ title: "1 card running. 2 wait on you.", sub: "The oldest has waited 9 days." });
    expect(headline([], [], NOW).title).toBe("Nothing is running. Nothing waits on you.");
    // The Inbox can hold something that is not a card.
    expect(headline([card("A", "work")], [ask("missing")], NOW).title).toBe("1 card running. 1 waits on you.");
  });
});

describe("where a card stands", () => {
  it("keeps every card's position as others come and go", () => {
    const l = latticeFor(3);
    const first = seat([card("A", "work"), card("B", "work"), card("C", "hold")], l, new Map(), []);
    const then = seat([card("D", "work"), card("C", "work"), card("A", "hold")], l, first, []);
    expect(then.get("A")).toBe(first.get("A"));
    expect(then.get("C")).toBe(first.get("C"));
    expect(new Set(then.values()).size).toBe(3);
  });
  it("grows the core with the work, and past the largest leaves out running cards before waiting ones", () => {
    expect([1, 38, 70, 122].map((n) => latticeFor(n).cells.length)).toEqual([37, 69, 121, 193]);
    const many = [...Array.from({ length: 200 }, (_, n) => card(`w${n}`, "work")), card("mine", "hold")];
    const seats = seat(many, latticeFor(201), new Map(), []);
    expect(seats.size).toBe(193);
    expect(seats.has("mine")).toBe(true);
  });
  it("names quarters only when there is more than one project", () => {
    expect(quarters([card("A", "work", { project: "x" })])).toEqual([]);
    expect(quarters([card("A", "work", { project: "x" }), card("B", "work", { project: "y" }), card("C", "work", { project: "y" })])).toEqual(["y", "x"]);
  });
});

describe("the shift", () => {
  let seq = 0;
  const event = (min: number, type: string, subject: string, data?: Record<string, unknown>) => ({ seq: ++seq, at: ago(min), type, subject, data }) as unknown as CrEvent;
  const events = [
    event(300, "package.drafted", "A"),
    event(200, "run.started", "R1", { package: "A", role: "author" }),
    event(150, "run.succeeded", "R1", { package: "A", role: "author" }),
    event(149, "run.started", "R2", { package: "A", role: "pre-check" }),
    event(120, "package.pre-checked", "A", { outcome: "pass" }),
    event(60, "decision.accept", "A"),
    event(50, "run.started", "R3", { package: "B", role: "author" }),
  ];
  const cards = [card("A", "done"), card("B", "work"), card("C", "done"), card("D", "hold", { since: ago(30) })];
  const from = NOW - 12 * 3_600_000;
  const shift = buildShift(events, cards, from, NOW);
  const at = (id: string, min: number) => stateAt(shift.steps.get(id)!, NOW - min * 60_000)[1];

  it.each([1, 3])("leaves failed package tests in round %i unknown until a recorded revision", (round) => {
    const log = [
      event(30, "run.succeeded", "R", { package: "A", role: "author" }),
      event(29, "package.output", "A"),
      event(28, "package.tests", "A", { round, outcome: "failed" }),
    ];
    if (round === 1) log.push(event(20, "package.revising", "A", { round: 2, reason: "tests-failed" }));
    const steps = buildShift(log, cards, from, NOW).steps.get("A")!;
    expect(stateAt(steps, Date.parse(ago(25)))[1]).toBe("unknown");
    expect(stateAt(steps, Date.parse(ago(10)))[1]).toBe(round === 1 ? "fresh" : "unknown");
  });

  it("reads each card's states back from the record", () => {
    expect([400, 250, 180, 130, 100, 10].map((m) => at("A", m))).toEqual(["unknown", "hold", "work", "check", "hold", "done"]);
    expect([100, 10].map((m) => at("B", m))).toEqual(["unknown", "work"]);
  });
  it("always ends on what the card is doing now", () => {
    const now = buildShift(events, [card("B", "hold", { since: ago(20) })], from, NOW).steps.get("B")!;
    expect(now[now.length - 1]).toEqual([NOW, "hold"]);
  });
  it("ignores events it has no picture for", () => {
    expect(eventStep(event(1, "budget.set", "x"))).toBeUndefined();
    expect(eventStep(event(1, "run.started", "R9", { package: "A" }))).toBeUndefined();
  });
  it("counts the trace and says what happened last", () => {
    const r = readings(shift, NOW, 720);
    expect(r[r.length - 1]).toMatchObject({ running: 1, waiting: 1 });
    expect(r.find((x) => x.at >= NOW - 180 * 60_000)!.running).toBe(1);
    expect(lastWords(shift, cards, NOW - 59 * 60_000, 30 * 60_000)).toBe("Done: A");
  });
  it("racks only what was finished in this shift, and shows an earlier moment as it was", () => {
    const l = latticeFor(4);
    const live = moment(cards, shift, undefined, NOW, l, new Map(), []);
    expect(live.counts).toMatchObject({ done: 1, work: 1, hold: 1 });
    expect(live.states.find((s) => s.id === "A")).toMatchObject({ state: "done", slot: 0, age: 60 });
    const then = moment(cards, shift, NOW - 180 * 60_000, NOW, l, live.held, []);
    expect(then.states.find((s) => s.id === "A")!.state).toBe("work");
    expect(then.states.filter((s) => IN_CORE.has(s.state)).every((s) => s.cell !== undefined)).toBe(true);
  });
  it("without a record shows the live cards and claims nothing done", () => {
    const m = moment(cards, undefined, undefined, NOW, latticeFor(4), new Map(), []);
    expect(m.counts).toMatchObject({ done: 0, work: 1, hold: 1 });
  });
});

describe("simultaneous holds", () => {
  const hold = (id: string, drill: boolean, project_id?: string) => ({
    scram: { id, org_id: "org", scope: project_id ? "project" as const : "organization" as const, drill, ...(project_id ? { project_id } : {}) },
    run_count: 0,
  });
  const real = hold("real", false, "a");
  const exercise = hold("exercise", true, "b");
  const org = hold("org", false);
  const practice = hold("practice", true);

  it.each([
    { scrams: [real], expected: ["stop", "work", "work"] },
    { scrams: [exercise], expected: ["work", "drill", "work"] },
    { scrams: [exercise, real], expected: ["stop", "drill", "work"] },
    { scrams: [real, hold("other", true, "a")], expected: ["stop", "work", "work"] },
    { scrams: [practice, real], expected: ["stop", "drill", "drill"] },
    { scrams: [exercise, org], expected: ["stop", "stop", "stop"] },
    { scrams: [org, practice], expected: ["stop", "stop", "stop"] },
  ])("classifies each rod under $scrams", ({ scrams, expected }) => {
    const figures = ["A", "B", "C"].map((id) => figure(id, { project_id: id }));
    const cards = coreCards({ figures, scrams });
    expect(cards.map((c) => c.state === "trip" ? (c.drill ? "drill" : "stop") : c.state)).toEqual(expected);
    const frame = moment(cards, undefined, undefined, NOW, latticeFor(3), new Map(), []);
    expect(frame.states.map((s) => s.drill)).toEqual(cards.map((c) => c.drill));
  });

  it("keeps a capture conservative when its project cannot rule out a real hold", () => {
    const figures = [figure("capture", { place: "quarantine", cause_key: "scram:exercise" })];
    expect(coreCards({ figures, scrams: [real, exercise] })[0]).toMatchObject({ state: "trip", drill: false, overlap: true });
  });
});

it("replays recorded retries and revisions without inventing running agents", () => {
  const rows = [
    ["package.drafted", {}],
    ["decision.release", {}],
    ["run.started", { package: "A", role: "author" }],
    ["run.failed", { package: "A", role: "pre-check" }],
    ["run.requeued", { package: "A", role: "pre-check", new_run: "retry" }],
    ["run.started", { package: "A", role: "pre-check" }],
    ["package.pre-checked", { outcome: "fail" }],
    ["package.revising", { round: 2 }],
    ["run.queued", { package: "A", role: "author" }],
    ["decision.return", { status: "draft" }],
    ["decision.reject", { status: "closed" }],
  ] as const;
  const events = rows.map(([type, data], n) => ({ seq: n + 1, type, subject: "A", data, at: ago(20 - n) }) as unknown as CrEvent);
  const shift = buildShift(events, [card("A", "hold")], NOW - 3600_000, NOW);
  const steps = shift.steps.get("A")!;
  expect(events.map((e) => stateAt(steps, Date.parse(e.at))[1])).toEqual([
    "hold", "fresh", "work", "unknown", "idle", "check", "unknown", "fresh", "fresh", "hold", "absent",
  ]);
  expect(moment([card("A", "hold")], shift, NOW - 21 * 60_000, NOW, latticeFor(1), new Map(), []).states).toEqual([]);
  expect(readings(shift, shift.from)).toEqual([]);
  expect(readings(shift, shift.from - 1)).toEqual([]);
});

it("bounds the sliding log even when a poll brings no new events", () => {
  const events = Array.from({ length: 6002 }, (_, seq) => ({ seq, at: new Date(NOW - 6002 + seq).toISOString() } as CrEvent));
  const log = trimShift({ from: NOW - 3600_000, events }, NOW);
  expect(log.events).toHaveLength(6000);
  expect(log.from).toBe(Date.parse(events[2]!.at));
  expect(trimShift(log, NOW + 13 * 3600_000).events).toEqual([]);
});

it.each(["decision.reject", "decision.revoke"])("does not recreate an acceptance after %s from stale package data", (type) => {
  const events = ["decision.accept", type].map((kind, i) => ({ type: kind, subject: "A", at: ago(30 - i * 10) } as CrEvent));
  const cards = [card("A", "done")];
  const shift = buildShift(events, cards, NOW - 3600_000, NOW);
  const frame = (at?: number) => moment(cards, shift, at, NOW, latticeFor(1), new Map(), []);
  expect(frame(NOW - 25 * 60_000).counts.done).toBe(1);
  expect(frame(NOW - 15 * 60_000).counts.done).toBe(0);
  expect(frame().counts.done).toBe(0);
});

it("does not count an automatic pre-check retry as a decision for the viewer", () => {
  const events = ["run.failed", "run.queued", "run.requeued"].map((type, i) => ({
    type, subject: i === 1 ? "retry" : "original", at: ago(15 - i), actor: { kind: "system", id: "policy" },
    data: { package: "A", role: "pre-check" },
  } as unknown as CrEvent));
  const shift = buildShift(events, [card("A", "idle")], NOW - 3600_000, NOW);
  expect(stateAt(shift.steps.get("A")!, Date.parse(events[0]!.at))[1]).toBe("unknown");
  expect(readings(shift, NOW).every((r) => !r.waiting)).toBe(true);
});

it("includes acceptance on the retained boundary but never a future acceptance or retry", () => {
  const from = NOW - 60_000;
  const events = [
    { seq: 1, at: ago(1), type: "decision.accept", subject: "A" },
    { seq: 2, at: ago(0), type: "run.failed", subject: "r", data: { package: "B", role: "author" } },
    { seq: 3, at: ago(-1), type: "run.requeued", subject: "r", actor: { kind: "system" } },
    { seq: 4, at: ago(-1), type: "decision.accept", subject: "C" },
  ] as unknown as CrEvent[];
  const cards = [card("A", "done"), card("B", "hold"), card("C", "done")];
  const shift = buildShift(events, cards, from, NOW);
  expect(moment(cards, shift, undefined, NOW, latticeFor(3), new Map(), []).counts.done).toBe(1);
  expect(shift.steps.get("B")?.[1]?.[1]).toBe("hold");
});

it("does not date a past acceptance from a revoke alone", () => {
  const cards = [card("A", "done")];
  const shift = buildShift([{ type: "decision.revoke", subject: "A", at: ago(10) } as CrEvent], cards, NOW - 3600_000, NOW);
  expect(moment(cards, shift, NOW - 1200_000, NOW, latticeFor(1), new Map(), []).counts.done).toBe(0);
});

it("omits undated live state and never lets a later requeue rewrite the earlier scene", () => {
  const cards = [card("A", "work"), card("B", "hold")];
  const events = ["run.failed", "run.requeued"].map((type, i) => ({
    type, subject: "r", at: ago(15 - i * 5), actor: { kind: "system", id: "policy:one" },
    data: { package: "A", role: "author" },
  } as unknown as CrEvent));
  const frame = (count: number, minutes: number) => moment(cards, buildShift(events.slice(0, count), cards, NOW - 3600_000, NOW),
    NOW - minutes * 60_000, NOW, latticeFor(2), new Map(), []).states;
  expect(frame(2, 30)).toEqual([]);
  expect(frame(2, 12)).toEqual(frame(1, 12));
  expect(frame(2, 5).map((s) => s.id)).toEqual(["A"]);
});

it("normalizes project ids for both grouping and SCRAM matching", () => {
  const cards = coreCards({ figures: [figure("A", { project_id: " PLANT " }), figure("B", { project_id: "plant" })],
    scrams: [{ scram: { scope: "project", project_id: " Plant " } }] as unknown as import("../../../api/types.js").ScramSummary[] });
  expect(cards.map((c) => c.state)).toEqual(["trip", "trip"]);
  expect(quarters(cards)).toEqual([]);
});

it("does not narrate a start after a later unknown outcome", () => {
  const cards = [card("A", "hold")];
  const events = ["run.started", "run.lost"].map((type, i) => ({
    type, at: ago(4 - i), data: { package: "A", role: "author" },
  } as unknown as CrEvent));
  const shift = buildShift(events, cards, NOW - 3600_000, NOW);
  expect(lastWords(shift, cards, NOW - 60_000, 600_000)).toBeUndefined();
});

describe("the effective figure after package and discipline restarts", () => {
  const scrams = [
    { scram: { id: "real", org_id: "org", scope: "project", project_id: "P1" }, run_count: 3 },
    { scram: { id: "drill", org_id: "org", scope: "organization", drill: true }, run_count: 3 },
  ] as const;
  const working = (id: string) => figure(id, { project_id: "p1", cause_key: "run:" + id });
  const quarantine = (id: string, key: string) => figure(id, { project_id: "p1", state: "stuck", place: "quarantine", cause_key: "scram:" + key });
  const packages = ["A", "B", "C", "D"].map((id) => ({ ...pkg(id, "in-work"), discipline: id === "A" ? "electrical" : "mechanical" }));

  it("follows the remaining hold for each package and never extrapolates to a missing colleague", () => {
    const cards = (figures: AgentFigure[]) => coreCards({ figures, packages, scrams, currentFigures: true })
      .map((c) => c.unconfirmed ? "unknown" : c.drill ? "drill" : c.state);
    expect(cards([working("A"), quarantine("B", "drill"), quarantine("C", "real")])).toEqual(["work", "trip", "trip", "unknown"]);
    expect(cards([working("A"), working("B"), working("C")])).toEqual(["work", "work", "work", "unknown"]);
  });

  it("keeps stale, conflicting, incomplete and intake readings on hold", () => {
    const read = (figures: AgentFigure[], currentFigures = true) =>
      coreCards({ figures, scrams, currentFigures, packages })[0]!;
    expect(read([working("A")], false)).toMatchObject({ state: "trip", unconfirmed: true });
    expect(read([working("A"), quarantine("A", "real")]).state).toBe("trip");
    expect(read([{ ...working("A"), package_revision: 2 }]).state).toBe("trip");
    expect(read([{ ...working("A"), project_id: "other" }]).state).toBe("trip");
    expect(read([{ ...working("A"), stop_requested: true }]).state).toBe("trip");
    expect(read([figure("A")]).state).toBe("trip");
    expect(read([quarantine("A", "missing")])).toMatchObject({ state: "trip", drill: false });
    expect(read([{ ...working("A"), role: "intake", href: { to: "/packages" } }])).toMatchObject({ state: "trip", isPackage: false });
  });
});

it("does not treat a quarantine naming the newest drill as proof of a drill-only hold", () => {
  const drill = { scram: { id: "d", scope: "organization", drill: true, org_id: "org" }, run_count: 1 } as const;
  const real = { scram: { id: "r", scope: "project", project_id: "P1", org_id: "org" }, run_count: 1 } as const;
  const held = (id: string, key: string, project_id?: string) => figure(id, {
    place: "quarantine", state: "stuck", cause_key: "scram:" + key, ...(project_id ? { project_id } : {}),
  });
  for (const currentFigures of [true, false]) {
    for (const scrams of [[drill, real], [real, drill]]) {
      const figures = [held("a", "d", "p1"), held("b", "d", "p2"), held("c", "d"), held("e", "missing", "p1"), held("f", "r", "p1")];
      expect(coreCards({ figures, scrams, currentFigures }).map((c) => c.drill)).toEqual([false, true, false, false, false]);
    }
    expect(coreCards({ figures: [held("a", "d")], scrams: [drill], currentFigures })[0]?.drill).toBe(true);
  }
});

it("distinguishes a queued wait from a permission observation on a continuing run", () => {
  const waiting = (extra: object) => eventStep({ type: "run.waiting", subject: "run", data: { package: "A", role: "author", ...extra } } as unknown as CrEvent);
  expect(waiting({ reason: "No capacity" })).toEqual({ card: "A", state: "idle" });
  expect(waiting({ tool: "read", observed: "permission hook" })).toBeUndefined();
  expect(waiting({})).toEqual({ card: "A", state: "unknown" });
});

it("does not invent a waiting reason after an unsuccessful final round", () => {
  expect(eventStep({ type: "package.pre-checked", subject: "A", data: { outcome: "fail", round: 3 } } as unknown as CrEvent)?.state).toBe("unknown");
});

it("limits replay to current cards and leaves unreported check outcomes unknown", () => {
  const events = [
    { type: "run.started", at: ago(6), subject: "r", data: { package: "closed", role: "author" } },
    { type: "package.pre-checked", at: ago(5), subject: "here", data: {} },
  ] as unknown as CrEvent[];
  const cards = coreCards({ figures: [], packages: [pkg("closed", "closed"), pkg("here", "in-work")] });
  const shift = buildShift(events, cards, NOW - 3600_000, NOW);
  expect(shift.first).toBeUndefined();
  expect(shift.steps.has("closed")).toBe(false);
  expect(stateAt(shift.steps.get("here")!, NOW - 60_000)[1]).toBe("unknown");
});

it("keeps the first eligible Inbox item per package in server order", () => {
  const gate = (id: string, rank: number, minutes: number, detail: string) => ({
    ...ask(id), risk: { rank, label: "Gate" }, since: ago(minutes), detail,
  }) as AttentionItem;
  const inbox = [
    { ...gate("A", 1, 180, "Conflicting"), capture_id: "CAP" },
    { ...gate("A", 1, 120, "Stop"), kind: "scram" } as AttentionItem,
    gate("A", 2, 5, "Higher priority"),
    gate("B", 3, 80, "Earlier"),
    gate("B", 3, 60, "Later"),
    gate("A", 4, 240, "Older"),
    gate("CAP", 4, 30, "Wrong type"),
  ];
  const cards = coreCards({
    figures: [figure("CAP", { role: "intake", state: "needs", cause: "Capture" })],
    packages: ["A", "B", "CAP"].map((id) => pkg(id, "in-work")), inbox: Object.freeze(inbox),
  });
  expect(cards.find((c) => c.id === "A")).toMatchObject({ cause: "Higher priority", since: ago(5) });
  expect(cards.find((c) => c.id === "B")).toMatchObject({ cause: "Earlier", since: ago(80) });
  expect(cards.find((c) => c.id === "CAP")).toMatchObject({ isPackage: false, cause: "Capture" });
});

it.each([false, true])("leaves uncertain project activity unlit without assigning a hold (drill %s)", (drill) => {
  const scrams = [{ scram: { id: "stop", org_id: "org", scope: "project" as const, project_id: "alpha", drill }, run_count: 1 }];
  const read = (over: Partial<AgentFigure>, currentFigures: boolean, packages?: WorkPackage[]) =>
    coreCards({ figures: [figure("A", { cause_key: "run:A", ...over })], scrams, currentFigures, packages })[0]!;
  expect(read({}, true).state).toBe("work");
  expect(read({ role: "intake", href: { to: "/packages" } }, true).state).toBe("work");
  expect(read({ role: "intake", href: { to: "/packages" } }, false).state).toBe("unverified");
  expect(read({ role: "pre-check" }, false).state).toBe("unverified");
  expect(read({ stop_requested: true }, true).state).toBe("unverified");
  expect(read({ project_id: "beta" }, false).state).toBe("work");
  expect(read({}, false, [pkg("A", "in-work", "beta")]).state).toBe("work");
  expect(read({ project_id: "gamma" }, true, [pkg("A", "in-work", "beta")]).state).toBe("unverified");
  const stale = read({}, false);
  expect(stale.state).toBe("unverified");
  expect(rodPosition(stale.state)).toBe(1);
  const frame = moment([stale], undefined, undefined, NOW, latticeFor(1), new Map(), []);
  expect(frame.states[0]?.state).toBe("unverified");
  expect(frame.counts).toMatchObject({ work: 0, check: 0, trip: 0 });
});
