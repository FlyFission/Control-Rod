import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FACTORY_SUBJECT, effectiveSigning } from "../src/signing-policy.js";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, b64, claims, daemonHeaders, startHarness, withClaim } from "./harness.js";

/**
 * Issue #391: a software project made with one press while passkeys are off has no signed policy, so
 * its routine cards follow the factory Light default and start and finish on their own. Nuclear-grade
 * work still waits, and turning passkeys on ends the default.
 */
let h: Harness;
let cookie = "";
let project = "";
const before = process.env.CONTROLROD_PASSKEYS;
type Json = Record<string, any>;
const asOwner = (method: "GET" | "POST", url: string, payload?: unknown) =>
  h.app.inject({ method, url, headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> => {
  const body = await sealDaemonPayload(h.admin, url, withClaim(url, payload as Record<string, unknown>));
  return (await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: body })) as DaemonReply;
};
async function claimFor(role: string, pkg?: string) {
  for (let i = 0; i < 10; i++) {
    const r = await asDaemon("/runner/claim", { runtimes: ["fake"], supports_checkouts: true });
    if (r.statusCode === 204) return null;
    const job = r.json();
    claims.set(job.run.id, job.claim.token);
    if (job.run.role === role && (pkg === undefined || job.run.package_id === pkg)) return job;
  }
  return null;
}
function draft(id: string) {
  return {
    schema_version: "0.1.0", id, revision: 0, title: `Package ${id}`, project, mode: "software", status: "draft",
    rigor_mode: "standard", data_lane: "internal", objective: `Produce ${id}`,
    deliverables: [{ id: `${id}-D1`, type: "report", format: ["md"] }], design_inputs: [],
    agent_assignment: [{ role: "general-author", agent_baseline: "author", baseline_revision: 0 }],
    acceptance_criteria: ["The report exists"],
    verification: { method: "agent-pre-check", verifier: "checker", verifier_receives: ["deliverables"], required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false } },
  };
}
async function drafted(id: string, tags = ""): Promise<string> {
  expect((await asOwner("POST", "/captures", { lane: "internal", text: `[project-id:${project}]${tags}\n\nDraft ${id}` })).statusCode).toBe(201);
  const intake = await claimFor("intake");
  const done = await asDaemon(`/runner/runs/${intake.run.id}/complete`, { status: "succeeded", outputs: [{ name: `packages/${id}.json`, content_base64: b64(JSON.stringify(draft(id))) }] });
  expect(done.statusCode, done.body).toBe(200);
  return (await asOwner("GET", "/packages")).json().find((p: { id: string }) => p.id.endsWith(`-${id}`)).id;
}
const view = async (id: string) => (await asOwner("GET", `/packages/${id}`)).json();
const effective = async () => ((await asOwner("GET", "/workspace/projects")).json() as Json[]).find((p) => p.id === project)?.effective_signing;

beforeAll(async () => {
  delete process.env.CONTROLROD_PASSKEYS;
  h = await startHarness({ setupCode: "AB12-CD34-EF56-7890" });
  const r = await h.app.inject({ method: "POST", url: "/auth/setup", headers: { origin: ORIGIN }, payload: { name: "ben", setup_code: "AB12-CD34-EF56-7890" } });
  if (r.statusCode !== 200) throw new Error(`setup failed: ${r.body}`);
  cookie = `cr_session=${r.cookies.find((c) => c.name === "cr_session")!.value}`;
}, 120_000);
afterAll(async () => {
  if (before === undefined) delete process.env.CONTROLROD_PASSKEYS;
  else process.env.CONTROLROD_PASSKEYS = before;
  await h?.stop();
});

describe("factory Light default while passkeys are off", () => {
  it("a software project made with one press follows Light", async () => {
    const made = await asOwner("POST", "/admin/commands/project.workspace-create", { payload: { name: "Pressed", mode: "software", lane: "internal" } });
    expect(made.statusCode, made.body).toBe(200);
    project = made.json().id;
    expect(await effective()).toMatchObject({ source: "factory", preset: "light", signer_valid: true });
  });

  it("releases a routine card on its own, recording the factory default as its basis", async () => {
    const id = await drafted("ROUTINE");
    const v = await view(id);
    expect(v.package.status).not.toBe("draft");
    const d = v.decisions.find((x: Json) => x.kind === "release");
    expect(d.actor.kind).toBe("system");
    expect(d.signing_policy).toMatchObject({ preset: "light", signed_by: "ben", subject_digest: FACTORY_SUBJECT });
    expect(await claimFor("author", id)).not.toBeNull();
  });

  it("leaves Nuclear-grade work for a person", async () => {
    const id = await drafted("NUCLEAR", " [mode:nuclear-grade]");
    expect((await view(id)).package.status).toBe("draft");
  });

  it("ends the moment passkeys are turned on", async () => {
    process.env.CONTROLROD_PASSKEYS = "on";
    try {
      const body = (await h.admin.query<{ body: Json }>("select body from projects where id = $1", [project])).rows[0]!.body;
      expect((await effectiveSigning(h.admin, { ...body, id: project }, false)).source).toBe("none");
    } finally {
      delete process.env.CONTROLROD_PASSKEYS;
    }
  });
});

describe("the board's Stop for me toggles, while passkeys are off", () => {
  beforeAll(() => { delete process.env.CONTROLROD_PASSKEYS; });
  it("a press stops new cards before the author starts, and another press lets them run again", async () => {
    const stop = await asOwner("POST", "/admin/commands/project.set-signing-policy", { payload: { project_id: project, steps: { release: "click", accept: "auto", return: "click", reject: "click" } } });
    expect(stop.statusCode, stop.body).toBe(200);
    expect(await effective()).toMatchObject({ source: "own", steps: { release: "click" }, signer_valid: true });
    const held = await drafted("HELD");
    expect((await view(held)).package.status).toBe("draft");

    const go = await asOwner("POST", "/admin/commands/project.set-signing-policy", { payload: { project_id: project, preset: "light" } });
    expect(go.statusCode, go.body).toBe(200);
    // The waiting draft starts when the stop is turned off, as with a signed policy.
    expect((await view(held)).package.status).not.toBe("draft");
    const ev = await h.admin.query<{ d: Json }>("select body->'data' as d from events where body->>'type' = 'project.signing-policy-set' and body->>'subject' = $1 order by seq desc limit 1", [project]);
    expect(ev.rows[0]!.d).toMatchObject({ pressed: true, preset: "light" });
  });

  it("a pressed choice stops counting once passkeys are on", async () => {
    process.env.CONTROLROD_PASSKEYS = "on";
    try {
      const body = (await h.admin.query<{ body: Json }>("select body from projects where id = $1", [project])).rows[0]!.body;
      expect(await effectiveSigning(h.admin, { ...body, id: project }, false)).toMatchObject({ source: "own", signer_valid: false });
    } finally {
      delete process.env.CONTROLROD_PASSKEYS;
    }
  });
});
