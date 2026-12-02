import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRESETS, governingPolicy } from "../src/signing-policy.js";
import { createHash } from "node:crypto";
import { digest } from "../src/kernel.js";
import { policySameAgentCheck } from "../src/work.js";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, VirtualAuthenticator, addOwnPasskey, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/** The one signed default policy for the install (change record passkeys-where-they-protect). */
let h: Harness;
let cookie: string;
const passkey = new VirtualAuthenticator();
let plain = "";
let nuclear = "";
let own = "";

beforeAll(async () => {
  h = await startHarness();
  cookie = await signIn(h.app, passkey);
}, 120_000);
afterAll(async () => h?.stop());

type Json = Record<string, any>;
const asOwner = (method: "GET" | "POST", url: string, payload?: unknown) =>
  h.app.inject({ method, url, headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) }, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function signedAdmin(name: string, payload: Json) {
  const o = await asOwner("POST", `/admin/commands/${name}/options`, { payload });
  expect(o.statusCode, o.body).toBe(200);
  return asOwner("POST", `/admin/commands/${name}`, { payload, assertion: passkey.assert(o.json().options) });
}
const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> => {
  const body = await sealDaemonPayload(h.admin, url, withClaim(url, payload as Record<string, unknown>));
  return (await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: body })) as DaemonReply;
};
async function claimIntake() {
  for (let i = 0; i < 10; i++) {
    const r = await asDaemon("/runner/claim", { runtimes: ["fake"], supports_checkouts: true });
    if (r.statusCode === 204) return null;
    const job = r.json();
    claims.set(job.run.id, job.claim.token);
    if (job.run.role === "intake") return job;
  }
  return null;
}
const draftBody = (id: string, project: string, lane = "internal") => ({
  schema_version: "0.1.0", id, revision: 0, title: `Package ${id}`, project, mode: "capital-projects", status: "draft", rigor_mode: "standard",
  data_lane: lane, objective: `Produce ${id}`, deliverables: [{ id: `${id}-D1`, type: "report", format: ["md"] }], design_inputs: [],
  agent_assignment: [{ role: "general-author", agent_baseline: "author", baseline_revision: 0 }], acceptance_criteria: ["The report exists"],
  verification: { method: "agent-pre-check", verifier: "checker", verifier_receives: ["deliverables"], required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false } },
});
/** Captures a request in a project and has intake draft it into one package; returns the package id. */
async function drafted(id: string, project: string, lane = "internal"): Promise<string> {
  expect((await asOwner("POST", "/captures", { lane, text: `[project-id:${project}]\n\nDraft ${id}` })).statusCode).toBe(201);
  const intake = await claimIntake();
  const done = await asDaemon(`/runner/runs/${intake.run.id}/complete`, {
    status: "succeeded", outputs: [{ name: `packages/${id}.json`, content_base64: b64(JSON.stringify(draftBody(id, project, lane))) }],
  });
  expect(done.statusCode, done.body).toBe(200);
  return (await asOwner("GET", "/packages")).json().find((p: { id: string }) => p.id.endsWith(`-${id}`)).id;
}
const view = async (id: string) => (await asOwner("GET", `/packages/${id}`)).json();
const release = async (id: string) => ((await asOwner("GET", `/packages/${id}/actions`)).json() as Json[]).find((a) => a.command === "release")!;

describe("the default signing policy", () => {
  it("makes projects with a press, so none has a policy of its own", async () => {
    for (const [name, mode] of [["Plain", "software"], ["Nuclear", "nuclear-grade"]] as const) {
      const r = await asOwner("POST", "/admin/commands/project.workspace-create", { payload: { name, mode, lane: "internal" } });
      expect(r.statusCode, r.body).toBe(200);
      expect(r.json().signing).toBeUndefined();
      if (name === "Plain") plain = r.json().id; else nuclear = r.json().id;
    }
  });

  it("signs every step until the owner signs a default", async () => {
    const id = await drafted("BEFORE", plain);
    expect((await view(id)).package.status).toBe("draft");
    expect(await release(id)).toMatchObject({ signature: "direct", step_mode: "passkey" });
  });

  it("is set with a passkey and not with a press", async () => {
    const press = await asOwner("POST", "/admin/commands/settings.default-signing-policy", { payload: { preset: "light" } });
    expect(press.statusCode).toBe(403);
    expect(press.json().code).toBe("signature-required");
    const ok = await signedAdmin("settings.default-signing-policy", { preset: "light" });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ version: 1, preset: "light", steps: PRESETS.light });
    const admin = (await asOwner("GET", "/admin")).json();
    expect(admin.default_signing_policy).toMatchObject({ preset: "light", version: 1, steps: PRESETS.light });
    expect(admin.default_signing_policy.assertion).toBeUndefined();
    const changed = await signedAdmin("settings.default-signing-policy", { preset: "balanced" });
    expect(changed.json()).toMatchObject({ version: 2, preset: "balanced" });
    expect((await signedAdmin("settings.default-signing-policy", { preset: "light" })).json()).toMatchObject({ version: 3, preset: "light" });
  });

  it("governs a project with no policy of its own, and records the policy it relied on", async () => {
    const id = await drafted("AFTER", plain);
    const v = await view(id);
    expect(v.package.status).toBe("released");
    const rel = v.decisions.find((d: Json) => d.kind === "release");
    expect(rel.actor).toEqual({ kind: "system", id: expect.stringMatching(/^policy:SP-/) });
    expect(rel.signing_policy).toMatchObject({ preset: "light", version: 3 });
  });

  it("never governs a Nuclear-grade project", async () => {
    const id = await drafted("NUKE", nuclear);
    expect((await view(id)).package.status).toBe("draft");
    expect(await release(id)).toMatchObject({ signature: "direct", step_mode: "passkey" });
  });

  it("yields to a project's own policy", async () => {
    const r = await asOwner("POST", "/admin/commands/project.workspace-create", { payload: { name: "Own", mode: "software", lane: "internal" } });
    own = r.json().id;
    expect((await signedAdmin("project.set-signing-policy", { project_id: own, preset: "everything" })).statusCode).toBe(200);
    const id = await drafted("OWN", own);
    expect((await view(id)).package.status).toBe("draft");
  });

  it("lets a project's own policy beat the install default, and the default never lets an agent check its own vendor's work", async () => {
    const pkgOf = async (id: string) => (await h.admin.query("select id, body from packages where id = $1 order by revision desc limit 1", [id])).rows[0];
    // Default is light (release auto): the default governs a plain project's package, but is not its own policy.
    const viaDefault = await pkgOf(await drafted("SAME1", plain));
    expect(await governingPolicy(h.db, viaDefault)).not.toBeNull();
    expect(await governingPolicy(h.db, viaDefault, { ownOnly: true })).toBeNull();
    expect(await policySameAgentCheck(h.db as never, viaDefault)).toBeNull();
    // A project with its own auto-release policy may.
    const mine = (await asOwner("POST", "/admin/commands/project.workspace-create", { payload: { name: "Own light", mode: "software", lane: "internal" } })).json().id;
    expect((await signedAdmin("project.set-signing-policy", { project_id: mine, preset: "light" })).statusCode).toBe(200);
    const viaOwn = await pkgOf(await drafted("SAME2", mine));
    expect(await policySameAgentCheck(h.db as never, viaOwn)).toMatchObject({ steps: PRESETS.light });
    // Own policy beats a stricter default: the default says "everything", the project's light policy releases.
    expect((await signedAdmin("settings.default-signing-policy", { preset: "everything" })).statusCode).toBe(200);
    expect((await view(await drafted("PREC1", mine))).package.status).toBe("released");
    expect((await view(await drafted("PREC2", plain))).package.status).toBe("draft");
    expect((await signedAdmin("settings.default-signing-policy", { preset: "light" })).statusCode).toBe(200);
  });

  it("gives work above the routine lanes no default policy", async () => {
    const id = await drafted("RESTRICTED", plain, "restricted");
    expect((await view(id)).package.status).toBe("draft");
    expect(await release(id)).toMatchObject({ signature: "direct", step_mode: "passkey" });
  });

  it("keeps each signed version so the row alone reproduces what the passkey signed", async () => {
    // An extra field is part of what is signed, so it must be in the stored payload too.
    const signed = await signedAdmin("settings.default-signing-policy", { preset: "light", note: "signed on purpose" });
    expect(signed.statusCode, signed.body).toBe(200);
    const { id, version } = signed.json();
    const me = (await asOwner("GET", "/admin")).json().me;
    const row = JSON.parse((await h.admin.query("select value from settings where key = $1", [`default_signing_policy:${me.orgId}:${id}:v${version}`])).rows[0].value);
    expect(row).toMatchObject({ command: "settings.default-signing-policy", member: me.memberId, org: me.orgId, request: { preset: "light", note: "signed on purpose" }, policy: { version, preset: "light" }, prior: { version: version - 1 } });
    // The subject, from the row alone: command, member, organization and the exact payload.
    const subject = digest({ command: row.command, member: row.member, org: row.org, payload: row.request });
    expect(subject).toBe(row.policy.subject_digest);
    // And the challenge the passkey answered, from that subject and the recorded nonce.
    const challenge = createHash("sha256").update(`admin|${subject}|${row.policy.challenge_nonce}`).digest("base64url");
    const clientData = JSON.parse(Buffer.from(row.policy.assertion.client_data_json, "base64url").toString());
    expect(clientData.challenge).toBe(challenge);
    const ev = await h.admin.query("select body->'data' as d from events where body->>'type' = 'settings.default-signing-policy-set' order by seq desc limit 1");
    expect(ev.rows[0].d).toMatchObject({ version, subject_digest: subject, credential_id: expect.any(String) });
  });

  it("tells the web which policy governs each project, and whether its signer is still valid", async () => {
    const listed = async () => (await asOwner("GET", "/workspace/projects")).json() as Json[];
    const by = async (id: string) => (await listed()).find((p) => p.id === id)!;
    expect((await by(plain)).effective_signing).toMatchObject({ source: "default", preset: "light", signer_valid: true, steps: PRESETS.light });
    expect((await by(nuclear)).effective_signing).toEqual({ source: "none" });
    expect((await by(own)).effective_signing).toMatchObject({ source: "own", preset: "everything", signer_valid: true });
    // Neither policy covers a lane above the routine ones.
    const secret = (await asOwner("POST", "/admin/commands/project.workspace-create", { payload: { name: "Secret lane", mode: "software", lane: "restricted" } })).json().id;
    expect((await by(secret)).effective_signing).toEqual({ source: "none" });
    // With no default signed, a project with no policy of its own has none.
    const orgId = (await asOwner("GET", "/admin")).json().me.orgId;
    const saved = (await h.admin.query("select value from settings where key = $1", [`default_signing_policy:${orgId}`])).rows[0].value;
    await h.admin.query("delete from settings where key = $1", [`default_signing_policy:${orgId}`]);
    expect((await by(plain)).effective_signing).toEqual({ source: "none" });
    await h.admin.query("insert into settings (key, value) values ($1, $2)", [`default_signing_policy:${orgId}`, saved]);
  });

  it("stops applying once the passkey that signed it is revoked, and says so", async () => {
    const credentials = async () => (await h.db.query<{ id: string }>("select id from credentials order by id")).rows.map((r) => r.id);
    const before = await credentials();
    const spare = new VirtualAuthenticator();
    expect((await addOwnPasskey(h.app, cookie, passkey, spare)).statusCode).toBe(200);
    const spareId = (await credentials()).find((id) => !before.includes(id))!;
    // The owner signs the default with the spare passkey, and drafts go through under it.
    const o = await asOwner("POST", "/admin/commands/settings.default-signing-policy/options", { payload: { preset: "light" } });
    const signedBySpare = await asOwner("POST", "/admin/commands/settings.default-signing-policy", { payload: { preset: "light" }, assertion: spare.assert(o.json().options) });
    expect(signedBySpare.statusCode, signedBySpare.body).toBe(200);
    expect((await view(await drafted("SPARE", plain))).package.status).toBe("released");
    // Revoking that passkey ends the default's reach: the next card waits, the web is told, and the sign-off asks for the passkey.
    const revoked = await signedAdmin("credential.revoke", { credential_id: spareId, reason: "lost" });
    expect(revoked.statusCode, revoked.body).toBe(200);
    const id = await drafted("REVOKED", plain);
    expect((await view(id)).package.status).toBe("draft");
    expect(await release(id)).toMatchObject({ signature: "direct", step_mode: "passkey" });
    const eff = ((await asOwner("GET", "/workspace/projects")).json() as Json[]).find((p) => p.id === plain)!.effective_signing;
    expect(eff).toMatchObject({ source: "default", signer_valid: false });
    // Signing the default again with a current passkey brings it back for the next card; the one that waited needs a manual start.
    expect((await signedAdmin("settings.default-signing-policy", { preset: "light" })).statusCode).toBe(200);
    expect((await view(id)).package.status).toBe("draft");
    expect((await view(await drafted("BACK", plain))).package.status).toBe("released");
  });
});
