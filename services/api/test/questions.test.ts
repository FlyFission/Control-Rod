import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { parseQuestion } from "../src/questions.js";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/** An author asks the owner mid-run, as park and resume (src/questions.ts). */
describe("an agent's question", () => {
  it("is read from QUESTION.json only when it has a question and two to four options", () => {
    const q = (v: unknown) => parseQuestion(Buffer.from(typeof v === "string" ? v : JSON.stringify(v)));
    expect(q({ question: "Which database?", options: [{ label: "Postgres", consequence: "Keeps one engine" }, "SQLite"], recommended: 0, reason: "Already used" }))
      .toEqual({ question: "Which database?", options: [{ label: "Postgres", consequence: "Keeps one engine" }, { label: "SQLite" }], recommended: 0, reason: "Already used" });
    expect(q({ question: "Only one?", options: ["A"] })).toBeNull();
    expect(q({ options: ["A", "B"] })).toBeNull();
    expect(q("not json")).toBeNull();
    expect(q({ question: "x", options: ["A", "B"], recommended: 7 })).toEqual({ question: "x", options: [{ label: "A" }, { label: "B" }] });
    expect(q({ question: "x", options: ["A", "B", "C", "D", "E"] })!.options).toHaveLength(4);
  });
});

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
const SYSTEM_ACTOR = { kind: "system" as const, id: "control-rod" };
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

/** Runs the author and a pre-check with the given outcome. */
async function authorAndCheck(pkg: string, outcome: "pass" | "fail") {
  const author = await claimFor("author", ["fake"], pkg);
  expect(author.run.role).toBe("author");
  await asDaemon(`/runner/runs/${author.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("done") }] });
  const check = await claimFor("pre-check", ["codex"], pkg);
  expect(check.run.role).toBe("pre-check");
  const done = await asDaemon(`/runner/runs/${check.run.id}/complete`, {
    status: "succeeded",
    outputs: [],
    verification: { outcome, findings: outcome === "pass" ? [] : [{ id: "F-001", severity: "major", text: "Missing source" }] },
  });
  expect(done.statusCode, done.body).toBe(200);
}

const view = async (id: string) => (await asOwner("GET", `/packages/${id}`)).json();

describe("park and resume", () => {
  it("sets up a project that runs cards on its own", async () => {
    const r = await signedAdmin("project.create", { name: "Questions", mode: "capital-projects", default_rigor: "standard", lanes: ["internal", "public"], qa_overlays: [] });
    expect(r.statusCode, r.body).toBe(200);
    project = r.json().id;
    expect((await signedAdmin("project.set-signing-policy", { project_id: project, preset: "light" })).statusCode).toBe(200);
  });

  it("parks the card on the question, shows it to the owner, and starts the next run with the answer", async () => {
    const id = await drafted("ASK");
    const first = await claimFor("author", ["fake"], id);
    expect(first.inputs.find((i: Json) => i.name === "BRIEF.md")).toBeTruthy();
    const brief1 = Buffer.from(first.inputs.find((i: Json) => i.name === "BRIEF.md").content_base64, "base64").toString();
    expect(brief1).toContain("If you need the owner to decide");
    // Released by the policy, not by a person: nobody confirmed the plan.
    expect(brief1).not.toContain("The owner confirmed this plan");
    const question = { question: "Metric or imperial units?", options: [{ label: "Metric", consequence: "SI throughout" }, { label: "Imperial", consequence: "US customary" }], recommended: 0, reason: "The site is in Canada" };
    const done = await asDaemon(`/runner/runs/${first.run.id}/complete`, {
      status: "succeeded",
      outputs: [{ name: "QUESTION.json", content_base64: b64(JSON.stringify(question)) }, { name: "draft.md", content_base64: b64("half done") }],
    });
    expect(done.statusCode, done.body).toBe(200);

    // Parked: still in work, no check queued, and the question is on the card and in the Inbox.
    const v = await view(id);
    expect(v.package.status).toBe("in-work");
    expect(v.runs.filter((r: Json) => r.role === "pre-check")).toHaveLength(0);
    expect(v.question).toMatchObject({ run_id: first.run.id, question: "Metric or imperial units?", recommended: 0 });
    const inbox = (await asOwner("GET", "/inbox")).json();
    const item = inbox.items.find((i: Json) => i.package_id === id);
    expect(item).toMatchObject({ kind: "question", risk: { label: "An agent asked you" } });

    // A bad answer is refused; a good one goes on the record and starts the next author run.
    expect((await asOwner("POST", `/packages/${id}/runs/${first.run.id}/answer`, { choice: 5 })).statusCode).toBe(400);
    const ans = await asOwner("POST", `/packages/${id}/runs/${first.run.id}/answer`, { choice: 0, text: "Use mm for drawings" });
    expect(ans.statusCode, ans.body).toBe(201);
    expect((await asOwner("POST", `/packages/${id}/runs/${first.run.id}/answer`, { choice: 1 })).statusCode).toBe(409);
    expect((await view(id)).question).toBeUndefined();

    const second = await claimFor("author", ["fake"], id);
    expect(second.run.round).toBe(first.run.round);
    const brief2 = Buffer.from(second.inputs.find((i: Json) => i.name === "BRIEF.md").content_base64, "base64").toString();
    expect(brief2).toContain("They chose: **Metric**.");
    expect(brief2).toContain("Use mm for drawings");
    expect(second.inputs.some((i: Json) => i.name === "previous/draft.md")).toBe(true);
    expect(second.inputs.some((i: Json) => i.name === "previous/QUESTION.json")).toBe(false);

    // Finished this time: the card moves on to its check as usual.
    await asDaemon(`/runner/runs/${second.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("done in metric") }] });
    const after = await view(id);
    expect(after.package.status).toBe("in-verification");
    expect(after.question).toBeUndefined();
  });

  it("keeps every earlier answer in the brief when the agent asks again", async () => {
    const id = await drafted("TWICE");
    const ask = async (text: string) => {
      const run = await claimFor("author", ["fake"], id);
      const q = { question: text, options: [{ label: "Yes", consequence: "do it" }, { label: "No", consequence: "skip it" }], recommended: 0 };
      expect((await asDaemon(`/runner/runs/${run.run.id}/complete`, { status: "succeeded", outputs: [{ name: "QUESTION.json", content_base64: b64(JSON.stringify(q)) }] })).statusCode).toBe(200);
      return run;
    };
    const a = await ask("Metric units?");
    expect((await asOwner("POST", `/packages/${id}/runs/${a.run.id}/answer`, { choice: 0 })).statusCode).toBe(201);
    const b = await ask("Include a cover page?");
    expect((await asOwner("POST", `/packages/${id}/runs/${b.run.id}/answer`, { choice: 1 })).statusCode).toBe(201);
    const third = await claimFor("author", ["fake"], id);
    const brief = Buffer.from(third.inputs.find((i: Json) => i.name === "BRIEF.md").content_base64, "base64").toString();
    expect(brief).toContain("Your last run stopped to ask: Include a cover page?");
    expect(brief).toContain("They chose: **No**.");
    expect(brief).toContain("- Asked: Metric units? They chose: **Yes**.");
  });

  it("tells the author the plan is settled when a person released the card (three-way communication)", async () => {
    const steps = { release: "click", accept: "auto", return: "click", reject: "click" };
    expect((await signedAdmin("project.set-signing-policy", { project_id: project, steps })).statusCode).toBe(200);
    try {
      const id = await drafted("HEARD");
      expect((await view(id)).package.status).toBe("draft");
      const o = await asOwner("POST", `/packages/${id}/decisions/options`, { kind: "release", package_revision: 0 });
      expect(o.statusCode, o.body).toBe(200);
      const rel = await asOwner("POST", `/packages/${id}/decisions`, { kind: "release", package_revision: 0, assertion: passkey.assert(o.json().options) });
      expect(rel.statusCode, rel.body).toBe(201);
      const run = await claimFor("author", ["fake"], id);
      const brief = Buffer.from(run.inputs.find((i: Json) => i.name === "BRIEF.md").content_base64, "base64").toString();
      expect(brief).toContain("The owner confirmed this plan");
      expect(brief.indexOf("The owner confirmed this plan")).toBeLessThan(brief.indexOf("If you need the owner to decide"));
    } finally {
      expect((await signedAdmin("project.set-signing-policy", { project_id: project, preset: "light" })).statusCode).toBe(200);
    }
  });

  it("treats a QUESTION.json that is not a question as ordinary output", async () => {
    const id = await drafted("NOTQ");
    const run = await claimFor("author", ["fake"], id);
    await asDaemon(`/runner/runs/${run.run.id}/complete`, { status: "succeeded", outputs: [{ name: "QUESTION.json", content_base64: b64("{}") }] });
    expect((await view(id)).package.status).toBe("in-verification");
  });
});
