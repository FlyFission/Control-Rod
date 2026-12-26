import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type DriverContext, makeDriver } from "./dependency-driver.js";
import { type Harness, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness } from "./harness.js";

/**
 * Issue 126, demonstration: one project of three packages run with dependency awareness and human
 * checkpoints, through the API's real routes. A is a survey, B is a scope of work that depends on A,
 * and C is a separate package that depends on nothing.
 *
 * Real routes: the capture, the intake run's drafts, the daemon's claim, log and complete calls, the
 * pre-check run, the passkey-signed release and accept decisions, and the reads that show state.
 * Stubbed: the passkey is the test harness's virtual authenticator, and the "fake" and "codex"
 * runtimes are made-up names, so no model runs: the test supplies each run's output and each check's
 * outcome in the daemon's completion calls.
 *
 * What the system allows, and what this test says in so many words: B may be released (authorised)
 * before A is accepted, but B's author run is not handed to a daemon until A is accepted.
 *
 * The tests run in order and share state. Do not run one on its own or reorder them.
 */
let h: Harness;
const passkey = new VirtualAuthenticator();
const ctx = {} as DriverContext;
const { asOwner, asDaemon, decide, tryDecide, status, runs, figure } = makeDriver(ctx, passkey);

beforeAll(async () => {
  h = await startHarness();
  ctx.h = h;
  ctx.cookie = await signIn(h.app, passkey);
}, 120_000);
afterAll(async () => h?.stop());

// Intake gives each draft an ID made from the capture's, so the real IDs are read back after intake.
// A is the survey, B the scope of work that depends on it, C the safety note.
let A = "";
let B = "";
let C = "";

const draft = (id: string, extra: object = {}) => ({
  schema_version: "0.1.0",
  id,
  revision: 0,
  title: `Package ${id}`,
  project: "PRJ-DEMO",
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
});

/** The daemon claims one job. The author runtime is "fake"; the checker runs on a different one, "codex". */
async function claim(runtimes = ["fake"]) {
  const r = await asDaemon("/runner/claim", { runtimes });
  if (r.statusCode === 204) return null;
  const job = r.json();
  claims.set(job.run.id, job.claim.token);
  return job as { run: { id: string; package_id: string; role: string; round: number } };
}
/** The author run for a package is handed out and completes. */
async function authorRun(id: string) {
  const job = await claim();
  expect(job?.run).toMatchObject({ package_id: id, role: "author" });
  const done = await asDaemon(`/runner/runs/${job!.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64(`# ${id}`) }] });
  expect(done.statusCode, done.body).toBe(200);
}
/** The pre-check run for a package is handed out to the checker's runtime and passes. */
async function passingCheck(id: string) {
  const check = await claim(["codex"]);
  expect(check?.run).toMatchObject({ package_id: id, role: "pre-check" });
  const passed = await asDaemon(`/runner/runs/${check!.run.id}/complete`, { status: "succeeded", outputs: [], verification: { outcome: "pass", findings: [] } });
  expect(passed.statusCode, passed.body).toBe(200);
}
const view = async (id: string) => (await asOwner("GET", `/packages/${id}`)).json();
const office = async () => ((await asOwner("GET", "/office")).json() as { package_id: string; kind: string }[]);
/** The signed decisions the API shows for a package, from GET /packages/:id: kind, who signed, and which revision. */
const decisions = async (id: string) =>
  ((await view(id)).decisions as { kind: string; actor: { kind: string; id: string }; package_revision: number; assertion?: { credential_id: string; signature: string }; signing_policy?: unknown }[]);
const kinds = async (id: string) => (await decisions(id)).map((d) => d.kind).sort();
/** A person's decision that the package's state does not allow is refused with 409 and the given code, and the package does not change. */
async function expectRefused(id: string, kind: "release" | "accept", code = "wrong-state") {
  const before = { status: await status(id), decisions: await kinds(id), runs: await runs(id) };
  const r = await tryDecide(id, kind);
  expect(r.statusCode, r.body).toBe(409);
  expect(r.json().code).toBe(code);
  expect({ status: await status(id), decisions: await kinds(id), runs: await runs(id) }).toEqual(before);
}

describe("a project of three packages, one dependent, with a person at each checkpoint", () => {
  it("proposes all three: drafted by the intake run, not released, and no work starts", async () => {
    const capture = await asOwner("POST", "/captures", { lane: "internal", text: "Survey the pump, write the scope of work from it, and separately write the safety note." });
    expect(capture.statusCode, capture.body).toBe(201);
    const job = await claim();
    expect(job?.run.role).toBe("intake");
    const packages = [
      draft("SURVEY"),
      draft("SOW", { design_inputs: [{ doc: "SURVEY", revision: "0", use: "survey data" }], depends_on: [{ package_id: "SURVEY", reason: "needs the accepted survey" }] }),
      draft("NOTE"),
    ];
    const done = await asDaemon(`/runner/runs/${job!.run.id}/complete`, {
      status: "succeeded",
      outputs: packages.map((p) => ({ name: `packages/${p.id}.json`, content_base64: b64(JSON.stringify(p)) })),
    });
    expect(done.statusCode, done.body).toBe(200);

    const ids = ((await asOwner("GET", "/packages")).json() as { id: string }[]).map((p) => p.id);
    const named = (suffix: string) => ids.find((id) => id.endsWith(`-${suffix}`)) ?? "";
    A = named("SURVEY");
    B = named("SOW");
    C = named("NOTE");
    expect([A, B, C].every(Boolean)).toBe(true);

    // Proposed: the package is a draft, no author run exists, and the only thing the office asks is a release.
    for (const id of [A, B, C]) {
      expect(await status(id)).toBe("draft");
      expect(await runs(id)).toEqual([]);
      expect((await view(id)).package.status).toBe("draft");
    }
    expect((await view(B)).package.depends_on).toEqual([{ package_id: A, reason: "needs the accepted survey" }]);
    // The whole office list: three releases and nothing else is asked of a person.
    expect((await office()).map((i) => `${i.kind} ${i.package_id}`).sort()).toEqual([A, B, C].map((id) => `release ${id}`).sort());
    // Checkpoint: a person cannot accept work that has not been done.
    await expectRefused(A, "accept");
    // Checkpoint 1: nothing is released, so a daemon with every runtime is handed nothing.
    expect(await claim(["fake", "codex"])).toBeNull();
  });

  it("lets B be released before A is accepted, but does not hand B's author run to a daemon", async () => {
    // Authorised: a person signs the release. A is still only proposed, so B is authorised while its dependency is not.
    for (const id of [B, C]) {
      const r = await decide(id, "release");
      expect(r.statusCode, r.body).toBe(201);
      expect(await status(id)).toBe("released");
    }
    expect(await status(A)).toBe("draft");
    expect(await kinds(B)).toEqual(["release"]);
    // Checkpoint: a person cannot accept work that has not run, or release what is already released.
    await expectRefused(B, "accept");
    await expectRefused(B, "release");
    expect(await runs(B)).toEqual([expect.objectContaining({ role: "author", status: "queued" })]);

    // B was released first, so it is first in the queue, and the daemon is still handed C: B's run is skipped, not blocked for others.
    const first = await claim();
    expect(first?.run).toMatchObject({ package_id: C, role: "author" });
    expect(await claim()).toBeNull();
    expect(await status(B)).toBe("released");
    expect((await runs(B))[0]).toMatchObject({ role: "author", status: "queued" });
    // The API's answer for B reads "released" and "queued" like any runnable package: only the figures say it waits for A.
    expect(await figure(B)).toMatchObject({ state: "waiting", cause: `Author run waits for ${A} to be accepted`, cause_key: `deps:author:${A}` });
    expect((await view(B)).package.status).toBe("released");

    // C needs no one: its run completes and is checked.
    const done = await asDaemon(`/runner/runs/${first!.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64(`# ${C}`) }] });
    expect(done.statusCode, done.body).toBe(200);
    const check = await claim(["codex"]);
    expect(check?.run).toMatchObject({ package_id: C, role: "pre-check" });
    const passed = await asDaemon(`/runner/runs/${check!.run.id}/complete`, { status: "succeeded", outputs: [], verification: { outcome: "pass", findings: [] } });
    expect(passed.statusCode, passed.body).toBe(200);
  });

  it("stops a checked package at the person: C has passed its check, is not accepted and has no further run, until someone accepts", async () => {
    // Checked but not verified: the pre-check passed, and the package waits in verification for a person.
    expect(await status(C)).toBe("in-verification");
    expect((await view(C)).pre_check.outcome).toBe("pass");
    expect(await kinds(C)).toEqual(["release"]);
    expect((await office()).find((i) => i.package_id === C)?.kind).toBe("accept");
    expect(await claim(["fake", "codex"])).toBeNull();
    expect(await status(C)).toBe("in-verification");

    // The daemon cannot decide.
    const byDaemon = await ctx.h.app.inject({ method: "POST", url: `/packages/${C}/decisions`, headers: daemonHeaders, payload: { kind: "accept", package_revision: 0 } });
    expect(byDaemon.statusCode).toBe(403);
    expect(await status(C)).toBe("in-verification");

    // A person signs the accept: C is now verified (checked and accepted).
    const accepted = await decide(C, "accept");
    expect(accepted.statusCode, accepted.body).toBe(201);
    expect(await status(C)).toBe("accepted");
    expect(await decisions(C)).toContainEqual(expect.objectContaining({ kind: "accept", package_revision: 0, actor: expect.objectContaining({ kind: "human" }), assertion: expect.objectContaining({ credential_id: expect.stringMatching(/.+/), signature: expect.stringMatching(/.+/) }) }));
    expect(await kinds(C)).toEqual(["accept", "release"]);
  });

  it("starts A only when a person releases it, and holds B while A waits to be accepted", async () => {
    // The three states, side by side in the API's answer for the list of packages:
    // A is proposed (draft, no decision), B is authorised (released, a signed release), C is verified (accepted, a signed accept).
    const list = (await asOwner("GET", "/packages")).json() as { id: string; status: string }[];
    expect([A, B, C].map((id) => list.find((p) => p.id === id)?.status)).toEqual(["draft", "released", "accepted"]);
    expect(await kinds(A)).toEqual([]);
    expect(await kinds(B)).toEqual(["release"]);
    expect(await kinds(C)).toEqual(["accept", "release"]);

    // A is still proposed: nothing runs for it, and B is still held.
    expect(await claim(["fake", "codex"])).toBeNull();
    expect(await runs(A)).toEqual([]);

    const released = await decide(A, "release");
    expect(released.statusCode, released.body).toBe(201);
    expect(await status(A)).toBe("released");

    // B is ahead of A in the queue, yet the daemon is handed A: B is still skipped.
    await authorRun(A);
    // Checkpoint: the author run is done but the check has not passed, so a person cannot accept yet.
    expect(await status(A)).toBe("in-verification");
    expect((await view(A)).pre_check).toBeFalsy();
    await expectRefused(A, "accept", "missing-pre-check");
    await expectRefused(A, "release");
    await passingCheck(A);
    // Checkpoint: A is checked and in verification, not accepted. B stays held.
    expect(await status(A)).toBe("in-verification");
    expect((await view(A)).pre_check.outcome).toBe("pass");
    expect(await claim(["fake", "codex"])).toBeNull();
    expect(await status(B)).toBe("released");
    expect(await figure(B)).toMatchObject({ state: "waiting", cause_key: `deps:author:${A}` });
  });

  it("hands B's author run to a daemon only after a person accepts A", async () => {
    const accepted = await decide(A, "accept");
    expect(accepted.statusCode, accepted.body).toBe(201);
    expect(await status(A)).toBe("accepted");
    // Accepting A did not start B by itself: B waits for a daemon to claim it, and now it can.
    expect(await status(B)).toBe("released");
    expect(await figure(B)).toMatchObject({ cause: "Author run queued for a runtime", cause_key: "queue:author" });

    const handed = await asDaemon("/runner/claim", { runtimes: ["fake"] });
    expect(handed.statusCode, handed.body).toBe(200);
    const job = handed.json();
    claims.set(job.run.id, job.claim.token);
    expect(job.run).toMatchObject({ package_id: B, role: "author" });
    expect(await status(B)).toBe("in-work");
    // B is given A's accepted output as an input, the point of waiting for it.
    expect(job.inputs.map((i: { name: string }) => i.name)).toContain(`deps/${A}/report.md`);
  });

  it("stops B at its own check and person, and ends with all three packages accepted, each by a signed release and a signed accept", async () => {
    const run = (await runs(B)).find((r) => r.role === "author")!;
    const done = await asDaemon(`/runner/runs/${run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64(`# ${B}`) }] });
    expect(done.statusCode, done.body).toBe(200);
    const check = await claim(["codex"]);
    expect(check?.run).toMatchObject({ package_id: B, role: "pre-check" });
    const checked = await asDaemon(`/runner/runs/${check!.run.id}/complete`, { status: "succeeded", outputs: [], verification: { outcome: "pass", findings: [] } });
    expect(checked.statusCode, checked.body).toBe(200);
    expect(await status(B)).toBe("in-verification");
    expect(await claim(["fake", "codex"])).toBeNull();

    const accepted = await decide(B, "accept");
    expect(accepted.statusCode, accepted.body).toBe(201);
    for (const id of [A, B, C]) {
      expect((await view(id)).package.status).toBe("accepted");
      expect(await kinds(id)).toEqual(["accept", "release"]);
      // No signing policy is set in this test, so a person signed every decision: a human actor, a real
      // passkey assertion, and no signing_policy reference (a decision made under a policy carries one).
      for (const d of await decisions(id)) {
        expect(d.actor.kind).toBe("human");
        expect(d.assertion?.credential_id).toMatch(/.+/);
        expect(d.signing_policy).toBeUndefined();
      }
    }
  });
});
