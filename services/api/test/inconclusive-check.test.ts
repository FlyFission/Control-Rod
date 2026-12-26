import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/**
 * An inconclusive pre-check does not queue another author run. The checker could not tell, and
 * another author round cannot change that, so the card waits for the person. A fail still goes
 * back to the author.
 */
let h: Harness;
let cookie: string;
const passkey = new VirtualAuthenticator();

beforeAll(async () => {
  h = await startHarness();
  cookie = await signIn(h.app, passkey);
}, 120_000);
afterAll(async () => h?.stop());

type Method = "GET" | "POST" | "PUT";
const asOwner = (method: Method, url: string, payload?: unknown) =>
  h.app.inject({
    method,
    url,
    headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) },
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> => {
  const body = await sealDaemonPayload(h.admin, url, withClaim(url, payload as Record<string, unknown>));
  return await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: body }) as DaemonReply;
};

interface Job {
  run: { id: string; role: string; package_id: string; round: number; generation?: number; agent_baseline: string; runtime: { provider: string; model: string } };
  claim: { token: string };
}

async function claim(runtimes = ["fake"]): Promise<Job | null> {
  const r = await asDaemon("/runner/claim", { runtimes });
  if (r.statusCode === 204) return null;
  const job = r.json() as Job;
  claims.set(job.run.id, job.claim.token);
  return job;
}

function draft(id: string) {
  return {
    schema_version: "0.1.0",
    id,
    revision: 0,
    title: `Package ${id}`,
    project: "PRJ-TEST",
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
  };
}

async function decide(id: string, kind: string, revision: number, reason?: string) {
  const o = await asOwner("POST", `/packages/${id}/decisions/options`, { kind, package_revision: revision });
  expect(o.statusCode, o.body).toBe(200);
  const assertion = passkey.assert(o.json().options);
  return asOwner("POST", `/packages/${id}/decisions`, { kind, package_revision: revision, ...(reason ? { reason } : {}), assertion });
}

async function releasedPackage(key: string): Promise<string> {
  const c = await asOwner("POST", "/captures", { lane: "internal", text: `Make ${key}` });
  expect(c.statusCode, c.body).toBe(201);
  const job = await claim();
  if (!job || job.run.role !== "intake") throw new Error(`expected intake, got ${job?.run.role ?? "nothing"}`);
  const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, {
    status: "succeeded",
    outputs: [{ name: "package.json", content_base64: b64(JSON.stringify(draft(key))) }],
  });
  expect(r.statusCode, r.body).toBeLessThan(300);
  const pkgs = (await asOwner("GET", "/packages")).json() as { id: string }[];
  const id = pkgs.find((p) => p.id.endsWith(`-${key}`))?.id;
  if (!id) throw new Error("package not drafted");
  expect((await decide(id, "release", 0)).statusCode).toBe(201);
  return id;
}

async function claimRole(id: string, role: string, runtimes: string[]): Promise<Job> {
  const job = await claim(runtimes);
  if (!job || job.run.package_id !== id || job.run.role !== role) {
    throw new Error(`expected ${role} on ${id}, got ${job ? `${job.run.role} on ${job.run.package_id}` : "nothing"}`);
  }
  return job;
}

function trace(job: Job, reported: string) {
  const at = new Date().toISOString();
  return {
    schema_version: "0.1.0",
    run_id: job.run.id,
    package_id: job.run.package_id,
    package_revision: 0,
    agent_baseline: job.run.agent_baseline,
    baseline_revision: 0,
    tool: { name: "fake", version: "test" },
    inputs: [],
    outputs: [],
    started_at: at,
    finished_at: at,
    reported_model: reported,
  };
}

const report = (text: string) => ({ name: "report.md", content_base64: b64(text) });

async function author(id: string, text: string) {
  const job = await claimRole(id, "author", ["fake"]);
  const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "succeeded", outputs: [report(text)] });
  expect(r.statusCode, r.body).toBeLessThan(300);
  return job;
}

async function check(id: string, payload: Record<string, unknown>, reported = "codex-test-model") {
  const job = await claimRole(id, "pre-check", ["codex"]);
  const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, { ...payload, trace: trace(job, reported) });
  expect(r.statusCode, r.body).toBeLessThan(300);
  return job;
}

async function attempts(id: string) {
  const r = await asOwner("GET", `/packages/${id}/checker-attempts`);
  expect(r.statusCode, r.body).toBe(200);
  return r.json() as {
    id: string;
    run_id?: string;
    outcome: string;
    counts_as: string;
    checker_runtime: string;
    reported_model?: string;
    seq?: number;
    deliverable_digest?: { value: string };
    digest_unknown?: boolean;
    started_at: string;
    finished_at: string;
    evidence: string;
    recheck_override?: { by: string; reason: string };
  }[];
}

async function signOverride(id: string, reason: string) {
  const o = await asOwner("POST", `/packages/${id}/recheck-overrides/options`, { reason });
  expect(o.statusCode, o.body).toBe(200);
  const assertion = passkey.assert(o.json().options);
  const r = await asOwner("POST", `/packages/${id}/recheck-overrides`, { reason, assertion });
  expect(r.statusCode, r.body).toBe(200);
  return { options: o.json(), recorded: r.json() };
}

/** Completes whatever is still queued so the next test's intake is the next claim. */
async function settleOpenRuns() {
  for (let i = 0; i < 8; i++) {
    const job = await claim(["fake", "codex"]);
    if (!job) return;
    const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "failed", error: "settled by the test", outputs: [] });
    expect(r.statusCode, r.body).toBeLessThan(300);
  }
}


const INCONCLUSIVE = { status: "succeeded", outputs: [], verification: { outcome: "inconclusive", findings: [{ id: "F-001", severity: "info", text: "The criterion needs the repository, which the checker does not have" }] } };
const FAIL = { status: "succeeded", outputs: [], verification: { outcome: "fail", findings: [{ id: "F-001", severity: "major", text: "The report is short" }] } };

async function disputeOf(id: string) {
  const items = (await asOwner("GET", "/office")).json() as { kind: string; package_id: string; detail: string }[];
  return items.find((i) => i.kind === "dispute" && i.package_id === id);
}

describe("an inconclusive pre-check", () => {
  afterEach(async () => {
    await settleOpenRuns();
  });

  it("queues no author run, stays in verification and waits on the person", async () => {
    const id = await releasedPackage("INCON");
    await author(id, "version one");
    await check(id, INCONCLUSIVE);
    expect(await claim(["fake", "codex"])).toBeNull();
    const view = (await asOwner("GET", `/packages/${id}`)).json();
    expect(view.package.status).toBe("in-verification");
    expect(view.pre_check.outcome).toBe("inconclusive");
    expect((view.runs as { role: string }[]).filter((r) => r.role === "author")).toHaveLength(1);
    const dispute = await disputeOf(id);
    expect(dispute?.detail).toContain("The checker could not confirm this work.");
    expect(dispute?.detail).toContain("needs the repository");
    const actions = (await asOwner("GET", `/packages/${id}/actions`)).json() as { command: string; allowed: boolean }[];
    for (const command of ["accept-with-findings", "return", "reject"]) expect(actions.find((a) => a.command === command)?.allowed, command).toBe(true);
    expect(actions.find((a) => a.command === "accept")?.allowed).toBe(false);
  });

  it("goes back to the author after a fail, as before", async () => {
    const id = await releasedPackage("FAILED");
    await author(id, "version one");
    await check(id, FAIL);
    const next = await claimRole(id, "author", ["fake"]);
    expect(next.run.round).toBe(2);
    expect((await asOwner("GET", `/packages/${id}`)).json().package.status).toBe("in-work");
  });

  it("lets the person send it back, and the author runs again on the new draft once released", async () => {
    const id = await releasedPackage("SENTBACK");
    await author(id, "version one");
    await check(id, INCONCLUSIVE);
    const returned = await decide(id, "return", 0, "The criteria asked for repository checks the checker cannot make");
    expect(returned.statusCode, returned.body).toBe(201);
    const view = (await asOwner("GET", `/packages/${id}`)).json();
    expect(view.package).toMatchObject({ status: "draft", revision: 1 });
    expect((await decide(id, "release", 1)).statusCode).toBe(201);
    const again = await claimRole(id, "author", ["fake"]);
    expect(again.run.round).toBe(1);
  });

  it("lets the person check again, and the card stops waiting on them while that check is queued", async () => {
    const id = await releasedPackage("AGAIN");
    await author(id, "version one");
    await check(id, INCONCLUSIVE);
    expect(await disputeOf(id)).toBeDefined();
    const again = await asOwner("POST", `/packages/${id}/checks`);
    expect(again.statusCode, again.body).toBe(201);
    expect(await disputeOf(id)).toBeUndefined();
  });

  it("lets the person accept with findings", async () => {
    const id = await releasedPackage("ACCEPTF");
    await author(id, "version one");
    await check(id, INCONCLUSIVE);
    const accepted = await decide(id, "accept-with-findings", 0, "I read the report myself");
    expect(accepted.statusCode, accepted.body).toBe(201);
    expect((await asOwner("GET", `/packages/${id}`)).json().package.status).toBe("accepted");
  });
});
