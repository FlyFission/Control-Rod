import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tx } from "../src/db/index.js";
import { appendEvent } from "../src/events.js";
import { ANSWERS_PER_PASS, DEFAULT_QUESTION_TIMEOUT_SECONDS, MAX_UNWATCHED_SECONDS, QuestionWatch, type RefusedQuestions, answerOverdueQuestions, questionTimeoutFrom } from "../src/question-timeout.js";
import { loadValidator } from "../src/schemas.js";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/**
 * An author's question with a recommended option that nobody answers in time is answered with that
 * option by Control Rod, on the record as a policy answer (src/question-timeout.ts), and never where
 * the person asked to be asked.
 */
let h: Harness;
let cookie: string;
const passkey = new VirtualAuthenticator();
let project = "";

beforeAll(async () => {
  h = await startHarness();
  cookie = await signIn(h.app, passkey);
}, 120_000);
afterAll(async () => h?.stop());

type Json = Record<string, any>;
const asOwner = (method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) =>
  h.app.inject({
    method,
    url,
    headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) },
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
async function signedAdmin(name: string, payload: Json) {
  const o = await asOwner("POST", `/admin/commands/${name}/options`, { payload });
  expect(o.statusCode, o.body).toBe(200);
  return asOwner("POST", `/admin/commands/${name}`, { payload, assertion: passkey.assert(o.json().options) });
}
const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> => {
  const body = await sealDaemonPayload(h.admin, url, withClaim(url, payload as Record<string, unknown>));
  return (await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: body })) as DaemonReply;
};
async function claim(runtimes = ["fake"]) {
  const r = await asDaemon("/runner/claim", { runtimes, supports_checkouts: true });
  if (r.statusCode === 204) return null;
  const job = r.json();
  claims.set(job.run.id, job.claim.token);
  return job;
}
/**
 * Claims until a run of this role and package comes up. Cards released on their own leave author
 * runs queued; the ones a test does not follow are claimed and left running.
 */
async function claimFor(role: string, runtimes = ["fake"], pkg?: string) {
  for (let i = 0; i < 10; i++) {
    const job = await claim(runtimes);
    if (!job) return null;
    if (job.run.role === role && (pkg === undefined || job.run.package_id === pkg)) return job;
  }
  return null;
}

function draft(id: string, extra: Json = {}) {
  return {
    schema_version: "0.1.0",
    id,
    revision: 0,
    title: `Package ${id}`,
    project,
    mode: "capital-projects",
    status: "draft",
    rigor_mode: "standard",
    data_lane: "internal",
    objective: `Produce ${id}`,
    deliverables: [{ id: `${id}-D1`, type: "report", format: ["md"] }],
    design_inputs: [],
    agent_assignment: [{ role: "general-author", agent_baseline: "author", baseline_revision: 0 }],
    acceptance_criteria: ["The report exists"],
    verification: {
      method: "agent-pre-check",
      verifier: "checker",
      verifier_receives: ["deliverables"],
      required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false },
    },
    ...extra,
  };
}

/** Captures a request and has intake draft it into one package; returns the package id. */
async function drafted(id: string, extra: Json = {}, lane = "internal"): Promise<string> {
  expect((await asOwner("POST", "/captures", { lane, text: `[project-id:${project}]\n\nDraft ${id}` })).statusCode).toBe(201);
  const intake = await claimFor("intake");
  const done = await asDaemon(`/runner/runs/${intake.run.id}/complete`, {
    status: "succeeded",
    outputs: [{ name: `packages/${id}.json`, content_base64: b64(JSON.stringify(draft(id, extra))) }],
  });
  expect(done.statusCode, done.body).toBe(200);
  return (await asOwner("GET", "/packages")).json().find((p: { id: string }) => p.id.endsWith(`-${id}`)).id;
}

const view = async (id: string) => (await asOwner("GET", `/packages/${id}`)).json();
const cfg = () => ({ root: fileURLToPath(new URL("../../../", import.meta.url)), ajv: loadValidator() });
const T = DEFAULT_QUESTION_TIMEOUT_SECONDS;
const later = (s = T + 1) => Date.now() + s * 1000;
const brief = (job: Json) => Buffer.from(job.inputs.find((i: Json) => i.name === "BRIEF.md").content_base64, "base64").toString();
const QUESTION = { question: "Metric or imperial units?", options: [{ label: "Imperial", consequence: "US customary" }, { label: "Metric", consequence: "SI throughout" }], recommended: 1, reason: "The site is in Canada" };

/** Runs the card's author, which stops to ask; returns its run. */
async function asks(id: string, q: Json = QUESTION) {
  const run = await claimFor("author", ["fake"], id);
  expect(run, `no author run for ${id}`).toBeTruthy();
  const done = await asDaemon(`/runner/runs/${run.run.id}/complete`, { status: "succeeded", outputs: [{ name: "QUESTION.json", content_base64: b64(JSON.stringify(q)) }, { name: "draft.md", content_base64: b64("half") }] });
  expect(done.statusCode, done.body).toBe(200);
  expect((await view(id)).question?.run_id).toBe(run.run.id);
  return run;
}
const answers = async (id: string) => (await h.admin.query<{ body: Json }>("select body from events where body->>'type' = 'package.answer' and body->>'subject' = $1 order by seq", [id])).rows.map((r) => r.body);

describe("the wait", () => {
  it("is ten minutes unless CONTROLROD_QUESTION_TIMEOUT_SECONDS says otherwise; 0 turns it off", async () => {
    expect(questionTimeoutFrom({})).toBe(600);
    expect(questionTimeoutFrom({ CONTROLROD_QUESTION_TIMEOUT_SECONDS: "45" })).toBe(45);
    expect(questionTimeoutFrom({ CONTROLROD_QUESTION_TIMEOUT_SECONDS: "0" })).toBe(0);
    expect(questionTimeoutFrom({ CONTROLROD_QUESTION_TIMEOUT_SECONDS: "soon" })).toBe(600);
    expect(questionTimeoutFrom({ CONTROLROD_QUESTION_TIMEOUT_SECONDS: "-5" })).toBe(600);
  });
});

describe("the watch", () => {
  const MIN = 60_000;
  it("counts only time Control Rod was up to see an answer come in", () => {
    const start = 1_000_000_000;
    const w = new QuestionWatch(start, 15_000);
    // Asked while up, ten minutes watched.
    expect(w.waitedFor(start + MIN, 10 * 60, start + 11 * MIN)).toBe(true);
    expect(w.waitedFor(start + MIN, 10 * 60, start + 10 * MIN)).toBe(false);
    // Asked two days before this start: left for the person however long it has been since.
    expect(w.waitedFor(start - 2 * 24 * 60 * MIN, 10 * 60, start + 60 * MIN)).toBe(false);
    // Asked a minute before a restart (an update): that minute does not count, and the rest does.
    expect(w.unwatchedMs(start - MIN, start + 5 * MIN)).toBe(MIN);
    expect(w.waitedFor(start - MIN, 10 * 60, start + 10 * MIN)).toBe(true);
    expect(w.waitedFor(start - MIN, 10 * 60, start + 9 * MIN)).toBe(false);
    // More than the limit unwatched before the start: left for the person.
    expect(w.waitedFor(start - (MAX_UNWATCHED_SECONDS * 1000 + 1000), 10 * 60, start + 60 * MIN)).toBe(false);
  });

  it("does not count time the computer slept", () => {
    const start = 1_000_000_000;
    const w = new QuestionWatch(start, 15_000);
    for (let t = start; t <= start + 2 * MIN; t += 15_000) w.tick(t);
    const asked = start + MIN;
    // Asleep for three hours, then the first tick on waking.
    const woke = start + 2 * MIN + 3 * 60 * MIN;
    w.tick(woke);
    expect(w.waitedFor(asked, 10 * 60, woke + 20 * MIN)).toBe(false);
    // A question asked after waking waits its ten minutes as usual.
    for (let t = woke; t <= woke + 12 * MIN; t += 15_000) w.tick(t);
    expect(w.waitedFor(woke + MIN, 10 * 60, woke + 12 * MIN)).toBe(true);
  });
});

describe("answering by policy", () => {
  it("sets up a project whose cards start on their own (three-way off)", async () => {
    const r = await signedAdmin("project.create", { name: "Policy answers", mode: "capital-projects", default_rigor: "standard", lanes: ["internal", "public"], qa_overlays: [] });
    expect(r.statusCode, r.body).toBe(200);
    project = r.json().id;
    expect((await signedAdmin("project.set-signing-policy", { project_id: project, preset: "light" })).statusCode).toBe(200);
  });

  it("waits the whole timeout, then takes the recommendation and resumes the card as a person's answer would", async () => {
    const id = await drafted("TAKE");
    const asked = await asks(id);
    // Not before the wait is up, and not with policy answers off.
    expect(await answerOverdueQuestions(h.db, cfg(), T)).toEqual([]);
    expect(await answerOverdueQuestions(h.db, cfg(), T, later(T - 30))).toEqual([]);
    expect(await answerOverdueQuestions(h.db, cfg(), 0, later())).toEqual([]);
    expect((await view(id)).question).toBeDefined();

    expect(await answerOverdueQuestions(h.db, cfg(), T, later())).toEqual([id]);
    // On the record as a policy answer by the system, never as a person.
    const ev = (await answers(id))[0]!;
    expect(ev.actor).toEqual({ kind: "system", id: "control-plane" });
    expect(ev.actor.kind).not.toBe("human");
    expect(ev.data).toMatchObject({ run: asked.run.id, choice: 1, by_policy: { rule: "recommended-after-timeout", timeout_seconds: T, policy: { preset: "light" } } });
    expect(ev.data.by_policy.waited_seconds).toBeGreaterThanOrEqual(T);
    // The card says which suggestion it took; the question is no longer open.
    const v = await view(id);
    expect(v.question).toBeUndefined();
    expect(v.policy_answer).toMatchObject({ run_id: asked.run.id, choice: 1, question: QUESTION.question });
    expect(v.policy_answer.options[v.policy_answer.choice].label).toBe("Metric");
    // A second sweep does nothing more.
    expect(await answerOverdueQuestions(h.db, cfg(), T, later())).toEqual([]);
    expect(await answers(id)).toHaveLength(1);

    // The next author run picks up at the same round, with the answer and the asking run's work.
    const next = await claimFor("author", ["fake"], id);
    expect(next.run.round).toBe(asked.run.round);
    const b = brief(next);
    expect(b).toContain("## Your question was answered with your recommendation");
    expect(b).toContain("Control Rod took your own recommendation: **Metric**");
    expect(b).not.toContain("They chose:");
    expect(next.inputs.some((i: Json) => i.name === "previous/draft.md")).toBe(true);
    await asDaemon(`/runner/runs/${next.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("done in metric") }] });
    expect((await view(id)).package.status).toBe("in-verification");

    // Light accepts a pass on its own, but not one built on an answer nobody gave: the card stops at
    // review with the note, so the person can still send it back with another answer.
    const check = await claimFor("pre-check", ["codex"], id);
    const checked = await asDaemon(`/runner/runs/${check.run.id}/complete`, { status: "succeeded", outputs: [], verification: { outcome: "pass", findings: [] } });
    expect(checked.statusCode, checked.body).toBe(200);
    const after = await view(id);
    expect(after.package.status).toBe("in-verification");
    expect(after.decisions.find((d: Json) => d.kind === "accept")).toBeUndefined();
    expect(after.policy_answer).toMatchObject({ choice: 1 });
    const skipped = await h.db.query<{ body: Json }>("select body from events where body->>'subject' = $1 and body->>'type' = 'decision.auto-skipped'", [id]);
    expect(skipped.rows.map((e) => e.body.data)).toContainEqual(expect.objectContaining({ kind: "accept", reason: "policy-answer" }));
  });

  it("still stops at review when a person answers a later question after a policy answer", async () => {
    const id = await drafted("LATER");
    await asks(id);
    expect(await answerOverdueQuestions(h.db, cfg(), T, later())).toEqual([id]);
    // The next author asks something else at the same revision, and a person answers that one.
    const second = await asks(id, { ...QUESTION, question: "Round to whole numbers?" });
    expect((await asOwner("POST", `/packages/${id}/runs/${second.run.id}/answer`, { choice: 0 })).statusCode).toBe(201);
    const next = await claimFor("author", ["fake"], id);
    await asDaemon(`/runner/runs/${next.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("done") }] });
    const check = await claimFor("pre-check", ["codex"], id);
    const checked = await asDaemon(`/runner/runs/${check.run.id}/complete`, { status: "succeeded", outputs: [], verification: { outcome: "pass", findings: [] } });
    expect(checked.statusCode, checked.body).toBe(200);
    // The earlier answer nobody gave still shapes the work, so the card is not accepted on its own.
    const after = await view(id);
    expect(after.package.status).toBe("in-verification");
    expect(after.decisions.find((d: Json) => d.kind === "accept")).toBeUndefined();
  });

  it("never answers a question with no recommended option", async () => {
    const id = await drafted("NOREC");
    const { recommended: _drop, ...plain } = QUESTION;
    await asks(id, plain);
    expect(await answerOverdueQuestions(h.db, cfg(), T, later(10 * T))).toEqual([]);
    expect(await answers(id)).toHaveLength(0);
    expect((await view(id)).question).toBeDefined();
  });

  it("never answers on high-consequence work (safety or material grade)", async () => {
    for (const grade of ["safety", "material"]) {
      const id = await drafted(`HC${grade.toUpperCase()}`);
      await asks(id);
      await h.admin.query("update packages set body = jsonb_set(body, '{grade}', to_jsonb($2::text)) where id = $1", [id, grade]);
      const refused: RefusedQuestions = new Map();
      expect(await answerOverdueQuestions(h.db, cfg(), T, later(), refused)).toEqual([]);
      expect(await answers(id)).toHaveLength(0);
      // Refused once, it is skipped from then on without taking the card's lock: a sweep finishes
      // while another transaction holds the package row.
      const run = (await view(id)).question.run_id;
      expect(refused.get(run)).toBeDefined();
      const holder = await h.admin.connect();
      try {
        await holder.query("begin");
        await holder.query("select 1 from packages where id = $1 for update", [id]);
        const swept = await Promise.race([
          answerOverdueQuestions(h.db, cfg(), T, later(), refused),
          new Promise<"blocked">((r) => setTimeout(() => r("blocked"), 3000)),
        ]);
        expect(swept).toEqual([]);
      } finally {
        await holder.query("rollback");
        holder.release();
      }
    }
  });

  it("is not crowded out by questions that can never be answered", async () => {
    // A card whose question a person answered, carrying 30 questions from runs that are not its
    // latest (a requeue replaced them), all older than the one question that can be answered.
    const stale = await drafted("STALE");
    const s = await asks(stale);
    expect((await asOwner("POST", `/packages/${stale}/runs/${s.run.id}/answer`, { choice: 0 })).statusCode).toBe(201);
    await tx(h.admin, async (c) => {
      for (let i = 0; i < 30; i++) {
        await appendEvent(c, "package.question", stale, { kind: "system", id: "test" }, { ...QUESTION, run: `R-superseded-${i}`, revision: 0, round: 1 });
      }
    });
    const id = await drafted("AFTERSTALE");
    await asks(id);
    expect(await answerOverdueQuestions(h.db, cfg(), T, later())).toEqual([id]);
    expect(await answers(stale)).toHaveLength(1);
  });

  it("never answers when three-way communication is on, or a person released the card by hand", async () => {
    // Cards already running when the person turns three-way on: they asked to be asked from now on.
    const early = await drafted("EARLY");
    await asks(early);
    const steps = { release: "click", accept: "auto", return: "click", reject: "click" };
    expect((await signedAdmin("project.set-signing-policy", { project_id: project, steps })).statusCode).toBe(200);
    try {
      expect(await answerOverdueQuestions(h.db, cfg(), T, later())).toEqual([]);
      expect(await answers(early)).toHaveLength(0);
      // A card the person released by hand after reading its plan back.
      const id = await drafted("HEARD");
      const o = await asOwner("POST", `/packages/${id}/decisions/options`, { kind: "release", package_revision: 0 });
      expect(o.statusCode, o.body).toBe(200);
      expect((await asOwner("POST", `/packages/${id}/decisions`, { kind: "release", package_revision: 0, assertion: passkey.assert(o.json().options) })).statusCode).toBe(201);
      await asks(id);
      expect((await signedAdmin("project.set-signing-policy", { project_id: project, preset: "light" })).statusCode).toBe(200);
      // Even with three-way off again, the person who released this card by hand is asked.
      expect(await answerOverdueQuestions(h.db, cfg(), T, later())).toEqual([early]);
      expect(await answers(id)).toHaveLength(0);
      expect((await view(id)).question).toBeDefined();
    } finally {
      expect((await signedAdmin("project.set-signing-policy", { project_id: project, preset: "light" })).statusCode).toBe(200);
    }
  });

  it("leaves a question a person answered first alone, and answers once when they race", async () => {
    const first = await drafted("HUMAN");
    const a = await asks(first);
    expect((await asOwner("POST", `/packages/${first}/runs/${a.run.id}/answer`, { choice: 0 })).statusCode).toBe(201);
    expect(await answerOverdueQuestions(h.db, cfg(), T, later())).toEqual([]);
    const only = (await answers(first))[0]!;
    expect(only.actor.kind).toBe("human");
    expect((await view(first)).policy_answer).toBeUndefined();

    const raced = await drafted("RACE");
    const r = await asks(raced);
    const [person, sweep] = await Promise.all([
      asOwner("POST", `/packages/${raced}/runs/${r.run.id}/answer`, { choice: 0 }),
      answerOverdueQuestions(h.db, cfg(), T, later()),
    ]);
    const evs = await answers(raced);
    expect(evs).toHaveLength(1);
    if (evs[0]!.actor.kind === "human") {
      expect(person.statusCode).toBe(201);
      expect(sweep).not.toContain(raced);
    } else {
      expect(person.statusCode).toBe(409);
      expect(sweep).toContain(raced);
    }
    const authors = (await view(raced)).runs.filter((x: Json) => x.role === "author" && x.id !== r.run.id);
    expect(authors).toHaveLength(1);
  });
});

describe("after a restart", () => {
  it("leaves questions from before a long break for the person, and takes ones from a short restart", async () => {
    const old = await drafted("OLD");
    await asks(old);
    // Control Rod comes back two days later: the question waited, but nobody was there to answer it.
    const back = Date.now() + 2 * 24 * 3600 * 1000;
    expect(await answerOverdueQuestions(h.db, cfg(), T, back + (T + 60) * 1000, new Map(), new QuestionWatch(back))).toEqual([]);
    expect(await answers(old)).toHaveLength(0);
    expect((await view(old)).question).toBeDefined();
    // An update's restart a minute after the question: that minute does not count toward the wait.
    const restarted = Date.now() + 60_000;
    expect(await answerOverdueQuestions(h.db, cfg(), T, restarted + (T - 30) * 1000, new Map(), new QuestionWatch(restarted))).toEqual([]);
    expect(await answerOverdueQuestions(h.db, cfg(), T, restarted + (T + 1) * 1000, new Map(), new QuestionWatch(restarted))).toEqual([old]);
  });

  it("answers a few questions a pass, never a burst", async () => {
    const ids: string[] = [];
    for (const n of ["B1", "B2", "B3", "B4", "B5"]) {
      const id = await drafted(n);
      await asks(id);
      ids.push(id);
    }
    const first = await answerOverdueQuestions(h.db, cfg(), T, later());
    expect(first).toHaveLength(ANSWERS_PER_PASS);
    const second = await answerOverdueQuestions(h.db, cfg(), T, later());
    expect([...first, ...second].sort()).toEqual([...ids].sort());
  });
});

// Last in this file: the SCRAM it pulls stays in force (earlier cases leave runs running, so no restart).
describe("under SCRAM", () => {
  it("passes over a question SCRAM holds and leaves it open for after the restart", async () => {
    const id = await drafted("HELD");
    await asks(id);
    const pull = await signedAdmin("scram.pull", { scope: "organization", reason: "Question sweep check" });
    expect(pull.statusCode, pull.body).toBe(200);
    expect(await answerOverdueQuestions(h.db, cfg(), T, later())).toEqual([]);
    expect(await answers(id)).toHaveLength(0);
    expect((await view(id)).question).toBeDefined();
  });
});
