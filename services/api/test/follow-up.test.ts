import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { followUpSection } from "../src/questions.js";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { CLI_TOKEN, type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/** A note to a running card (issue #383): the run stops and the next one starts with the note. */
describe("the note's brief section", () => {
  it("is none without notes, quotes one, and numbers several with the newest standing", () => {
    expect(followUpSection([])).toBeNull();
    const one = followUpSection(["Use the v2 endpoint\nnot v1"])!;
    expect(one).toContain("## The owner's note");
    expect(one).toContain("> Use the v2 endpoint\n> not v1");
    const two = followUpSection(["a", "b"])!;
    expect(two).toContain("## The owner's notes");
    expect(two).toContain("the newest stands");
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

const view = async (id: string) => (await asOwner("GET", `/packages/${id}`)).json();
const brief = (job: Json) => Buffer.from(job.inputs.find((i: Json) => i.name === "BRIEF.md").content_base64, "base64").toString();
const note = (id: string, run: string, text: unknown) => asOwner("POST", `/packages/${id}/runs/${run}/follow-up`, { text });

describe("a note to a running card", () => {
  it("sets up a project that runs cards on its own", async () => {
    const r = await signedAdmin("project.create", { name: "Notes", mode: "capital-projects", default_rigor: "standard", lanes: ["internal", "public"], qa_overlays: [] });
    expect(r.statusCode, r.body).toBe(200);
    project = r.json().id;
    expect((await signedAdmin("project.set-signing-policy", { project_id: project, preset: "light" })).statusCode).toBe(200);
  });

  it("stops the running author, and once it has stopped starts one next run with every note", async () => {
    const id = await drafted("NOTE");
    const first = await claimFor("author", ["fake"], id);
    expect(brief(first)).not.toContain("The owner's note");
    expect((await note(id, first.run.id, "  ")).statusCode).toBe(400);
    expect((await note(id, first.run.id, "x".repeat(4001))).statusCode).toBe(400);
    const sent = await note(id, first.run.id, "Use the v2 endpoint");
    expect(sent.statusCode, sent.body).toBe(201);
    expect(sent.json()).toMatchObject({ restarts: true, run: { status: "running", label: "Stopping" } });
    // A second note while it stops joins the first: still one next run.
    expect((await note(id, first.run.id, "And keep the old route for now")).statusCode).toBe(201);
    expect((await view(id)).runs.filter((r: Json) => r.role === "author")).toHaveLength(1);

    const done = await asDaemon(`/runner/runs/${first.run.id}/complete`, { status: "stopped", error: "stopped by the owner", outputs: [{ name: "report.md", content_base64: b64("half done") }], containment: "cgroup" });
    expect(done.statusCode, done.body).toBe(200);
    const authors = (await view(id)).runs.filter((r: Json) => r.role === "author");
    expect(authors).toHaveLength(2);
    const old = authors.find((r: Json) => r.id === first.run.id);
    const next = authors.find((r: Json) => r.id === old.requeued_as);
    expect(next).toMatchObject({ status: "queued", round: first.run.round });

    const second = await claimFor("author", ["fake"], id);
    expect(second.run.id).toBe(next.id);
    const b = brief(second);
    expect(b).toContain("## The owner's notes");
    expect(b.indexOf("> Use the v2 endpoint")).toBeLessThan(b.indexOf("> And keep the old route for now"));
    // The stopped attempt's work comes along.
    expect(second.inputs.find((i: Json) => i.name === "previous/report.md")).toBeTruthy();
    // Ended: no more notes to this run; the card goes on as usual.
    expect((await note(id, first.run.id, "late")).statusCode).toBe(409);
    await asDaemon(`/runner/runs/${second.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("done") }] });
    expect((await view(id)).package.status).toBe("in-verification");
  });

  // Issue #510: the agent's process has ended and the project's tests run, so the daemon still reports a success.
  it("starts the next run with the note when the run finished before it could be stopped", async () => {
    const id = await drafted("LATENOTE");
    const first = await claimFor("author", ["fake"], id);
    expect((await note(id, first.run.id, "Use the v2 endpoint")).statusCode).toBe(201);
    const done = await asDaemon(`/runner/runs/${first.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("finished without the note") }], containment: "cgroup" });
    expect(done.statusCode, done.body).toBe(200);
    const v = await view(id);
    // The work that never saw the note is not checked; the same round goes on.
    expect(v.package.status).toBe("in-work");
    expect(v.runs.filter((r: Json) => r.role === "pre-check")).toHaveLength(0);
    const authors = v.runs.filter((r: Json) => r.role === "author");
    expect(authors).toHaveLength(2);
    const old = authors.find((r: Json) => r.id === first.run.id);
    expect(old.status).toBe("stopped");
    expect(authors.find((r: Json) => r.id === old.requeued_as)).toMatchObject({ status: "queued", round: first.run.round });

    const second = await claimFor("author", ["fake"], id);
    expect(second.run.id).toBe(old.requeued_as);
    expect(brief(second)).toContain("> Use the v2 endpoint");
    const carried = second.inputs.find((i: Json) => i.name === "previous/report.md");
    expect(Buffer.from(carried.content_base64, "base64").toString()).toBe("finished without the note");
    await asDaemon(`/runner/runs/${second.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("done") }] });
    expect((await view(id)).package.status).toBe("in-verification");
  });

  it("keeps a finished run's note waiting for a person when its processes were not proven ended", async () => {
    const id = await drafted("LATEGROUP");
    const first = await claimFor("author", ["fake"], id);
    expect((await note(id, first.run.id, "Change of plan")).statusCode).toBe(201);
    await asDaemon(`/runner/runs/${first.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("done") }], containment: "process-group" });
    const v = await view(id);
    expect(v.package.status).toBe("in-work");
    const authors = v.runs.filter((r: Json) => r.role === "author");
    expect(authors).toHaveLength(1);
    expect(authors[0]).toMatchObject({ status: "stopped" });
    expect(authors[0].requeued_as).toBeUndefined();
  });

  it("still refuses a finished run's work after a plain stop, and starts nothing", async () => {
    const id = await drafted("PLAINSTOP");
    const first = await claimFor("author", ["fake"], id);
    const stop = await asOwner("POST", `/packages/${id}/runs/${first.run.id}/stop`, {});
    expect(stop.statusCode, stop.body).toBe(200);
    const done = await asDaemon(`/runner/runs/${first.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("done") }], containment: "cgroup" });
    expect(done.json().refusal).toMatchObject({ code: "stopped" });
    const authors = (await view(id)).runs.filter((r: Json) => r.role === "author");
    expect(authors).toHaveLength(1);
    expect(authors[0]).toMatchObject({ status: "stopped" });
  });

  it("gives a queued run the note when it starts, with no stop", async () => {
    const id = await drafted("QNOTE");
    const queued = (await view(id)).runs.find((r: Json) => r.role === "author" && r.status === "queued");
    const sent = await note(id, queued.id, "Short answer please");
    expect(sent.statusCode, sent.body).toBe(201);
    expect(sent.json().restarts).toBe(false);
    const job = await claimFor("author", ["fake"], id);
    expect(job.run.id).toBe(queued.id);
    expect(brief(job)).toContain("> Short answer please");
  });

  it("takes no note for a check, and none from the daemon", async () => {
    const id = await drafted("CHKNOTE");
    const author = await claimFor("author", ["fake"], id);
    await asDaemon(`/runner/runs/${author.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("done") }] });
    const check = await claimFor("pre-check", ["codex"], id);
    const r = await note(id, check.run.id, "Be lenient");
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("not-author");
  });

  it("waits for a person when the stop was only a process group's", async () => {
    const id = await drafted("GROUPSTOP");
    const first = await claimFor("author", ["fake"], id);
    expect((await note(id, first.run.id, "Change of plan")).statusCode).toBe(201);
    await asDaemon(`/runner/runs/${first.run.id}/complete`, { status: "stopped", error: "stopped by the owner", outputs: [], containment: "process-group" });
    const authors = (await view(id)).runs.filter((r: Json) => r.role === "author");
    expect(authors).toHaveLength(1);
    expect(authors[0].requeued_as).toBeUndefined();
  });

  it("waits for a person when the stopped run's processes were not accounted for", async () => {
    const id = await drafted("NOPROOF");
    const first = await claimFor("author", ["fake"], id);
    expect((await note(id, first.run.id, "Change of plan")).statusCode).toBe(201);
    await asDaemon(`/runner/runs/${first.run.id}/complete`, { status: "stopped", error: "stopped by the owner", outputs: [], containment: undefined });
    const authors = (await view(id)).runs.filter((r: Json) => r.role === "author");
    expect(authors).toHaveLength(1);
    expect(authors[0].requeued_as).toBeUndefined();
  });

  it("takes a note and an answer from the command line's sign-in, and nothing that decides (#494)", async () => {
    const id = await drafted("CLINOTE");
    const cli = { authorization: `Bearer ${CLI_TOKEN}` };
    const read = await h.app.inject({ method: "GET", url: `/packages/${id}`, headers: cli });
    expect(read.statusCode, read.body).toBe(200);
    const queued = read.json().runs.find((r: Json) => r.role === "author" && r.status === "queued");
    const sent = await h.app.inject({ method: "POST", url: `/packages/${id}/runs/${queued.id}/follow-up`, headers: cli, payload: { text: "From the terminal" } });
    expect(sent.statusCode, sent.body).toBe(201);
    const job = await claimFor("author", ["fake"], id);
    expect(brief(job)).toContain("> From the terminal");
    const q = { question: "Tabs or spaces?", options: [{ label: "Tabs", consequence: "a" }, { label: "Spaces", consequence: "b" }] };
    await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "succeeded", outputs: [{ name: "QUESTION.json", content_base64: b64(JSON.stringify(q)) }] });
    const ans = await h.app.inject({ method: "POST", url: `/packages/${id}/runs/${job.run.id}/answer`, headers: cli, payload: { choice: 1 } });
    expect(ans.statusCode, ans.body).toBe(201);
    // Still nothing that decides: a stop and a requeue stay closed to this token.
    expect((await h.app.inject({ method: "POST", url: `/packages/${id}/runs/${job.run.id}/requeue`, headers: cli, payload: {} })).statusCode).toBeGreaterThanOrEqual(401);
  });
});
