import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/**
 * The daemon runs the project's tests after an author run in a checkout (issue #469, change record
 * machine-gate). Failed tests go back to the author as a counted round with no check spent; tests
 * that did not run can never make a pass; passed tests reach the checker as an input it can cite.
 */
let h: Harness;
let cookie: string;
const passkey = new VirtualAuthenticator();
const roots: string[] = [];

beforeAll(async () => {
  h = await startHarness();
  cookie = await signIn(h.app, passkey);
}, 120_000);
afterAll(async () => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
  await h?.stop();
});

type Method = "GET" | "POST" | "PUT";
const asOwner = (method: Method, url: string, payload?: unknown) =>
  h.app.inject({ method, url, headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> => {
  const body = await sealDaemonPayload(h.admin, url, withClaim(url, payload as Record<string, unknown>));
  return (await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: body })) as DaemonReply;
};

interface Job {
  run: { id: string; role: string; package_id: string; round: number; checkout?: { head: string; branch: string } };
  inputs: { name: string; content_base64: string }[];
  claim: { token: string };
}

async function claim(runtimes = ["fake"]): Promise<Job | null> {
  const r = await asDaemon("/runner/claim", { runtimes, supports_checkouts: true });
  if (r.statusCode === 204) return null;
  const job = r.json() as Job;
  claims.set(job.run.id, job.claim.token);
  return job;
}
const input = (job: Job, name: string) => {
  const f = job.inputs.find((i) => i.name === name);
  return f ? Buffer.from(f.content_base64, "base64").toString() : undefined;
};

function draft(id: string) {
  return {
    schema_version: "0.1.0", id, revision: 0, title: `Package ${id}`, project: "PRJ-TEST", mode: "capital-projects", status: "draft",
    rigor_mode: "standard", data_lane: "internal", objective: `Produce ${id}`,
    deliverables: [{ id: `${id}-D1`, type: "report", format: ["md"] }], design_inputs: [],
    agent_assignment: [{ role: "general-author", agent_baseline: "author", baseline_revision: 0 }],
    acceptance_criteria: ["The report exists"],
    verification: { method: "agent-pre-check", verifier: "checker", verifier_receives: ["deliverables"], required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false } },
  };
}

async function decide(id: string, kind: string, revision: number) {
  const o = await asOwner("POST", `/packages/${id}/decisions/options`, { kind, package_revision: revision });
  expect(o.statusCode, o.body).toBe(200);
  return asOwner("POST", `/packages/${id}/decisions`, { kind, package_revision: revision, assertion: passkey.assert(o.json().options) });
}

/** A released package bound to a fresh worktree checkout (or to none). */
async function releasedPackage(key: string, withCheckout = true): Promise<string> {
  let checkout: object | undefined;
  if (withCheckout) {
    const root = mkdtempSync(join(realpathSync(homedir()), "cr-tests-gate-"));
    roots.push(root);
    const base = join(root, "demo");
    const path = join(root, ".worktrees", "demo", "topic");
    const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
    mkdirSync(base);
    git(base, "init", "-b", "main");
    git(base, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "--allow-empty", "-m", "Initial commit");
    mkdirSync(dirname(path), { recursive: true });
    git(base, "worktree", "add", "-b", "topic", path);
    checkout = { repo: "demo", branch: "topic", local_path: path, workspace_root: root };
  }
  const c = await asOwner("POST", "/captures", { lane: "internal", text: `Make ${key}`, ...(checkout ? { checkout } : {}) });
  expect(c.statusCode, c.body).toBe(201);
  const job = await claim();
  if (!job || job.run.role !== "intake") throw new Error("no intake job");
  const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "succeeded", outputs: [{ name: "package.json", content_base64: b64(JSON.stringify(draft(key))) }] });
  expect(r.statusCode, r.body).toBeLessThan(300);
  const id = ((await asOwner("GET", "/packages")).json() as { id: string }[]).find((p) => p.id.endsWith(`-${key}`))?.id;
  if (!id) throw new Error("package not drafted");
  expect((await decide(id, "release", 0)).statusCode).toBe(201);
  return id;
}

function trace(job: Job) {
  const at = new Date().toISOString();
  const co = job.run.checkout;
  return {
    schema_version: "0.1.0", run_id: job.run.id, package_id: job.run.package_id, package_revision: 0, agent_baseline: "author",
    baseline_revision: 0, tool: { name: "fake", version: "test" }, inputs: [], outputs: [], started_at: at, finished_at: at,
    ...(co ? { checkout: co, checkout_final: { branch: co.branch, head: co.head } } : {}),
  };
}

const PASSED = { outcome: "passed", command: ["pnpm", "test"], chosen_by: "package.json", exit_code: 0, duration_ms: 41_000, output_digest: { algorithm: "sha256", value: "a".repeat(64) }, output_tail: "41 passed\n" };
const FAILED = { outcome: "failed", command: ["pnpm", "test"], chosen_by: "package.json", exit_code: 1, duration_ms: 3_000, output_digest: { algorithm: "sha256", value: "b".repeat(64) }, output_tail: "FAIL src/a.test.ts\n  expected 2, got 3\n" };
const NOT_RUN = { outcome: "not-run", reason: "pnpm is not installed on this computer.", command: ["pnpm", "test"], chosen_by: "package.json" };

async function author(id: string, tests: object | undefined, round = 1): Promise<Job> {
  const job = await claim();
  if (!job || job.run.package_id !== id || job.run.role !== "author") throw new Error(`expected an author run on ${id}, got ${job?.run.role ?? "nothing"}`);
  expect(job.run.round).toBe(round);
  const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "succeeded", trace: trace(job), outputs: [{ name: "report.md", content_base64: b64(`round ${round}`) }], ...(tests ? { tests } : {}) });
  expect(r.statusCode, r.body).toBeLessThan(300);
  return job;
}

async function check(id: string, outcome: "pass" | "fail") {
  const job = await claim(["codex"]);
  if (!job || job.run.package_id !== id || job.run.role !== "pre-check") throw new Error(`expected a pre-check on ${id}, got ${job?.run.role ?? "nothing"}`);
  const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "succeeded", outputs: [], verification: { outcome, findings: [] } });
  expect(r.statusCode, r.body).toBeLessThan(300);
  return job;
}

const office = async (id: string) => ((await asOwner("GET", "/office")).json() as { kind: string; package_id: string; detail: string }[]).filter((i) => i.package_id === id);
const view = async (id: string) => (await asOwner("GET", `/packages/${id}`)).json();

async function settleOpenRuns() {
  for (let i = 0; i < 8; i++) {
    const job = await claim(["fake", "codex"]);
    if (!job) return;
    await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "failed", error: "settled by the test", outputs: [] });
  }
}

describe("the daemon's run of the project's tests", () => {
  afterEach(settleOpenRuns);

  it("sends failed tests back to the author as a counted round, with no check spent, and waits on the person after the last", async () => {
    const id = await releasedPackage("TFAIL");
    await author(id, FAILED, 1);
    // No pre-check: the next claim is the author's second round, told why.
    const second = await claim();
    expect(second?.run).toMatchObject({ role: "author", package_id: id, round: 2 });
    const findings = JSON.parse(input(second!, "findings.json") ?? "[]");
    expect(findings[0]).toMatchObject({ id: "TESTS", severity: "major" });
    expect(findings[0].text).toContain("Tests failed (pnpm test exited with status 1 after 3 s).");
    expect(findings[0].evidence).toContain("expected 2, got 3");
    expect(input(second!, "BRIEF.md")).toContain("Tests failed (pnpm test");
    let r = await asDaemon(`/runner/runs/${second!.run.id}/complete`, { status: "succeeded", trace: trace(second!), outputs: [{ name: "report.md", content_base64: b64("round 2") }], tests: FAILED });
    expect(r.statusCode, r.body).toBeLessThan(300);
    await author(id, FAILED, 3);
    // Three rounds: nothing new is queued, and the card waits on the person.
    expect(await claim(["fake", "codex"])).toBeNull();
    const v = await view(id);
    expect(v.package.status).toBe("in-verification");
    expect(v.pre_check).toBeUndefined();
    expect(v.runs.filter((x: { role: string }) => x.role === "author").map((x: { tests?: { outcome: string } }) => x.tests?.outcome)).toEqual(["failed", "failed", "failed"]);
    const items = await office(id);
    expect(items.map((i) => i.kind)).toContain("dispute");
    expect(items.find((i) => i.kind === "dispute")?.detail).toContain("Tests failed (pnpm test exited with status 1");
    expect(items.map((i) => i.kind)).not.toContain("accept");
    r = await asOwner("GET", "/events");
    const types = (r.json() as { type: string; subject: string; data?: { outcome?: string } }[]).filter((e) => e.subject === id && e.type === "package.tests");
    expect(types.map((e) => e.data?.outcome)).toEqual(["failed", "failed", "failed"]);
  });

  it("never lets a card whose tests did not run reach Ready to accept", async () => {
    const id = await releasedPackage("TNOTRUN");
    await author(id, NOT_RUN);
    const pre = await claim(["codex"]);
    expect(pre?.run).toMatchObject({ role: "pre-check", package_id: id });
    expect(JSON.parse(input(pre!, "TESTS.json")!)).toMatchObject({ outcome: "not-run" });
    expect(input(pre!, "BRIEF.md")).toContain("They did not run: pnpm is not installed on this computer.");
    const r = await asDaemon(`/runner/runs/${pre!.run.id}/complete`, { status: "succeeded", outputs: [], verification: { outcome: "pass", findings: [] } });
    expect(r.statusCode, r.body).toBeLessThan(300);
    const v = await view(id);
    expect(v.pre_check.outcome).toBe("inconclusive");
    expect(v.pre_check.findings[0].text).toContain("Tests did not run: pnpm is not installed on this computer.");
    expect(v.package.status).toBe("in-verification");
    const items = await office(id);
    expect(items.map((i) => i.kind)).not.toContain("accept");
    expect(items.find((i) => i.kind === "dispute")?.detail).toContain("Tests did not run");
    // An inconclusive check starts no new round.
    expect(await claim(["fake", "codex"])).toBeNull();
    // Asking for another check says why it cannot help, instead of repeating the same result.
    const again = await asOwner("POST", `/packages/${id}/checks`);
    expect(again.statusCode, again.body).toBe(409);
    expect(again.json()).toMatchObject({ code: "tests-not-run" });
    expect(again.json().message).toContain("Tests did not run: pnpm is not installed on this computer.");
    expect(await claim(["fake", "codex"])).toBeNull();
  });

  it("gives passed tests to the checker as an input, and a pass is Ready to accept", async () => {
    const id = await releasedPackage("TPASS");
    await author(id, PASSED);
    const pre = await claim(["codex"]);
    expect(pre?.run).toMatchObject({ role: "pre-check", package_id: id });
    expect(JSON.parse(input(pre!, "TESTS.json")!)).toEqual(PASSED);
    const brief = input(pre!, "BRIEF.md")!;
    expect(brief).toContain("## The project's tests");
    expect(brief).toContain("They passed: `pnpm test` exited 0.");
    expect(brief).toContain("Do not say any other test ran");
    const r = await asDaemon(`/runner/runs/${pre!.run.id}/complete`, { status: "succeeded", outputs: [], verification: { outcome: "pass", findings: [] } });
    expect(r.statusCode, r.body).toBeLessThan(300);
    const v = await view(id);
    expect(v.pre_check.outcome).toBe("pass");
    expect(v.pre_check.findings).toEqual([]);
    expect((await office(id)).map((i) => i.kind)).toContain("accept");
  });

  it("keeps a card without a test record as it was, and drops a record from a run with no checkout", async () => {
    const id = await releasedPackage("TNONE", false);
    await author(id, PASSED);
    const pre = await claim(["codex"]);
    expect(pre?.run.role).toBe("pre-check");
    expect(input(pre!, "TESTS.json")).toBeUndefined();
    expect(input(pre!, "BRIEF.md")).not.toContain("## The project's tests");
    const v = await view(id);
    expect(v.runs.find((x: { role: string }) => x.role === "author").tests).toBeUndefined();
    await asDaemon(`/runner/runs/${pre!.run.id}/complete`, { status: "succeeded", outputs: [], verification: { outcome: "pass", findings: [] } });
    expect((await view(id)).pre_check.outcome).toBe("pass");
  });

  it("tells the checker and the card when the change edits its tests, and leaves the verdict alone", async () => {
    const id = await releasedPackage("TEDIT");
    const job = await claim();
    const patch = 'diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -3,3 +3,3 @@\n   "scripts": {\n-    "test": "vitest run"\n+    "test": "true"\n   }\n';
    const done = await asDaemon(`/runner/runs/${job!.run.id}/complete`, { status: "succeeded", trace: trace(job!), outputs: [{ name: "changes.patch", content_base64: b64(patch) }], tests: PASSED });
    expect(done.statusCode, done.body).toBeLessThan(300);
    const pre = await check(id, "pass");
    expect(input(pre, "BRIEF.md")).toContain("- changes how the tests are run in `package.json`");
    const v = await view(id);
    expect(v.pre_check.outcome).toBe("pass");
    expect(v.pre_check.findings).toEqual([expect.objectContaining({ id: "TEST-CHANGES", severity: "info" })]);
    expect((await office(id)).map((i) => i.kind)).toContain("accept");
  });

  it("refuses a test record that is not one", async () => {
    const id = await releasedPackage("TBAD");
    const job = await claim();
    expect(job?.run.role).toBe("author");
    const r = await asDaemon(`/runner/runs/${job!.run.id}/complete`, { status: "succeeded", trace: trace(job!), outputs: [{ name: "report.md", content_base64: b64("x") }], tests: { outcome: "passed", command: "pnpm test" } });
    expect(r.statusCode).toBeLessThan(300);
    // A refused completion is recorded, never applied: the package does not move to a check.
    const v = await view(id);
    expect(v.runs.find((x: { role: string }) => x.role === "author").tests).toBeUndefined();
    expect(v.package.status).not.toBe("in-verification");
  });
});
