import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { CHOICES_GUIDE, CONFIRMED_PLAN_SECTION, QUESTION_GUIDE } from "../src/questions.js";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FOCUS_WRITING } from "../src/brief.js";
import { buildCatalog, buildPresetSpec } from "../src/workflow-spec.js";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/** The brief builder and intake under each workflow, against fixture workflow packs and the fixture nuclear-grade pack. */
const repo = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const fixtureWorkflows = fileURLToPath(new URL("./fixtures/workflows/", import.meta.url));
const fixtureNuclear = fileURLToPath(new URL("./fixtures/nuclear-grade/", import.meta.url));

let packsDir = "";
/** The real repository with packs/workflows and packs/nuclear-grade replaced by fixtures. */
function rootWithFixturePacks(): string {
  const dir = mkdtempSync(join(tmpdir(), "cr-root-wf-"));
  for (const entry of readdirSync(repo)) if (entry !== "packs" && entry !== "node_modules") symlinkSync(join(repo, entry), join(dir, entry));
  mkdirSync(join(dir, "packs"));
  for (const entry of readdirSync(join(repo, "packs"))) if (entry !== "nuclear-grade" && entry !== "workflows") symlinkSync(join(repo, "packs", entry), join(dir, "packs", entry));
  symlinkSync(fixtureNuclear, join(dir, "packs", "nuclear-grade"));
  symlinkSync(fixtureWorkflows, join(dir, "packs", "workflows"));
  packsDir = join(dir, "packs", "workflows");
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

let h: Harness;
let root = "";
let cookie: string;
const passkey = new VirtualAuthenticator();

beforeAll(async () => {
  root = rootWithFixturePacks();
  h = await startHarness({ root });
  cookie = await signIn(h.app, passkey);
}, 120_000);
afterAll(async () => h?.stop());

const asOwner = (method: "GET" | "POST", url: string, payload?: unknown) =>
  h.app.inject({ method, url, headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> => {
  const body = await sealDaemonPayload(h.admin, url, withClaim(url, payload as Record<string, unknown>));
  return (await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: body })) as DaemonReply;
};

interface Job {
  run: { id: string; role: string; package_id: string; round: number };
  inputs: { name: string; content_base64: string }[];
  claim: { token: string };
}
async function claim(runtimes = ["fake"]): Promise<Job | null> {
  const r = await asDaemon("/runner/claim", { runtimes });
  if (r.statusCode === 204) return null;
  const job = r.json() as Job;
  claims.set(job.run.id, job.claim.token);
  return job;
}
/** Claims jobs, failing any left over from other tests, until one for `id` (a package or capture id) comes. */
async function claimFor(id: string, runtimes = ["fake"]): Promise<Job> {
  for (let i = 0; i < 20; i++) {
    const job = await claim(runtimes);
    if (!job) break;
    if (job.run.package_id === id) return job;
    await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "failed", error: "left over from another test", outputs: [] });
  }
  throw new Error(`no job for ${id}`);
}
const input = (job: Job, name: string) => {
  const f = job.inputs.find((i) => i.name === name);
  return f ? Buffer.from(f.content_base64, "base64").toString() : undefined;
};
const names = (job: Job) => job.inputs.map((i) => i.name);
const finish = (job: Job) => asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "failed", error: "test over", outputs: [] });

function draft(id: string, rigor = "standard", extra: Record<string, unknown> = {}) {
  return {
    schema_version: "0.1.0",
    id,
    revision: 0,
    title: `Package ${id}`,
    project: "PRJ-TEST",
    mode: "general",
    status: "draft",
    rigor_mode: rigor,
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

/** Sends a capture, runs its intake to produce `drafts`, and returns the package ids drafted. */
async function intake(text: string, drafts: unknown[]): Promise<{ job: Job; ids: string[] }> {
  const cap = await asOwner("POST", "/captures", { lane: "internal", text });
  expect(cap.statusCode, cap.body).toBe(201);
  const job = await claim();
  if (!job) throw new Error("no intake job");
  const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, {
    status: "succeeded",
    outputs: drafts.map((d, i) => ({ name: `packages/p${i}.json`, content_base64: b64(JSON.stringify(d)) })),
  });
  expect(r.statusCode, r.body).toBeLessThan(300);
  const all = (await asOwner("GET", "/packages")).json() as { id: string }[];
  return { job, ids: all.filter((p) => drafts.some((d) => p.id.endsWith(`-${(d as { id: string }).id}`))).map((p) => p.id) };
}
const bodyOf = async (id: string) => (await h.db.query<{ body: Record<string, unknown> }>("select body from packages where id = $1 and revision = 0", [id])).rows[0]!.body;

async function releasedPackage(key: string, rigor = "standard"): Promise<string> {
  const { ids } = await intake(`Make ${key}`, [draft(key, rigor)]);
  const id = ids.find((p) => p.endsWith(`-${key}`));
  if (!id) throw new Error("package not drafted");
  const o = await asOwner("POST", `/packages/${id}/decisions/options`, { kind: "release", package_revision: 0 });
  expect(o.statusCode, o.body).toBe(200);
  const d = await asOwner("POST", `/packages/${id}/decisions`, { kind: "release", package_revision: 0, assertion: passkey.assert(o.json().options) });
  expect(d.statusCode, d.body).toBe(201);
  return id;
}

const setBody = (id: string, fields: Record<string, unknown>) => h.admin.query("update packages set body = body || $2::jsonb where id = $1", [id, JSON.stringify(fields)]);
const workflowEvents = async (runId: string) =>
  (await h.db.query<{ body: { data: Record<string, unknown> } }>("select body from events where body->>'type' = 'run.workflow' and body->>'subject' = $1", [runId])).rows.map((r) => r.body.data);

const RULES_BEFORE = `## Rules

- Read every file under inputs/. Write every deliverable into out/. Never edit inputs/.
- Every engineering number comes from a tool or code you run, never typed from memory.
- Cite every outside fact with its source and the date you retrieved it.
- You cannot approve, accept or release anything. A person does that.
`;
const beforeBrief = (id: string, key: string) =>
  [
    `# Control Rod brief\n\nRole: author · Package ${id} revision 0 · Round 1\n`,
    readFileSync(join(repo, "packs", "general", "roles", "general-author.md"), "utf8"),
    `## The work package\n\nSee inputs/PACKAGE.json. Objective: Produce ${key}\n`,
    // A person released it, so its plan is confirmed (three-way communication).
    CONFIRMED_PLAN_SECTION,
    // An author may stop to ask the owner (src/questions.ts).
    QUESTION_GUIDE,
    CHOICES_GUIDE,
    // Focus writing is the install default (setup.ts), so it sits just before the rules.
    FOCUS_WRITING,
    RULES_BEFORE,
  ].join("\n");

/** Runs `fn` with packs/workflows pointing at `target`, then restores the fixtures. */
async function withWorkflowPacks<T>(target: string, fn: () => Promise<T>): Promise<T> {
  rmSync(packsDir);
  symlinkSync(target, packsDir);
  try {
    return await fn();
  } finally {
    rmSync(packsDir);
    symlinkSync(fixtureWorkflows, packsDir);
  }
}

describe("workflows in the brief", () => {
  it("leaves a playbook brief byte for byte as it was, with no workflow inputs and no workflow event", async () => {
    const id = await releasedPackage("PLAY1");
    const job = await claimFor(id);
    expect(input(job, "BRIEF.md")).toBe(beforeBrief(id, "PLAY1"));
    expect(names(job).filter((n) => n.startsWith("workflow/"))).toEqual([]);
    expect(await workflowEvents(job.run.id)).toEqual([]);
    await finish(job);
  });

  it("leaves a Nuclear playbook brief byte for byte as it was", async () => {
    const id = await releasedPackage("PLAY2", "quick");
    await setBody(id, { context_profile: "nuclear", workflow: "playbook" });
    const job = await claimFor(id);
    const brief = input(job, "BRIEF.md") ?? "";
    // Everything before the Nuclear section is the Light brief, and the rules still end it.
    const light = beforeBrief(id, "PLAY2");
    expect(brief.startsWith(light.slice(0, light.indexOf(FOCUS_WRITING)))).toBe(true);
    expect(brief).toContain("## Nuclear-grade context");
    expect(brief.endsWith(`${FOCUS_WRITING}\n${RULES_BEFORE}`)).toBe(true);
    expect(brief).not.toContain("Workflow:");
    expect(names(job).filter((n) => n.startsWith("workflow/"))).toEqual([]);
    expect(await workflowEvents(job.run.id)).toEqual([]);
    await finish(job);
  });

  it("gives an author the card and the skills of the card's workflow, and records the choice", async () => {
    const id = await releasedPackage("POC1");
    await setBody(id, { workflow: "pocock" });
    const job = await claimFor(id);
    const brief = input(job, "BRIEF.md") ?? "";
    expect(brief).toContain("Workflow: pocock (pocock 7c7c7c7c7c7c).");
    expect(brief).toContain("CARD-MARKER-pocock-author");
    expect(brief).not.toContain("SKILL-MARKER");
    expect(brief.indexOf("CARD-MARKER-pocock-author")).toBeLessThan(brief.indexOf("## Rules"));
    expect(names(job)).toEqual(expect.arrayContaining(["workflow/pocock/tdd/SKILL.md", "workflow/pocock/tdd/deep-modules.md", "workflow/pocock/retro/SKILL.md"]));
    expect(input(job, "workflow/pocock/tdd/SKILL.md")).toContain("SKILL-MARKER-pocock-tdd-SKILL.md");
    expect(await workflowEvents(job.run.id)).toEqual([
      { package: id, role: "author", workflow: "pocock", reason: "The card is set to pocock", pack_commits: { pocock: "7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c" } },
    ]);
    await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("# Report") }] });

    const check = await claimFor(id, ["codex"]);
    expect(check.run.role).toBe("pre-check");
    expect(input(check, "BRIEF.md")).toContain("CARD-MARKER-pocock-pre-check");
    expect(names(check)).toContain("workflow/pocock/code-review/SKILL.md");
    expect((await workflowEvents(check.run.id))[0]).toMatchObject({ role: "pre-check", workflow: "pocock" });
    await finish(check);
  });

  it("takes a card's project default only from a project of the package's own organization", async () => {
    const id = await releasedPackage("XORG");
    const org = (await h.admin.query<{ org_id: string }>("select org_id from object_owners where object_kind = 'package' and object_id = $1", [id])).rows[0]!.org_id;
    await h.admin.query("insert into organizations (body) values ($1) on conflict do nothing", [{ id: "org_wf_other", name: "Other" }]);
    await h.admin.query("insert into projects (body) values ($1)", [{ id: "prj_wf_foreign", org_id: "org_wf_other", name: "Foreign", default_workflow: "pocock" }]);
    await h.admin.query("insert into projects (body) values ($1)", [{ id: "prj_wf_own", org_id: org, name: "Own", default_workflow: "pocock" }]);
    await h.admin.query("update packages set body = (body - 'workflow') || $2::jsonb where id = $1", [id, JSON.stringify({ project: "prj_wf_foreign" })]);
    const foreign = await claimFor(id);
    expect(input(foreign, "BRIEF.md")).not.toContain("Workflow:");
    expect(await workflowEvents(foreign.run.id)).toEqual([]);
    await finish(foreign);
    // The same default on the package's own project applies, so the filter is what refused it.
    await asOwner("POST", `/packages/${id}/runs/${foreign.run.id}/requeue`);
    await setBody(id, { project: "prj_wf_own" });
    const own = await claimFor(id);
    expect(input(own, "BRIEF.md")).toContain("CARD-MARKER-pocock-author");
    await finish(own);
  });

  it("stamps the playbook on drafts of an untagged request, so a default set while intake ran does not move them", async () => {
    const text = "[mode:software] [project:Late Default]\n\nBuild the thing";
    const cap = await asOwner("POST", "/captures", { lane: "internal", text });
    const capId = (cap.json() as { id: string }).id;
    const org = (await h.admin.query<{ org_id: string }>("select org_id from object_owners where object_kind = 'capture' and object_id = $1", [capId])).rows[0]!.org_id;
    await h.admin.query("insert into projects (body) values ($1)", [{ id: "prj_wf_late", org_id: org, name: "Late Default" }]);
    const job = await claim();
    if (!job) throw new Error("no intake job");
    expect(await workflowEvents(job.run.id)).toEqual([]);
    await h.admin.query("update projects set body = body || $2::jsonb where id = $1", ["prj_wf_late", JSON.stringify({ default_workflow: "pocock" })]);
    const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, {
      status: "succeeded",
      outputs: [{ name: "packages/a.json", content_base64: b64(JSON.stringify(draft("LATE", "standard", { project: "prj_wf_late" }))) }],
    });
    expect(r.statusCode, r.body).toBeLessThan(300);
    expect((await bodyOf(await idEnding("LATE"))).workflow).toBe("playbook");
  });

  it("puts the workflow before the Nuclear section, and ships the hybrid's skills from both packs", async () => {
    const id = await releasedPackage("HYB1", "quick");
    await setBody(id, { workflow: "pocock-superpowers", context_profile: "nuclear" });
    const job = await claimFor(id);
    const brief = input(job, "BRIEF.md") ?? "";
    expect(brief).toContain("Workflow: pocock-superpowers (pocock 7c7c7c7c7c7c, superpowers 5a5a5a5a5a5a).");
    expect(brief.indexOf("CARD-MARKER-pocock-superpowers-author")).toBeLessThan(brief.indexOf("## Nuclear-grade context"));
    expect(brief.indexOf("## Nuclear-grade context")).toBeLessThan(brief.indexOf("## Rules"));
    expect(names(job)).toEqual(expect.arrayContaining(["workflow/superpowers/subagent-driven-development/implementer-prompt.md", "workflow/pocock/tdd/SKILL.md", "reference/core-discipline/SKILL.md"]));
    expect((await workflowEvents(job.run.id))[0]).toMatchObject({
      workflow: "pocock-superpowers",
      pack_commits: { pocock: "7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c7c", superpowers: "5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a" },
    });
    await finish(job);
  });

  it("does not launch a run whose workflow pack fails its digests: it fails queued, with the problem on the run and the event", async () => {
    const id = await releasedPackage("TAMPER1");
    await setBody(id, { workflow: "superpowers" });
    const tampered = mkdtempSync(join(tmpdir(), "cr-wf-tampered-"));
    cpSync(fixtureWorkflows, tampered, { recursive: true });
    writeFileSync(join(tampered, "superpowers", "reference", "writing-plans", "SKILL.md"), "changed\n");
    await withWorkflowPacks(tampered, async () => {
      for (let i = 0; i < 20; i++) {
        const job = await claim();
        if (!job) break;
        expect(job.run.package_id).not.toBe(id);
        await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "failed", error: "left over from another test", outputs: [] });
      }
    });
    rmSync(tampered, { recursive: true, force: true });
    const run = (await h.db.query<{ id: string; status: string; body: { error?: string; label?: string } }>("select id, status, body from runs where package_id = $1 and role = 'author'", [id])).rows;
    expect(run).toHaveLength(1);
    expect(run[0]!.status).toBe("failed");
    expect(run[0]!.body.label).toBe("Not started");
    expect(run[0]!.body.error).toMatch(/Not started: this package runs the superpowers workflow .*writing-plans\/SKILL\.md does not match its manifest digest/);
    expect((await h.db.query("select 1 from events where body->>'type' = 'run.started' and body->>'subject' = $1", [run[0]!.id])).rowCount).toBe(0);
    expect(await workflowEvents(run[0]!.id)).toEqual([expect.objectContaining({ workflow: "superpowers", problem: expect.stringMatching(/does not match its manifest digest/) })]);
    expect((await h.db.query<{ status: string }>("select status from packages where id = $1", [id])).rows[0]!.status).toBe("released");
  });

  it("fails a queued run whose workflow pack is not installed", async () => {
    const id = await releasedPackage("MISSING1");
    await setBody(id, { workflow: "pocock" });
    const empty = mkdtempSync(join(tmpdir(), "cr-wf-empty-"));
    await withWorkflowPacks(empty, async () => {
      for (let i = 0; i < 20; i++) {
        const job = await claim();
        if (!job) break;
        expect(job.run.package_id).not.toBe(id);
        await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "failed", error: "left over from another test", outputs: [] });
      }
    });
    rmSync(empty, { recursive: true, force: true });
    const run = (await h.db.query<{ status: string; body: { error?: string } }>("select status, body from runs where package_id = $1 and role = 'author'", [id])).rows[0]!;
    expect(run.status).toBe("failed");
    expect(run.body.error).toMatch(/the pocock workflow pack is not installed/);
  });
});

describe("workflows at intake", () => {
  it("gives a tagged request the intake card and skills, and stamps the tag on every draft over what the agent wrote", async () => {
    const text = "[mode:software] [project:CR] [workflow:pocock-superpowers] [stage:design]\n\nBuild the thing";
    const cap = await asOwner("POST", "/captures", { lane: "internal", text });
    expect(cap.statusCode, cap.body).toBe(201);
    const job = await claim();
    if (!job) throw new Error("no intake job");
    const brief = input(job, "BRIEF.md") ?? "";
    expect(brief).toContain("CARD-MARKER-pocock-superpowers-intake");
    expect(brief.indexOf("CARD-MARKER-pocock-superpowers-intake")).toBeLessThan(brief.indexOf("## The request"));
    expect(names(job)).toEqual(expect.arrayContaining(["workflow/pocock/grilling/SKILL.md", "workflow/superpowers/writing-plans/SKILL.md"]));
    expect(await workflowEvents(job.run.id)).toEqual([
      expect.objectContaining({ role: "intake", workflow: "pocock-superpowers", reason: "The request is tagged [workflow:pocock-superpowers]" }),
    ]);
    const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, {
      status: "succeeded",
      outputs: [
        { name: "packages/a.json", content_base64: b64(JSON.stringify(draft("TAGA", "standard", { workflow: "superpowers" }))) },
        { name: "packages/b.json", content_base64: b64(JSON.stringify(draft("TAGB"))) },
      ],
    });
    expect(r.statusCode, r.body).toBeLessThan(300);
    expect((await bodyOf(await idEnding("TAGA"))).workflow).toBe("pocock-superpowers");
    expect((await bodyOf(await idEnding("TAGB"))).workflow).toBe("pocock-superpowers");
  });

  it("gives an untagged request its named project's default workflow, and stamps the launch-time choice on every draft", async () => {
    const text = "[mode:software] [project:Plant Works] [stage:design]\n\nBuild the thing";
    const cap = await asOwner("POST", "/captures", { lane: "internal", text });
    expect(cap.statusCode, cap.body).toBe(201);
    const capId = (cap.json() as { id: string }).id;
    const org = (await h.admin.query<{ org_id: string }>("select org_id from object_owners where object_kind = 'capture' and object_id = $1", [capId])).rows[0]!.org_id;
    // id and org_id are generated from the body.
    await h.admin.query("insert into projects (body) values ($1)", [{ id: "prj_wf_plant", org_id: org, name: "Plant Works", default_workflow: "pocock" }]);
    const job = await claim();
    if (!job) {
      const run = (await h.db.query("select status, body from runs where package_id = $1", [capId])).rows;
      throw new Error(`no intake job: ${JSON.stringify(run)}`);
    }
    expect(input(job, "BRIEF.md")).toContain("CARD-MARKER-pocock-intake");
    expect(await workflowEvents(job.run.id)).toEqual([
      expect.objectContaining({ role: "intake", workflow: "pocock", reason: "The project default is pocock (the request names project Plant Works)" }),
    ]);
    // The administrator changes the default while the run is working: the drafts keep the launch-time choice.
    await h.admin.query("update projects set body = body || $2::jsonb where id = $1", ["prj_wf_plant", JSON.stringify({ default_workflow: "superpowers" })]);
    const r = await asDaemon(`/runner/runs/${job.run.id}/complete`, {
      status: "succeeded",
      outputs: [{ name: "packages/a.json", content_base64: b64(JSON.stringify(draft("PROJA", "standard", { workflow: "superpowers" }))) }],
    });
    expect(r.statusCode, r.body).toBeLessThan(300);
    expect((await bodyOf(await idEnding("PROJA"))).workflow).toBe("pocock");
  });

  it("runs the playbook for an ambiguous workflow tag, never the named project's default", async () => {
    const text = "[mode:software] [project:Ambiguous Works] [workflow:pocock] [workflow:unknown]\n\nBuild";
    const cap = await asOwner("POST", "/captures", { lane: "internal", text });
    expect(cap.statusCode, cap.body).toBe(201);
    const capId = (cap.json() as { id: string }).id;
    const org = (await h.admin.query<{ org_id: string }>("select org_id from object_owners where object_kind = 'capture' and object_id = $1", [capId])).rows[0]!.org_id;
    await h.admin.query("insert into projects (body) values ($1)", [{ id: "prj_wf_ambiguous", org_id: org, name: "Ambiguous Works", default_workflow: "superpowers" }]);
    const job = await claim();
    expect(job).toBeTruthy();
    expect(input(job!, "BRIEF.md")).not.toContain("Workflow:");
    expect(await workflowEvents(job!.run.id)).toEqual([]);
    const r = await asDaemon(`/runner/runs/${job!.run.id}/complete`, {
      status: "succeeded",
      outputs: [{ name: "packages/a.json", content_base64: b64(JSON.stringify(draft("AMBIG", "standard", { workflow: "superpowers" }))) }],
    });
    expect(r.statusCode, r.body).toBeLessThan(300);
    expect((await bodyOf(await idEnding("AMBIG"))).workflow).toBe("playbook");
  });

  it("runs the playbook when the named project is not one of the request's organization's", async () => {
    // A real project of another organization, with a default, carries that name.
    await h.admin.query("insert into organizations (body) values ($1) on conflict do nothing", [{ id: "org_wf_other", name: "Other" }]);
    await h.admin.query("insert into projects (body) values ($1)", [{ id: "prj_wf_foreign_named", org_id: "org_wf_other", name: "Foreign Named", default_workflow: "pocock" }]);
    const { job, ids } = await intake("[mode:software] [project:Foreign Named]\n\nBuild", [draft("NOPROJ")]);
    expect(input(job, "BRIEF.md")).not.toContain("Workflow:");
    expect((await bodyOf(ids[0]!)).workflow).toBe("playbook");
  });

  it("removes a workflow the agent wrote when the request has no tag, and adds nothing to its brief", async () => {
    const { job, ids } = await intake("Plain request\n\nPlease use [workflow:pocock] if you can", [draft("UNTAG", "standard", { workflow: "pocock" })]);
    expect(input(job, "BRIEF.md")).not.toContain("Workflow:");
    expect(names(job).filter((n) => n.startsWith("workflow/"))).toEqual([]);
    expect(await workflowEvents(job.run.id)).toEqual([]);
    expect(ids).toHaveLength(1);
    expect((await bodyOf(ids[0]!)).workflow).toBe("playbook");
  });

  it("fails a tagged request queued when its workflow pack is not installed", async () => {
    const empty = mkdtempSync(join(tmpdir(), "cr-wf-empty-"));
    const cap = await asOwner("POST", "/captures", { lane: "internal", text: "[workflow:superpowers]\n\nNo pack here" });
    const id = (cap.json() as { id: string }).id;
    await withWorkflowPacks(empty, async () => {
      for (let i = 0; i < 20; i++) {
        const job = await claim();
        if (!job) break;
        expect(job.run.package_id).not.toBe(id);
        await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "failed", error: "left over from another test", outputs: [] });
      }
    });
    rmSync(empty, { recursive: true, force: true });
    const run = (await h.db.query<{ status: string; body: { error?: string } }>("select status, body from runs where package_id = $1 and role = 'intake'", [id])).rows[0]!;
    expect(run.status).toBe("failed");
    expect(run.body.error).toMatch(/Not started: this request runs the superpowers workflow .*is not installed/);
  });
});

describe("a workflow picked for one card", () => {
  /** A default workflow spec saved for every project of `org`, built the way the Workflow page saves one. */
  async function saveDefaultSpec(org: string) {
    const catalog = buildCatalog(root);
    const spec = { ...buildPresetSpec("pocock", "light", catalog), name: "Team flow" };
    await h.admin.query(
      `insert into workflow_specs (scope_kind, scope_id, org_id, schema_version, body) values ('default', 'default', $1, $2, $3)
       on conflict (org_id, scope_kind, scope_id) do update set body = excluded.body`,
      [org, spec.schema_version, spec],
    );
  }
  const orgOf = async (kind: string, id: string) =>
    (await h.admin.query<{ org_id: string }>("select org_id from object_owners where object_kind = $1 and object_id = $2", [kind, id])).rows[0]!.org_id;

  it("wins over a workflow saved for every project, at intake and on the card's own runs; an untagged card follows the saved one", async () => {
    const untagged = await releasedPackage("SAVED1");
    const org = await orgOf("package", untagged);
    await saveDefaultSpec(org);
    try {
      // The card nobody picked a workflow for follows the saved spec.
      const job = await claimFor(untagged);
      expect((await workflowEvents(job.run.id))[0]).toMatchObject({ reason: expect.stringContaining('Workflow spec "Team flow"') });
      await finish(job);

      // A request tagged in New change follows its tag, at intake and on every run of its drafts.
      const cap = await asOwner("POST", "/captures", { lane: "internal", text: "[workflow:superpowers]\n\nPicked for this card" });
      expect(cap.statusCode, cap.body).toBe(201);
      const intakeJob = await claim();
      if (!intakeJob) throw new Error("no intake job");
      expect(await workflowEvents(intakeJob.run.id)).toEqual([expect.objectContaining({ workflow: "superpowers", reason: "The request is tagged [workflow:superpowers]" })]);
      const r = await asDaemon(`/runner/runs/${intakeJob.run.id}/complete`, {
        status: "succeeded",
        outputs: [{ name: "packages/a.json", content_base64: b64(JSON.stringify(draft("PICK1"))) }],
      });
      expect(r.statusCode, r.body).toBeLessThan(300);
      const picked = await idEnding("PICK1");
      const o = await asOwner("POST", `/packages/${picked}/decisions/options`, { kind: "release", package_revision: 0 });
      const d = await asOwner("POST", `/packages/${picked}/decisions`, { kind: "release", package_revision: 0, assertion: passkey.assert(o.json().options) });
      expect(d.statusCode, d.body).toBe(201);
      const author = await claimFor(picked);
      expect(await workflowEvents(author.run.id)).toEqual([expect.objectContaining({ workflow: "superpowers", reason: "The card is set to superpowers" })]);
      await finish(author);
    } finally {
      await h.admin.query("delete from workflow_specs where org_id = $1 and scope_kind = 'default'", [org]);
    }
  });

  it("runs Brainstorm and Plan on the agents they were given, one after the other, and only the last drafts the card", async () => {
    const probe = await releasedPackage("RELAY0");
    const org = await orgOf("package", probe);
    await finish(await claimFor(probe));
    const spec = { ...buildPresetSpec("superpowers", "light", buildCatalog(root)), name: "Two planners" };
    spec.stages.find((s) => s.id === "brainstorm")!.agent = "codex";
    spec.stages.find((s) => s.id === "plan")!.agent = "fake";
    await h.admin.query(
      `insert into workflow_specs (scope_kind, scope_id, org_id, schema_version, body) values ('default', 'default', $1, $2, $3)
       on conflict (org_id, scope_kind, scope_id) do update set body = excluded.body`,
      [org, spec.schema_version, spec],
    );
    const provider = async (id: string) => (await h.db.query<{ p: string }>("select body->'runtime'->>'provider' as p from runs where id = $1", [id])).rows[0]!.p;
    try {
      const cap = await asOwner("POST", "/captures", { lane: "internal", text: "Plan this with two agents" });
      expect(cap.statusCode, cap.body).toBe(201);
      const id = (cap.json() as { id: string }).id;

      const first = await claimFor(id, ["codex", "fake"]);
      expect(await provider(first.run.id)).toBe("codex");
      const early = input(first, "BRIEF.md")!;
      expect(early).toContain("step 1 of 2");
      expect(early).not.toContain("## Work package drafts");
      expect(names(first).some((n) => n.includes("/brainstorming/"))).toBe(true);
      expect(names(first).some((n) => n.includes("/writing-plans/"))).toBe(false);
      // A card drafted by an early step is only a note for the next one.
      const one = await asDaemon(`/runner/runs/${first.run.id}/complete`, {
        status: "succeeded",
        outputs: [
          { name: "notes.md", content_base64: b64("NOTE-FROM-BRAINSTORM") },
          { name: "package.json", content_base64: b64(JSON.stringify(draft("EARLY1"))) },
        ],
      });
      expect(one.statusCode, one.body).toBeLessThan(300);
      const mine = ((await asOwner("GET", "/captures")).json() as { id: string; disposition: string; intake?: { status: string } }[]).find((x) => x.id === id)!;
      expect(mine).toMatchObject({ disposition: "pending", intake: { status: "queued" } });

      const second = await claimFor(id, ["codex", "fake"]);
      expect(await provider(second.run.id)).toBe("fake");
      expect(second.run.round).toBe(2);
      expect(input(second, "earlier/1/notes.md")).toBe("NOTE-FROM-BRAINSTORM");
      expect(input(second, "BRIEF.md")).toContain("inputs/earlier/1/notes.md");
      expect(input(second, "BRIEF.md")).toContain("## Work package drafts");
      expect(names(second).some((n) => n.includes("/writing-plans/"))).toBe(true);
      const two = await asDaemon(`/runner/runs/${second.run.id}/complete`, {
        status: "succeeded",
        outputs: [{ name: "packages/a.json", content_base64: b64(JSON.stringify(draft("RELAY1"))) }],
      });
      expect(two.statusCode, two.body).toBeLessThan(300);
      const cards = (await h.db.query<{ id: string }>("select id from packages where capture_id = $1", [id])).rows.map((r) => r.id);
      expect(cards).toEqual([expect.stringMatching(/-RELAY1$/)]);

      // A step that hands nothing on fails where the person can see it, and starts nothing after it.
      for (const outputs of [[], [{ name: "package.json", content_base64: b64("{}") }], [{ name: "notes.md", content_base64: b64("  \n") }]]) {
        const empty = (await asOwner("POST", "/captures", { lane: "internal", text: "Nothing to hand on" })).json() as { id: string };
        const silent = await claimFor(empty.id, ["codex", "fake"]);
        await asDaemon(`/runner/runs/${silent.run.id}/complete`, { status: "succeeded", outputs });
        const runs = (await h.db.query<{ status: string; body: { error?: string } }>("select status, body from runs where package_id = $1", [empty.id])).rows;
        expect(runs.map((r) => r.status)).toEqual(["failed"]);
        expect(runs[0]!.body.error).toContain("Brainstorm wrote nothing to hand on");
      }
    } finally {
      await h.admin.query("delete from workflow_specs where org_id = $1 and scope_kind = 'default'", [org]);
    }
  });

  async function withPlanningNotes(check: (id: string, first: string, org: string, spec: ReturnType<typeof buildPresetSpec>) => Promise<void>, steps: 2 | 3 = 2) {
    const cap = await asOwner("POST", "/captures", { lane: "internal", text: 'Review a saved plan\n```attachment name="plan.txt" encoding="base64"\nYQ==\n```' });
    expect(cap.statusCode, cap.body).toBe(201);
    const id = cap.json().id as string;
    const org = await orgOf("capture", id);
    const spec = buildPresetSpec("superpowers", "light", buildCatalog(root));
    spec.stages.find((s) => s.id === "brainstorm")!.agent = "codex";
    spec.stages.find((s) => s.id === "plan")!.agent = "fake";
    if (steps === 3) spec.stages.splice(2, 0, {
      id: "reconcile", label: "Reconcile", role: "custom", built: true, agent: "codex", allowFallback: true, skills: [],
    });
    await h.admin.query(
      "insert into workflow_specs (scope_kind, scope_id, org_id, schema_version, body) values ('default', 'default', $1, $2, $3)",
      [org, spec.schema_version, spec],
    );
    try {
      const first = await claimFor(id, ["codex", "fake"]);
      const done = await asDaemon(`/runner/runs/${first.run.id}/complete`, {
        status: "succeeded", outputs: [{ name: "notes.md", content_base64: b64("first draft") }],
      });
      expect(done.statusCode, done.body).toBeLessThan(300);
      await check(id, first.run.id, org, spec);
    } finally {
      await h.admin.query("delete from workflow_specs where org_id = $1 and scope_kind = 'default'", [org]);
    }
  }

  it("retries only the failed step, once for two clicks, and records which notes it resumed from", async () => {
    await withPlanningNotes(async (id, first, org, spec) => {
      const failed = await claimFor(id, ["codex", "fake"]);
      await finish(failed);
      const retry = () => asOwner("POST", `/packages/${id}/runs/${failed.run.id}/requeue`);
      const [a, b] = await Promise.all([retry(), retry()]);
      expect(a.statusCode, a.body).toBe(201);
      expect(b.json()).toMatchObject({ id: a.json().id, round: 2 });
      // Saving a display-only change must not invalidate the handoff.
      await h.admin.query("update workflow_specs set body = $2 where org_id = $1 and scope_kind = 'default'", [org, { ...spec, name: "Renamed" }]);
      const resumed = await claimFor(id, ["codex", "fake"]);
      expect(resumed.run).toMatchObject({ id: a.json().id, round: 2 });
      expect(input(resumed, "earlier/1/notes.md")).toBe("first draft");
      expect((await workflowEvents(resumed.run.id))[0]).toMatchObject({ planning_checkpoint: { resumed_from: [first] } });
      const done = await asDaemon(`/runner/runs/${resumed.run.id}/complete`, {
        status: "succeeded", outputs: [{ name: "packages/a.json", content_base64: b64(JSON.stringify(draft("RESUME1"))) }],
      });
      expect(done.statusCode, done.body).toBeLessThan(300);
      expect((await h.db.query("select id from packages where capture_id = $1", [id])).rows).toHaveLength(1);
      expect((await h.db.query("select round from runs where package_id = $1 order by round", [id])).rows.map((r) => r.round)).toEqual([1, 2, 2]);
    });
  });

  it("checks the full chain when retrying the third step, even if storage and the receipt agree", async () => {
    await withPlanningNotes(async (id, first) => {
      const second = await claimFor(id, ["codex", "fake"]);
      const done = await asDaemon(`/runner/runs/${second.run.id}/complete`, {
        status: "succeeded", outputs: [{ name: "notes.md", content_base64: b64("revised draft") }],
      });
      expect(done.statusCode, done.body).toBeLessThan(300);
      const third = await claimFor(id, ["codex", "fake"]);
      expect(input(third, "earlier/1/notes.md")).toBe("first draft");
      expect(input(third, "earlier/2/notes.md")).toBe("revised draft");
      expect((await workflowEvents(third.run.id))[0]).toMatchObject({ planning_checkpoint: { resumed_from: [first, second.run.id] } });
      await finish(third);
      const retry = await asOwner("POST", `/packages/${id}/runs/${third.run.id}/requeue`);
      expect(retry.statusCode, retry.body).toBe(201);

      // Replace both mutable copies after requeue. The append-only completion still records the original.
      const bytes = Buffer.from("substituted draft");
      const hash = createHash("sha256").update(bytes).digest("hex");
      await h.admin.query("update outputs set bytes = $2, sha256 = $3 where run_id = $1", [first, bytes, hash]);
      await h.admin.query("update runs set receipt = jsonb_set(receipt, '{outputs,0,digest,value}', to_jsonb($2::text)) where id = $1", [first, hash]);
      expect(await claim(["codex", "fake"])).toBeNull();
      const held = await h.admin.query("select status, body from runs where id = $1", [retry.json().id]);
      expect(held.rows[0]).toMatchObject({ status: "failed", body: { error: expect.stringMatching(/checkpoint for step 1/i) } });
    }, 3);
  });

  it.each(["collapsed", "new agent", "different request", "changed attachment", "missing notes", "changed bytes", "missing receipt"])(
    "holds the next planner before dispatch on a broken checkpoint (%s)", async (problem) => {
      await withPlanningNotes(async (id, first, org, spec) => {
        const save = (body: typeof spec) => h.admin.query("update workflow_specs set body = $2 where org_id = $1 and scope_kind = 'default'", [org, body]);
        if (problem === "collapsed" || problem === "new agent") {
          const changed = structuredClone(spec);
          changed.stages.find((s) => s.id === "brainstorm")!.agent = problem === "collapsed" ? "fake" : "claude";
          await save(changed);
        } else if (problem === "different request") {
          await h.admin.query("update captures set body = body || $2::jsonb where id = $1", [id, { text: "a different request" }]);
        } else if (problem === "changed attachment") {
          await h.admin.query("update attachments set bytes = $2 where capture_id = $1", [id, Buffer.from("b")]);
        } else if (problem === "missing notes") {
          await h.admin.query("delete from outputs where run_id = $1", [first]);
        } else if (problem === "changed bytes") {
          await h.admin.query("update outputs set bytes = $2 where run_id = $1", [first, Buffer.from("other notes")]);
        } else {
          await h.admin.query("update runs set receipt = null where id = $1", [first]);
        }
        expect(await claim(["codex", "fake", "claude"])).toBeNull();
        const held = (await h.admin.query("select id, status, body from runs where package_id = $1 and round = 2", [id])).rows[0]!;
        expect(held.status).toBe("failed");
        expect(held.body.error).toMatch(/planning checkpoint/i);
        expect((await h.db.query("select id from packages where capture_id = $1", [id])).rows).toHaveLength(0);
        if (problem === "collapsed") {
          await save(spec);
          const retry = await asOwner("POST", `/packages/${id}/runs/${held.id}/requeue`);
          expect(retry.statusCode, retry.body).toBe(201);
          const restored = await claimFor(id, ["codex", "fake"]);
          expect(input(restored, "earlier/1/notes.md")).toBe("first draft");
          await finish(restored);
        }
      });
    },
  );

  it("ships an add-on pack's skill files, checked against its manifest, when a saved workflow places one", async () => {
    const id = await releasedPackage("ADDON1");
    const org = await orgOf("package", id);
    const spec = { ...buildPresetSpec("pocock", "light", buildCatalog(root)), name: "With security" };
    spec.stages.find((s) => s.id === "author")!.skills.push({ id: "author:cloudflare-security:security-audit", packId: "cloudflare-security", skill: "security-audit" });
    await h.admin.query(
      `insert into workflow_specs (scope_kind, scope_id, org_id, schema_version, body) values ('default', 'default', $1, $2, $3)
       on conflict (org_id, scope_kind, scope_id) do update set body = excluded.body`,
      [org, spec.schema_version, spec],
    );
    try {
      const job = await claimFor(id);
      expect(names(job)).toEqual(expect.arrayContaining(["workflow/cloudflare-security/security-audit/SKILL.md", "workflow/cloudflare-security/security-audit/HUNTING.md"]));
      const skill = job.inputs.find((i) => i.name === "workflow/cloudflare-security/security-audit/SKILL.md")!;
      expect(Buffer.from(skill.content_base64, "base64").toString("utf8")).toContain("SKILL-MARKER-cloudflare-security");
      expect(input(job, "BRIEF.md")).toContain("`cloudflare-security:security-audit`");
      await finish(job);
    } finally {
      await h.admin.query("delete from workflow_specs where org_id = $1 and scope_kind = 'default'", [org]);
    }
  });

  it("does not start a run whose stage names a skill the add-on pack does not ship", async () => {
    const id = await releasedPackage("ADDON2");
    const org = await orgOf("package", id);
    const spec = { ...buildPresetSpec("pocock", "light", buildCatalog(root)), name: "Missing add-on skill" };
    spec.stages.find((s) => s.id === "author")!.skills.push({ id: "author:cloudflare-security:gone", packId: "cloudflare-security", skill: "gone" });
    await h.admin.query(
      `insert into workflow_specs (scope_kind, scope_id, org_id, schema_version, body) values ('default', 'default', $1, $2, $3)
       on conflict (org_id, scope_kind, scope_id) do update set body = excluded.body`,
      [org, spec.schema_version, spec],
    );
    try {
      await claim();
      const run = (await h.db.query<{ status: string; body: { error?: string } }>("select status, body from runs where package_id = $1 and role = 'author'", [id])).rows[0]!;
      expect(run.status).toBe("failed");
      expect(run.body.error).toMatch(/stage skill cloudflare-security:gone is not in the cloudflare-security add-on pack/);
    } finally {
      await h.admin.query("delete from workflow_specs where org_id = $1 and scope_kind = 'default'", [org]);
    }
  });

  it("counts the card's Workflow switch as the card's own choice, and a cleared switch as none", async () => {
    const { ids } = await intake("Make SWITCH1", [draft("SWITCH1")]);
    const id = ids[0]!;
    const org = await orgOf("package", id);
    await saveDefaultSpec(org);
    try {
      const view = await asOwner("GET", `/packages/${id}`);
      const etag = (view.json() as { draft_etag: string }).draft_etag;
      const body = await bodyOf(id);
      const put = await h.app.inject({ method: "PUT", url: `/packages/${id}`, headers: { cookie, origin: ORIGIN, "if-match": etag }, payload: { ...body, workflow: "pocock" } });
      expect(put.statusCode, put.body).toBeLessThan(300);
      const edited = (await h.db.query<{ body: { data: Record<string, unknown> } }>(
        "select body from events where body->>'type' = 'package.edited' and body->>'subject' = $1 order by seq desc limit 1", [id])).rows[0]!.body.data;
      expect(edited).toMatchObject({ workflow_chosen: "pocock" });
      const o = await asOwner("POST", `/packages/${id}/decisions/options`, { kind: "release", package_revision: 0 });
      const d = await asOwner("POST", `/packages/${id}/decisions`, { kind: "release", package_revision: 0, assertion: passkey.assert(o.json().options) });
      expect(d.statusCode, d.body).toBe(201);
      const job = await claimFor(id);
      expect(await workflowEvents(job.run.id)).toEqual([expect.objectContaining({ workflow: "pocock", reason: "The card is set to pocock" })]);
      await finish(job);
    } finally {
      await h.admin.query("delete from workflow_specs where org_id = $1 and scope_kind = 'default'", [org]);
    }
  });
});

async function idEnding(suffix: string): Promise<string> {
  const all = (await asOwner("GET", "/packages")).json() as { id: string }[];
  const id = all.find((p) => p.id.endsWith(`-${suffix}`))?.id;
  if (!id) throw new Error(`no package ending ${suffix}`);
  return id;
}
