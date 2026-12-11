import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { CLI_TOKEN, type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/**
 * Passkeys deferred (services/api/src/passkeys.ts): with CONTROLROD_PASSKEYS unset, a signed-in
 * person's press stands in wherever a passkey was asked for. Who they are, their authority and the
 * version they saw are still checked.
 */
let h: Harness;
let cookie: string;
const passkey = new VirtualAuthenticator();
let project = "";
const before = process.env.CONTROLROD_PASSKEYS;

type Json = Record<string, any>;
const asOwner = (method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: unknown) =>
  h.app.inject({
    method,
    url,
    headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) },
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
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
const actions = async (id: string) => (await asOwner("GET", `/packages/${id}/actions`)).json() as Json[];

/**
 * The whole scenario twice: for an owner who holds a passkey, and for one set up with a name and the
 * setup code through POST /auth/setup, who never holds one. The second must be able to do all the work.
 */
describe.each(["with a passkey", "with no passkey at all"] as const)("passkeys deferred, owner %s", (kind) => {
  beforeAll(async () => {
    delete process.env.CONTROLROD_PASSKEYS;
    project = "";
    h = await startHarness(kind === "with a passkey" ? {} : { setupCode: "AB12-CD34-EF56-7890" });
    if (kind === "with a passkey") cookie = await signIn(h.app, passkey);
    else {
      const r = await h.app.inject({ method: "POST", url: "/auth/setup", headers: { origin: ORIGIN }, payload: { name: "ben", setup_code: "AB12-CD34-EF56-7890" } });
      if (r.statusCode !== 200) throw new Error(`setup failed: ${r.body}`);
      cookie = `cr_session=${r.cookies.find((c) => c.name === "cr_session")!.value}`;
    }
  }, 120_000);
  afterAll(async () => {
    if (before === undefined) delete process.env.CONTROLROD_PASSKEYS;
    else process.env.CONTROLROD_PASSKEYS = before;
    await h?.stop();
  });

  it("says so in the session, and offers every administrative command as a press", async () => {
    expect((await asOwner("GET", "/auth/session")).json()).toMatchObject({ signed_in: true, passkeys: "off" });
    const admin = (await asOwner("GET", "/admin")).json() as Json;
    const offered = (admin.actions ?? []) as Json[];
    expect(offered.length).toBeGreaterThan(0);
    expect(offered.filter((a) => a.signature === "direct")).toEqual([]);
  });

  it("runs a Direct command on a press, and records it as unsigned", async () => {
    const made = await asOwner("POST", "/admin/commands/project.create", { payload: { name: "Pressed", mode: "capital-projects", default_rigor: "standard", lanes: ["internal", "public"], qa_overlays: [] } });
    expect(made.statusCode, made.body).toBe(200);
    project = made.json().id;
    const r = await asOwner("POST", "/admin/commands/project.update", { payload: { project_id: project, name: "Pressed again" } });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().name).toBe("Pressed again");
  });

  it("never takes a press for Material (or Safety) work, which needs an attested hardware key", async () => {
    const id = await drafted("MATERIAL", { grade: "material" });
    // Give the owner the qualification, so only the missing hardware key is left to refuse.
    await h.admin.query(
      `insert into signer_qualifications (body, digest)
       select jsonb_set(jsonb_set(body, '{grades}', coalesce(body->'grades', '[]'::jsonb) || '["material"]'::jsonb), '{version}', to_jsonb(version + 1)), digest || '-material'
         from signer_qualifications q
        where member_id = (select id from members where user_name = 'ben')
          and version = (select max(version) from signer_qualifications where id = q.id)`,
    );
    const release = (await actions(id)).find((a) => a.command === "release")!;
    // Every button on it asks for a signature, so a person who holds a key is never offered a press.
    expect(release).toMatchObject({ allowed: false, reason_code: "hardware-key-required", signature: "direct" });
    const v = await view(id);
    const r = await asOwner("POST", `/packages/${id}/decisions`, { kind: "release", package_revision: 0, expected_subject_digest: v.subject_digest });
    expect(r.statusCode, r.body).toBe(403);
    expect(r.json().code).toBe("hardware-key-required");
    expect((await view(id)).package.status).toBe("draft");
  });

  it("releases a card on a press, bound to the version the person saw", async () => {
    const id = await drafted("PRESSED");
    const release = (await actions(id)).find((a) => a.command === "release")!;
    expect(release).toMatchObject({ signature: "none" });
    const blind = await asOwner("POST", `/packages/${id}/decisions`, { kind: "release", package_revision: 0 });
    expect(blind.statusCode).toBe(400);
    const stale = await asOwner("POST", `/packages/${id}/decisions`, { kind: "release", package_revision: 0, expected_subject_digest: { algorithm: "sha256", value: "0".repeat(64) } });
    expect(stale.statusCode, stale.body).toBe(409);
    const v = await view(id);
    const r = await asOwner("POST", `/packages/${id}/decisions`, { kind: "release", package_revision: 0, expected_subject_digest: v.subject_digest });
    expect(r.statusCode, r.body).toBe(201);
    const after = await view(id);
    expect(after.package.status).not.toBe("draft");
    const d = after.decisions.find((x: Json) => x.kind === "release");
    expect(d.actor).toMatchObject({ kind: "human" });
    expect(d.assertion.signature).toBe("");
    expect(d.signing_policy).toBeUndefined();
  });

  it("still refuses a press from someone who is not signed in", async () => {
    const r = await h.app.inject({ method: "POST", url: "/admin/commands/project.update", headers: { origin: ORIGIN }, payload: { payload: { project_id: project, name: "Nobody" } } });
    expect(r.statusCode).toBe(401);
  });

  it("does first-run setup: seats the agents and picks how to be asked", async () => {
    const put = await asOwner("PUT", "/setup", { seats: [{ runtime: "claude", seated: true }], check_in: "start" });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json()).toMatchObject({ confirmed: true, check_in: "start" });
    const seat = await asOwner("PUT", "/setup/seats/codex", { seated: false });
    expect(seat.statusCode, seat.body).toBe(200);
    expect((await asOwner("GET", "/setup")).json().seats).toEqual(expect.arrayContaining([expect.objectContaining({ runtime: "claude", seated: true })]));
  });

  it("closes a card on a press too, and the log keeps what the person saw", async () => {
    const id = await drafted("CLOSED");
    const v = await view(id);
    const r = await asOwner("POST", `/packages/${id}/decisions`, { kind: "reject", package_revision: 0, reason: "Not needed", expected_subject_digest: v.subject_digest });
    expect(r.statusCode, r.body).toBe(201);
    expect((await view(id)).decisions.find((x: Json) => x.kind === "reject")).toMatchObject({ actor: { kind: "human" } });
  });

  it("signs out and back in through the terminal's link, and keeps working", async () => {
    const out = await asOwner("POST", "/auth/logout");
    expect(out.statusCode).toBe(200);
    expect((await asOwner("GET", "/auth/session")).json()).toMatchObject({ signed_in: false });
    const link = await h.app.inject({ method: "POST", url: "/auth/cli/sign-in-link", headers: { authorization: `Bearer ${CLI_TOKEN}` } });
    expect(link.statusCode, link.body).toBe(200);
    const code = /#signin=([A-Za-z0-9_-]+)$/.exec(link.json().url)![1];
    const back = await h.app.inject({ method: "POST", url: "/auth/sign-in-link", headers: { origin: ORIGIN }, payload: { code } });
    expect(back.statusCode, back.body).toBe(200);
    cookie = `cr_session=${back.cookies.find((c) => c.name === "cr_session")!.value}`;
    expect((await asOwner("GET", "/packages")).statusCode).toBe(200);
    expect((await asOwner("POST", "/admin/commands/project.update", { payload: { project_id: project, name: "Back in" } })).statusCode).toBe(200);
  });

  it.runIf(kind === "with no passkey at all")("did all of it without ever holding a passkey", async () => {
    expect((await h.admin.query("select 1 from credentials")).rowCount).toBe(0);
    expect((await h.admin.query("select 1 from authenticator_credentials")).rowCount).toBe(0);
    expect((await asOwner("GET", "/auth/session")).json()).toMatchObject({ signed_in: true, has_passkey: false });
  });
});
