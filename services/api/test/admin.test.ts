import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parse } from "yaml";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADMIN_COMMANDS, qualificationIdFor } from "../src/admin.js";
import { currentFloor } from "../src/authority.js";
import { tx } from "../src/db/index.js";
import { createOrganization, createProject, LOCAL_ORG, memberIdFor } from "../src/tenancy.js";
import { projectRuntimePrefs } from "../src/workspace-projects.js";
import { type Harness, ORIGIN, VirtualAuthenticator, addOwnPasskey, logIn, registerWithInvitation, signIn, startHarness } from "./harness.js";

/** Administrative commands (workbench plan task 1.5; specification 10.2). */
let h: Harness;
let ben: string;
let alice: string;
const benKey = new VirtualAuthenticator();
const aliceKey = new VirtualAuthenticator();
const BEN = memberIdFor("ben");
const ALICE = memberIdFor("alice");

type Json = Record<string, any>;
const post = (cookie: string, url: string, payload: unknown) =>
  h.app.inject({ method: "POST", url, headers: { cookie, origin: ORIGIN }, payload: payload as object });

/** Signs and runs a Direct command: options over the exact payload, a passkey assertion, then the command. */
async function signedPayload(cookie: string, key: VirtualAuthenticator, name: string, payload: Json) {
  const o = await post(cookie, `/admin/commands/${name}/options`, { payload });
  expect(o.statusCode, o.body).toBe(200);
  return { payload, assertion: key.assert(o.json().options) };
}
async function signed(cookie: string, key: VirtualAuthenticator, name: string, payload: Json) {
  return post(cookie, `/admin/commands/${name}`, await signedPayload(cookie, key, name, payload));
}
const unsigned = (cookie: string, name: string, payload: Json) => post(cookie, `/admin/commands/${name}`, { payload });

/** Enrolls a new person and lets them register with the invitation; returns their session. */
async function addPerson(name: string, key: VirtualAuthenticator): Promise<string> {
  const r = await signed(ben, benKey, "member.enroll", { user_name: name });
  expect(r.statusCode, r.body).toBe(200);
  return registerWithInvitation(h.app, r.json().invitation.token, key);
}

const fullQualification = (member: string) => ({
  member_id: member, licenses: [], disciplines: ["mechanical"], grades: ["general-service", "safety"],
  roles: ["checker", "approver"], authorities: ["administrator", "lane", "policy"], reason: "owner records their own qualification",
});

beforeAll(async () => {
  h = await startHarness();
  ben = await signIn(h.app, benKey);
}, 120_000);
afterAll(async () => h?.stop());

describe("bootstrap", () => {
  it("starts the first Member with founding authorities, who then records their own roles", async () => {
    const state = (await h.app.inject({ method: "GET", url: "/admin", headers: { cookie: ben } })).json();
    expect(state.bootstrap).toBe(false);
    // People see labels, never command names alone, and the floors in force.
    expect(state.actions.find((x: { command: string }) => x.command === "scram.pull")).toMatchObject({ label: "Pull SCRAM", allowed: true });
    expect(state.commands.every((c: { label: string; name: string }) => c.label.length > 0 && c.label !== c.name)).toBe(true);
    expect(state.floors.map((f: { code: string }) => f.code)).toEqual(expect.arrayContaining(["not-human", "not-independent", "autonomy-floor"]));
    // A command refused for everyone is never offered, even to an administrator.
    expect(state.actions.find((x: { command: string }) => x.command === "org.create")).toMatchObject({ allowed: false, reason_code: "multi-organization-later" });
    expect(state.qualification).toMatchObject({ version: 1, authorities: ["administrator", "lane", "policy"], roles: ["originator", "checker", "approver"], grades: ["general-service"], disciplines: [], licenses: [], reason: "founding member of the organization" });
    const r = await signed(ben, benKey, "qualification.issue", fullQualification(BEN));
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ id: qualificationIdFor(BEN), version: 2, roles: ["checker", "approver"] });
    const ev = await h.db.query("select body->'data' as d from events where body->>'type' = 'admin.command' and body->>'subject' = 'qualification.issue'");
    expect(ev.rows[0].d).toMatchObject({ signature: "direct" });
    expect(ev.rows[0].d.bootstrap).toBeUndefined();
  });

  it("does not let a second person bootstrap once an administrator exists", async () => {
    alice = await addPerson("alice", aliceKey);
    const r = await signed(alice, aliceKey, "qualification.issue", fullQualification(ALICE));
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe("authority-missing");
  });

  it("lets only an administrator pause or resume a provider for the whole installation", async () => {
    const url = "/usage/limits/providers/claude/pause";
    const asAlice = { cookie: alice, origin: ORIGIN };
    const asBen = { cookie: ben, origin: ORIGIN };
    const refused = await h.app.inject({ method: "POST", url, headers: asAlice, payload: {} });
    expect(refused.statusCode, refused.body).toBe(403);
    expect(refused.json().code).toBe("authority-missing");
    expect((await h.app.inject({ method: "POST", url, headers: asBen, payload: {} })).statusCode).toBe(200);
    const kept = await h.app.inject({ method: "DELETE", url, headers: asAlice });
    expect(kept.statusCode).toBe(403);
    expect((await h.app.inject({ method: "DELETE", url, headers: asBen })).statusCode).toBe(200);
  });
});

describe("signatures", () => {
  const payload = { name: "Signed project", mode: "software", default_rigor: "standard", lanes: ["internal"], qa_overlays: [] };
  it("refuses a Direct command with no passkey", async () => {
    const r = await unsigned(ben, "member.enroll", { user_name: "nobody" });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe("signature-required");
  });

  it("renames a project with a press; its cards keep their place, and an empty name is refused", async () => {
    const made = await unsigned(ben, "project.workspace-create", { name: "Old name" });
    expect(made.statusCode, made.body).toBe(200);
    const id = made.json().id;
    const patch = (name: unknown) => h.app.inject({ method: "PATCH", url: `/workspace/projects/${id}`, headers: { cookie: ben, origin: ORIGIN }, payload: { payload: { project_id: id, patch: { name } } } });
    const ok = await patch("  New name ");
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ id, name: "New name" });
    const listed = (await h.app.inject({ method: "GET", url: "/workspace/projects", headers: { cookie: ben } })).json().find((p: Json) => p.id === id);
    expect(listed.name).toBe("New name");
    expect((await patch("   ")).statusCode).toBe(400);
  });

  it("refuses a rename that would cut off older cards naming the project by its name", async () => {
    const made = await unsigned(ben, "project.workspace-create", { name: "Legacy named" });
    const id = made.json().id;
    const example = parse(readFileSync(new URL("../../../spec/examples/work-package.hvac-load-calc.yaml", import.meta.url), "utf8"));
    await h.admin.query("insert into object_owners (object_kind, object_id, org_id) values ('package', 'WP-LEGACY-NAME', $1)", [LOCAL_ORG]);
    await h.admin.query("insert into packages (id, revision, status, body) values ('WP-LEGACY-NAME', 0, 'draft', $1)", [{ ...example, id: "WP-LEGACY-NAME", revision: 0, status: "draft", project: "legacy NAMED" }]);
    const r = await h.app.inject({ method: "PATCH", url: `/workspace/projects/${id}`, headers: { cookie: ben, origin: ORIGIN }, payload: { payload: { project_id: id, patch: { name: "Renamed" } } } });
    expect(r.statusCode, r.body).toBe(409);
    expect(r.json().message).toContain("1 older card names this project by its name");
  });

  it("lowering a project's default data lane needs a passkey over the request; raising, keeping or other edits stay a press", async () => {
    const made = await unsigned(ben, "project.workspace-create", { name: "Lane floor", lane: "proprietary" });
    expect(made.statusCode, made.body).toBe(200);
    const id = made.json().id;
    const patch = (body: Json) => h.app.inject({ method: "PATCH", url: `/workspace/projects/${id}`, headers: { cookie: ben, origin: ORIGIN }, payload: body });
    const lower = { project_id: id, patch: { lane: "internal" } };
    const refused = await patch({ payload: lower });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe("signature-required");
    const o = await post(ben, "/admin/commands/project.workspace-update/options", { payload: lower });
    const ok = await patch({ payload: lower, assertion: benKey.assert(o.json().options) });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().lane).toBe("internal");
    const raised = await patch({ payload: { project_id: id, patch: { lane: "restricted" } } });
    expect(raised.statusCode, raised.body).toBe(200);
    const kept = await patch({ payload: { project_id: id, patch: { lane: "restricted", repo: "x" } } });
    expect(kept.statusCode, kept.body).toBe(200);
  });

  it("project.update stays signed: it can drop the QA overlays that make a project Nuclear-grade", async () => {
    const made = await signed(ben, benKey, "project.create", { name: "Overlay floor", mode: "software", default_rigor: "standard", lanes: ["internal"], qa_overlays: ["nuclear-grade"] });
    expect(made.statusCode, made.body).toBe(200);
    const id = made.json().id;
    const refused = await unsigned(ben, "project.update", { project_id: id, qa_overlays: [] });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe("signature-required");
    expect((await signed(ben, benKey, "project.update", { project_id: id, name: "Overlay floor 2" })).statusCode).toBe(200);
  });

  it("refuses an unknown lane outright, and makes a project below the starting lane only with a passkey", async () => {
    const bad = await unsigned(ben, "project.workspace-create", { name: "Bad lane", lane: "x" });
    expect(bad.statusCode).toBe(400);
    const low = await unsigned(ben, "project.workspace-create", { name: "Public by press", lane: "public" });
    expect(low.statusCode).toBe(403);
    expect(low.json().code).toBe("signature-required");
    const okPress = await unsigned(ben, "project.workspace-create", { name: "Internal by press", lane: "internal" });
    expect(okPress.statusCode, okPress.body).toBe(200);
    const okSigned = await signed(ben, benKey, "project.workspace-create", { name: "Public signed", lane: "public" });
    expect(okSigned.statusCode, okSigned.body).toBe(200);
    const id = (await unsigned(ben, "project.workspace-create", { name: "Floor", lane: "restricted" })).json().id;
    const patch = (patchBody: Json) => h.app.inject({ method: "PATCH", url: `/workspace/projects/${id}`, headers: { cookie: ben, origin: ORIGIN }, payload: { payload: { project_id: id, patch: patchBody } } });
    expect((await patch({ lane: "nonsense" })).statusCode).toBe(400);
    expect((await patch({ lane: "internal" })).statusCode).toBe(403);
    // Raising the lane is a press.
    const raiseId = (await unsigned(ben, "project.workspace-create", { name: "Raise me", lane: "internal" })).json().id;
    const raised = await h.app.inject({ method: "PATCH", url: `/workspace/projects/${raiseId}`, headers: { cookie: ben, origin: ORIGIN }, payload: { payload: { project_id: raiseId, patch: { lane: "proprietary" } } } });
    expect(raised.statusCode, raised.body).toBe(200);
    expect(raised.json().lane).toBe("proprietary");
  });

  it("keeps the passkey on exactly the commands that protect approval, and takes a press on the rest", () => {
    const by = (sig: string) => Object.entries(ADMIN_COMMANDS).filter(([, c]) => c.signature === sig).map(([n]) => n).sort();
    expect(by("press-or-sign")).toEqual([
      "budget.set", "delegation.revoke", "member.remove", "member.suspend", "project.create", "project.practice-start", "project.repoint",
      "project.workspace-archive", "project.workspace-create", "project.workspace-restore", "project.workspace-update", "repo.bind", "repo.unbind", "scram.pull", "settings.repo-folders",
    ]);
    expect(by("direct")).toEqual([
      "chain.seal", "credential.revoke", "daemon.enroll-key", "daemon.retire-key", "delegation.create", "marking.approve-declassification", "member.enroll",
      "member.invite", "member.reactivate", "org.create", "policy.approve", "project.set-autonomy", "project.set-signing-policy", "project.update", "qualification.issue",
      "qualification.revoke", "runtime.pin", "runtime.rollback", "scram.restart", "scram.review", "settings.default-signing-policy",
    ]);
  });

  it("takes a demoted command with a session press and no passkey, and records it as unsigned", async () => {
    const r = await unsigned(ben, "project.create", { ...payload, name: "Pressed project" });
    expect(r.statusCode, r.body).toBe(200);
    const ev = await h.db.query("select body->'data' as d from events where body->>'type' = 'admin.command' and body->>'subject' = 'project.create' order by seq desc limit 1");
    expect(ev.rows[0].d).toMatchObject({ signature: "none" });
  });

  it("still refuses a press that carries a signing preset, without a valid passkey assertion", async () => {
    const made = await unsigned(ben, "project.workspace-create", { name: "Preset by press", signing_preset: "light" });
    expect(made.statusCode).toBe(403);
    expect(made.json().code).toBe("signature-required");
    const ok = await unsigned(ben, "project.workspace-create", { name: "Plain by press" });
    expect(ok.statusCode, ok.body).toBe(200);
    const id = ok.json().id;
    const patched = await h.app.inject({
      method: "PATCH", url: `/workspace/projects/${id}`, headers: { cookie: ben, origin: ORIGIN },
      payload: { payload: { project_id: id, patch: { signing_preset: "light" } } },
    });
    expect(patched.statusCode).toBe(400);
  });

  it("refuses a signature over a different payload", async () => {
    const o = await post(ben, "/admin/commands/project.create/options", { payload });
    const r = await post(ben, "/admin/commands/project.create", { payload: { ...payload, name: "Swapped" }, assertion: benKey.assert(o.json().options) });
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe("signature-mismatch");
  });

  it("refuses a signature issued for another command", async () => {
    const o = await post(ben, "/admin/commands/repo.bind/options", { payload });
    const r = await post(ben, "/admin/commands/project.create", { payload, assertion: benKey.assert(o.json().options) });
    expect(r.json().code).toBe("signature-mismatch");
  });

  it("refuses a replayed signature", async () => {
    const o = await post(ben, "/admin/commands/project.create/options", { payload });
    const assertion = benKey.assert(o.json().options);
    expect((await post(ben, "/admin/commands/project.create", { payload, assertion })).statusCode).toBe(200);
    const again = await post(ben, "/admin/commands/project.create", { payload, assertion });
    expect(again.json().code).toBe("passkey-expired");
  });

  it("refuses an unknown command", async () => {
    expect((await post(ben, "/admin/commands/not.real/options", { payload: {} })).statusCode).toBe(404);
  });
});

describe("authority", () => {
  it.each([
    ["project.create", { name: "x", mode: "general", default_rigor: "quick", lanes: ["internal"], qa_overlays: [] }, "administrator"],
    ["member.enroll", { user_name: "carol" }, "administrator"],
    ["member.invite", { member_id: "mem_x" }, "administrator"],
    ["project.set-autonomy", { project_id: "prj_x", level: 1 }, "policy"],
    ["budget.set", { scope: "organization", scope_id: "org_local", mode: "track", limit: { value: "1", unit: "USD" }, period: "P1M" }, "policy"],
  ])("refuses %s to a Member without %s authority", async (name, payload, need) => {
    const r = await signed(alice, aliceKey, name, payload);
    expect(r.statusCode).toBe(403);
    expect(r.json()).toMatchObject({ code: "authority-missing" });
    expect(r.json().message).toContain(need);
  });
});

describe("commands", () => {
  it("creates and archives a workspace project with signed administrator commands", async () => {
    const payload = {
      name: "Signed workspace",
      mode: "nuclear-grade",
      lane: "internal",
      repo: "workspace-repo",
      author: { ecosystem: "codex", model: "default", reasoning: "default" },
      checker: { ecosystem: "claude", model: "default", reasoning: "default" },
    };
    const options = await post(ben, "/admin/commands/project.workspace-create/options", { payload });
    expect(options.statusCode, options.body).toBe(200);
    const created = await post(ben, "/workspace/projects", { payload, assertion: benKey.assert(options.json().options) });
    expect(created.statusCode, created.body).toBe(201);
    const { id } = created.json();
    expect(created.json()).toMatchObject({ ...payload, status: "active" });
    const audit = await h.db.query("select body->'data' as data from events where body->>'type' = 'admin.command' and body->>'subject' = 'project.workspace-create' and body->'data'->>'subject_digest' = $1", [options.json().subject_digest.value]);
    expect(audit.rows[0]?.data).toMatchObject({ signature: "direct", subject_digest: options.json().subject_digest.value });

    const otherOrg = "org_workspace-fixture";
    const actor = { kind: "human" as const, id: BEN };
    await tx(h.admin, async (c) => {
      await createOrganization(c, { id: otherOrg, name: "Workspace fixture", status: "suspended" }, actor);
      await createProject(c, {
        id: "prj_workspace-fixture", org_id: otherOrg, name: payload.name, mode: "software",
        default_rigor: "standard", lanes: ["internal"], qa_overlays: [], autonomy_level: 0, status: "active",
      }, actor);
    });
    expect(await projectRuntimePrefs(h.db, LOCAL_ORG, payload.name.toLowerCase())).toMatchObject({ author: "codex", checker: "claude" });
    expect(await projectRuntimePrefs(h.db, otherOrg, payload.name)).toMatchObject({ author: "claude", checker: "codex" });

    const archive = await signedPayload(ben, benKey, "project.workspace-archive", { project_id: id });
    const archived = await post(ben, `/workspace/projects/${id}/archive`, archive);
    expect(archived.statusCode, archived.body).toBe(200);
    expect(archived.json()).toEqual({ id, status: "archived" });
    const stored = await h.db.query("select body->>'status' as status from projects where id = $1", [id]);
    expect(stored.rows[0]?.status).toBe("suspended");
    expect(await projectRuntimePrefs(h.db, LOCAL_ORG, payload.name)).toBeNull();
    expect(await projectRuntimePrefs(h.db, otherOrg, payload.name)).toMatchObject({ author: "claude", checker: "codex" });
    // Archive is never a dead end: the project is listed, and a press brings it back with its settings.
    const listed = await h.app.inject({ method: "GET", url: "/workspace/projects/archived", headers: { cookie: ben } });
    expect(listed.statusCode, listed.body).toBe(200);
    expect(listed.json()).toContainEqual(expect.objectContaining({ id, name: payload.name, restorable: true }));
    const restored = await post(ben, `/workspace/projects/${id}/restore`, await signedPayload(ben, benKey, "project.workspace-restore", { project_id: id }));
    expect(restored.statusCode, restored.body).toBe(200);
    expect(restored.json()).toEqual({ id, status: "active" });
    expect(await projectRuntimePrefs(h.db, LOCAL_ORG, payload.name)).toMatchObject({ author: "codex", checker: "claude" });
    const after = await h.app.inject({ method: "GET", url: "/workspace/projects/archived", headers: { cookie: ben } });
    expect(after.json()).not.toContainEqual(expect.objectContaining({ id }));
  });

  it("proposes work lanes from the repository at setup, stores them on the project, and lets an administrator change them", async () => {
    // A software clone (a manifest, no discipline folders) is proposed the Software preset, whatever the mode.
    const root = mkdtempSync(join(homedir(), "cr-lanes-"));
    try {
      mkdirSync(join(root, "app"));
      writeFileSync(join(root, "app", "package.json"), "{}");
      const made = await signed(ben, benKey, "project.workspace-create", { name: "Lanes from repo", mode: "capital-projects", repo: "app", workspaceRoot: root });
      expect(made.statusCode, made.body).toBe(200);
      const proposed = made.json();
      expect(proposed.work_lanes.preset).toBe("software");
      expect(proposed.work_lanes.lanes.map((l: Json) => l.name)).toEqual(["Frontend", "Backend", "Platform", "Data", "Tests", "Docs"]);
      const stored = await h.db.query("select body->'work_lanes'->>'preset' as preset from projects where id = $1", [proposed.id]);
      expect(stored.rows[0]?.preset).toBe("software");

      // A project made without a readable repository keeps the six bays as they were, unless its mode says Software.
      const bare = (await signed(ben, benKey, "project.workspace-create", { name: "Lanes bare", mode: "capital-projects" })).json();
      expect(bare.work_lanes.preset).toBe("capital-project");
      expect((await signed(ben, benKey, "project.workspace-create", { name: "Lanes bare software", mode: "software" })).json().work_lanes.preset).toBe("software");

      // The administrator changes them to custom lanes; the list shows them, and a seventh is refused.
      const custom = { preset: "custom", lanes: [{ id: "web", name: "Web", purpose: "The storefront", paths: ["site/"] }, { id: "ops", name: "Ops", purpose: "Release and on call" }] };
      const patch = await signedPayload(ben, benKey, "project.workspace-update", { project_id: proposed.id, patch: { work_lanes: custom } });
      const updated = await h.app.inject({ method: "PATCH", url: `/workspace/projects/${proposed.id}`, headers: { cookie: ben, origin: ORIGIN }, payload: patch });
      expect(updated.statusCode, updated.body).toBe(200);
      expect(updated.json().work_lanes).toMatchObject({ preset: "custom", default_lane: "web" });
      const listed = (await h.app.inject({ method: "GET", url: "/workspace/projects", headers: { cookie: ben } })).json().find((p: Json) => p.id === proposed.id);
      expect(listed.work_lanes.lanes.map((l: Json) => l.name)).toEqual(["Web", "Ops"]);
      const seven = Array.from({ length: 7 }, (_, i) => ({ id: `l${i}`, name: `Lane ${i}`, purpose: "x" }));
      const tooMany = await signedPayload(ben, benKey, "project.workspace-update", { project_id: proposed.id, patch: { work_lanes: { preset: "custom", lanes: seven } } });
      const refused = await h.app.inject({ method: "PATCH", url: `/workspace/projects/${proposed.id}`, headers: { cookie: ben, origin: ORIGIN }, payload: tooMany });
      expect(refused.statusCode).toBe(400);
      // Nothing changed.
      expect((await h.db.query("select body->'work_lanes'->>'preset' as preset from projects where id = $1", [proposed.id])).rows[0]?.preset).toBe("custom");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reads a project stored before work lanes existed as the capital-project preset", async () => {
    const id = "prj_lanes-legacy";
    await tx(h.admin, (c) => createProject(c, { id, org_id: LOCAL_ORG, name: "Legacy lanes", mode: "software", default_rigor: "standard", lanes: ["internal"], qa_overlays: [], autonomy_level: 0, status: "active" }, { kind: "human", id: BEN }));
    expect((await h.db.query("select body ? 'work_lanes' as has from projects where id = $1", [id])).rows[0]?.has).toBe(false);
    const listed = (await h.app.inject({ method: "GET", url: "/workspace/projects", headers: { cookie: ben } })).json().find((p: Json) => p.id === id);
    expect(listed.work_lanes.preset).toBe("capital-project");
    expect(listed.work_lanes.lanes.map((l: Json) => l.id)).toEqual(["process", "mechanical", "electrical", "civil", "assurance", "project-controls"]);
  });

  it("preserves concurrent signed edits to distinct workspace projects", async () => {
    const spare = new VirtualAuthenticator();
    expect((await addOwnPasskey(h.app, ben, benKey, spare)).statusCode).toBe(200);
    const first = await signed(ben, benKey, "project.workspace-create", { name: "First workspace edit" });
    const second = await signed(ben, spare, "project.workspace-create", { name: "Second workspace edit" });
    expect(first.statusCode, first.body).toBe(200);
    expect(second.statusCode, second.body).toBe(200);
    const { id: firstId } = first.json();
    const { id: secondId } = second.json();
    const update = async (id: string, key: VirtualAuthenticator, repo: string) => {
      const payload = await signedPayload(ben, key, "project.workspace-update", { project_id: id, patch: { repo } });
      const response = await h.app.inject({
        method: "PATCH", url: `/workspace/projects/${id}`, headers: { cookie: ben, origin: ORIGIN }, payload,
      });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json()).toMatchObject({ id, repo });
    };
    await Promise.all([update(firstId, benKey, "first-repo"), update(secondId, spare, "second-repo")]);
    const projects = await h.app.inject({ method: "GET", url: "/workspace/projects", headers: { cookie: ben } });
    expect(projects.statusCode, projects.body).toBe(200);
    expect(projects.json()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: firstId, repo: "first-repo" }),
      expect.objectContaining({ id: secondId, repo: "second-repo" }),
    ]));
  });

  it("changes workspace settings with a press, and refuses a press that would set a signing policy", async () => {
    const made = await signed(ben, benKey, "project.workspace-create", { name: "Agent picks" });
    expect(made.statusCode, made.body).toBe(200);
    const { id } = made.json();
    const press = (patch: Json) => h.app.inject({
      method: "PATCH", url: `/workspace/projects/${id}`, headers: { cookie: ben, origin: ORIGIN }, payload: { payload: { project_id: id, patch } },
    });
    const picked = await press({ laneAgents: { drafting: "claude", "agent-check": "grok" } });
    expect(picked.statusCode, picked.body).toBe(200);
    expect(picked.json().laneAgents).toEqual({ drafting: "claude", "agent-check": "grok" });
    const repo = await press({ repo: "elsewhere", laneAgents: { drafting: "codex" } });
    expect(repo.statusCode, repo.body).toBe(200);
    expect(repo.json().repo).toBe("elsewhere");
    const policy = await press({ signing_preset: "light" });
    expect(policy.statusCode, policy.body).toBe(400);
    expect(policy.json().message).toMatch(/project\.set-signing-policy/);
  });

  it("turns the install from the lockfile off and on with a press, and leaves it on by default", async () => {
    const made = await signed(ben, benKey, "project.workspace-create", { name: "Setup switch" });
    expect(made.statusCode, made.body).toBe(200);
    const { id } = made.json();
    expect(made.json().setup).toBeUndefined();
    const press = (patch: Json) => h.app.inject({
      method: "PATCH", url: `/workspace/projects/${id}`, headers: { cookie: ben, origin: ORIGIN }, payload: { payload: { project_id: id, patch } },
    });
    const off = await press({ setup: false });
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json().setup).toBe(false);
    // Another pick keeps the switch where it was.
    const picked = await press({ laneAgents: { drafting: "claude" } });
    expect(picked.json().setup).toBe(false);
    const on = await press({ setup: true });
    expect(on.statusCode, on.body).toBe(200);
    expect(on.json().setup).toBeUndefined();
  });

  let project: string;
  it("creates and updates a project and refuses unsafe autonomy", async () => {
    const created = await signed(ben, benKey, "project.create", { name: "Plant", mode: "capital-projects", default_rigor: "standard", lanes: ["internal", "proprietary"], qa_overlays: ["nqa-1"] });
    expect(created.statusCode, created.body).toBe(200);
    project = created.json().id;
    expect(created.json()).toMatchObject({ autonomy_level: 0, status: "active" });
    const updated = await signed(ben, benKey, "project.update", { project_id: project, default_rigor: "high-consequence" });
    expect(updated.json().default_rigor).toBe("high-consequence");
    expect(updated.json().default_context_profile).toBeUndefined();
    const nuclear = await signed(ben, benKey, "project.update", { project_id: project, default_context_profile: "nuclear" });
    expect(nuclear.statusCode, nuclear.body).toBe(200);
    expect(nuclear.json()).toMatchObject({ default_context_profile: "nuclear", default_rigor: "high-consequence" });
    expect((await signed(ben, benKey, "project.update", { project_id: project, default_context_profile: "heavy" })).statusCode).toBe(400);
    expect(nuclear.json().default_workflow).toBeUndefined();
    const flow = await signed(ben, benKey, "project.update", { project_id: project, default_workflow: "pocock-superpowers" });
    expect(flow.statusCode, flow.body).toBe(200);
    expect(flow.json()).toMatchObject({ default_workflow: "pocock-superpowers", default_context_profile: "nuclear" });
    expect((await signed(ben, benKey, "project.update", { project_id: project, default_workflow: "waterfall" })).statusCode).toBe(400);
    expect((await signed(ben, benKey, "project.update", { project_id: project, autonomy_level: 3 })).json().autonomy_level).toBe(0);
    expect((await signed(ben, benKey, "project.set-autonomy", { project_id: project, level: 2 })).json()).toEqual({ project_id: project, autonomy_level: 2 });
    const four = await signed(ben, benKey, "project.set-autonomy", { project_id: project, level: 4 });
    expect(four.json().code).toBe("autonomy-floor");
  });

  it("changes the policy set only through an approved change request, and the policy caps autonomy", async () => {
    const policy = { hardware_attestation_formats: ["packed", "tpm"], settings: { autonomy_ceiling: "1" } };
    const proposed = await unsigned(ben, "policy.propose", { policy, reason: "cap autonomy while piloting", impact: ["all projects"] });
    expect(proposed.statusCode, proposed.body).toBe(200);
    const cr = proposed.json().id;
    const approved = await signed(ben, benKey, "policy.approve", { change_request_id: cr });
    expect(approved.json()).toMatchObject({ version: 1, settings: { autonomy_ceiling: "1" } });
    expect((await signed(ben, benKey, "policy.approve", { change_request_id: cr })).json().code).toBe("not-proposed");
    expect((await signed(ben, benKey, "project.set-autonomy", { project_id: project, level: 2 })).json().code).toBe("autonomy-ceiling");
  });

  it("binds and unbinds a repository", async () => {
    const bound = await signed(ben, benKey, "repo.bind", { project_id: project, url: "https://example.invalid/plant.git", default_branch: "main" });
    expect(bound.statusCode, bound.body).toBe(200);
    expect((await signed(ben, benKey, "repo.unbind", { binding_id: bound.json().id, reason: "moved" })).json().status).toBe("retired");
  });

  it("sets and updates a budget", async () => {
    const b = await signed(ben, benKey, "budget.set", { scope: "project", scope_id: project, mode: "alert", limit: { value: "100", unit: "USD" }, period: "P1M" });
    expect(b.statusCode, b.body).toBe(200);
    // Money cannot be reserved before work starts, so it cannot be hard capped; run time can.
    expect((await signed(ben, benKey, "budget.set", { budget_id: b.json().id, mode: "hard-cap", limit: { value: "80", unit: "USD" } })).json().code).toBe("cap-unenforceable");
    const u = await signed(ben, benKey, "budget.set", { budget_id: b.json().id, mode: "hard-cap", limit: { value: "80", unit: "minute" } });
    expect(u.json()).toMatchObject({ mode: "hard-cap", limit: { value: "80", unit: "minute" }, scope_id: project });
  });

  it("issues and revokes a qualification, and revocation voids pending challenges of that Member", async () => {
    const q = await signed(ben, benKey, "qualification.issue", { member_id: ALICE, licenses: [], disciplines: ["mechanical"], grades: ["general-service"], roles: ["checker"], authorities: [], reason: "checker" });
    expect(q.json()).toMatchObject({ member_id: ALICE, version: 1, roles: ["checker"] });
    await post(alice, "/admin/commands/policy.propose/options", { payload: {} });
    const revoked = await signed(ben, benKey, "qualification.revoke", { member_id: ALICE, reason: "reassigned" });
    expect(revoked.json()).toMatchObject({ version: 2, revoked: true });
    expect((await h.db.query("select count(*)::int as n from challenges where purpose = 'admin' and data->>'member' = $1", [ALICE])).rows[0].n).toBe(0);
    await signed(ben, benKey, "qualification.issue", { member_id: ALICE, licenses: [], disciplines: ["mechanical"], grades: ["general-service"], roles: ["checker"], authorities: [], reason: "back on" });
  });

  it("delegates only a held role, and revokes the delegation", async () => {
    const none = await signed(alice, aliceKey, "delegation.create", { to_member_id: BEN, role: "approver", discipline: "mechanical", starts_on: "2026-11-01", ends_on: "2026-11-15", reason: "x" });
    expect(none.json().code).toBe("role-missing");
    expect((await signed(ben, benKey, "delegation.create", { to_member_id: ALICE, role: "approver", discipline: "electrical", starts_on: "2026-11-01", ends_on: "2026-11-15", reason: "x" })).json().code).toBe("discipline-missing");
    expect((await signed(ben, benKey, "delegation.create", { to_member_id: ALICE, role: "approver", discipline: "mechanical", starts_on: "2026-11-15", ends_on: "2026-11-01", reason: "x" })).json().code).toBe("invalid-dates");
    const d = await signed(ben, benKey, "delegation.create", { to_member_id: ALICE, role: "approver", discipline: "mechanical", starts_on: "2026-11-01", ends_on: "2026-11-15", reason: "leave cover" });
    expect(d.statusCode, d.body).toBe(200);
    expect((await signed(ben, benKey, "delegation.revoke", { delegation_id: d.json().id, reason: "back early" })).json().revoked).toBe(true);
    expect((await signed(ben, benKey, "delegation.revoke", { delegation_id: d.json().id, reason: "again" })).json().code).toBe("already-revoked");
  });

  it("suspends and reactivates a Member, never the last administrator", async () => {
    expect((await signed(ben, benKey, "member.suspend", { member_id: BEN, reason: "x" })).json().code).toBe("last-administrator");
    expect((await signed(ben, benKey, "member.suspend", { member_id: ALICE, reason: "leave" })).json().status).toBe("suspended");
    // Suspension ends the session at once.
    const blocked = await unsigned(alice, "policy.propose", {});
    expect(blocked.statusCode).toBe(401);
    expect((await signed(ben, benKey, "member.reactivate", { member_id: ALICE, reason: "back" })).json().status).toBe("active");
    alice = await logIn(h.app, aliceKey);
  });

  it("revokes a passkey, never the last one, and a revoked passkey cannot sign in", async () => {
    const own = (await h.db.query<{ id: string }>("select id from credentials where user_name = 'alice'")).rows[0]!.id;
    expect((await signed(alice, aliceKey, "credential.revoke", { credential_id: own, reason: "lost" })).json().code).toBe("last-credential");
    const spare = new VirtualAuthenticator();
    expect((await addOwnPasskey(h.app, alice, aliceKey, spare)).statusCode).toBe(200);
    const r = await signed(alice, aliceKey, "credential.revoke", { credential_id: own, reason: "replaced" });
    expect(r.json()).toMatchObject({ revoked: true, version: 2 });
    const o = await h.app.inject({ method: "POST", url: "/auth/login/options", headers: { origin: ORIGIN } });
    expect(o.json().options.allowCredentials.map((c: { id: string }) => c.id)).not.toContain(own);
    const login = await h.app.inject({ method: "POST", url: "/auth/login/verify", headers: { origin: ORIGIN }, payload: aliceKey.assert(o.json().options) as object });
    expect(login.statusCode).toBe(401);
  });

  it("removes a Member: delegations end, sessions end, the membership is retired", async () => {
    const d = await signed(ben, benKey, "delegation.create", { to_member_id: ALICE, role: "checker", discipline: "mechanical", starts_on: "2026-11-01", ends_on: "2026-11-15", reason: "cover" });
    const removed = await signed(ben, benKey, "member.remove", { member_id: ALICE, reason: "left the company" });
    expect(removed.json()).toMatchObject({ status: "retired", delegations_revoked: 1 });
    expect((await h.db.query("select 1 from delegation_revocations where delegation_id = $1", [d.json().id])).rowCount).toBe(1);
    expect((await h.app.inject({ method: "GET", url: "/admin", headers: { cookie: alice } })).statusCode).toBe(401);
    expect((await signed(ben, benKey, "member.reactivate", { member_id: ALICE, reason: "x" })).json().code).toBe("member-retired");
  });

  it("enrolls a Member and refuses a second organization for now", async () => {
    const enrolled = (await signed(ben, benKey, "member.enroll", { user_name: "dana", display_name: "Dana" })).json();
    expect(enrolled.member).toMatchObject({ id: memberIdFor("dana"), status: "active" });
    expect(enrolled.invitation.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await signed(ben, benKey, "org.create", { name: "Second" })).json().code).toBe("multi-organization-later");
  });

  it("records every administrative command as an event and the chain verifies", async () => {
    const { verifyChain } = await import("../src/events.js");
    const n = (await h.db.query("select count(*)::int as n from events where body->>'type' = 'admin.command'")).rows[0].n;
    expect(n).toBeGreaterThan(15);
    expect((await verifyChain(h.db)).ok).toBe(true);
  });
});

describe("review findings", () => {
  let carol: string;
  const carolKey = new VirtualAuthenticator({ fixedCounter: true });
  const CAROL = memberIdFor("carol");

  it("SEC-01: a signed-in Member cannot register a passkey for anyone else, or without signing first", async () => {
    carol = await addPerson("carol", carolKey);
    const asCarol = (payload: unknown) => post(carol, "/auth/register/options", payload);
    expect((await asCarol({ name: "ben" })).json().code).toBe("own-account-only");
    expect((await asCarol({})).json().code).toBe("step-up-required");
    const s = await post(ben, "/auth/step-up/options", {});
    expect((await asCarol({ step_up: benKey.assert(s.json().options) })).json().code).toBe("step-up-failed");
  });

  it("SEC-01: an invitation works once and expires", async () => {
    const r = await signed(ben, benKey, "member.enroll", { user_name: "erin" });
    const token = r.json().invitation.token;
    await registerWithInvitation(h.app, token, new VirtualAuthenticator());
    const again = await h.app.inject({ method: "POST", url: "/auth/register/options", headers: { origin: ORIGIN }, payload: { invitation: token } });
    expect(again.json().code).toBe("invitation-invalid");
    const late = await signed(ben, benKey, "member.enroll", { user_name: "gina" });
    await h.admin.query("update member_invitations set expires_at = now() - interval '1 minute' where member_id = $1 and used_at is null", [memberIdFor("gina")]);
    const expired = await h.app.inject({ method: "POST", url: "/auth/register/options", headers: { origin: ORIGIN }, payload: { invitation: late.json().invitation.token } });
    expect(expired.json().code).toBe("invitation-invalid");
  });

  it("SEC-02: a qualification in another organization cannot be revoked from this one", async () => {
    await h.admin.query(`insert into organizations (body) values ('{"id":"org_other","name":"Other","status":"suspended"}')`);
    const other = memberIdFor("outsider");
    await h.admin.query("insert into members (body) values ($1)", [{ id: other, org_id: "org_other", user_name: "outsider", display_name: "Outsider", status: "active" }]);
    expect((await signed(ben, benKey, "qualification.revoke", { member_id: other, reason: "x" })).json().code).toBe("not-found");
  });

  it("SEC-03: bootstrap is used up once the first administrator exists", async () => {
    const r = await signed(carol, carolKey, "qualification.issue", fullQualification(CAROL));
    expect(r.json().code).toBe("authority-missing");
  });

  it("SEC-04: reissuing a qualification cannot drop the last administrator", async () => {
    const q = { ...fullQualification(BEN), authorities: ["policy"], reason: "drop admin" };
    expect((await signed(ben, benKey, "qualification.issue", q)).json().code).toBe("last-administrator");
  });

  it("SEC-05: two administrators suspending each other at once leaves one administrator", async () => {
    await signed(ben, benKey, "qualification.issue", { ...fullQualification(CAROL), reason: "second administrator" });
    const payloadA = { member_id: CAROL, reason: "a" }, payloadB = { member_id: BEN, reason: "b" };
    const oa = await post(ben, "/admin/commands/member.suspend/options", { payload: payloadA });
    const ob = await post(carol, "/admin/commands/member.suspend/options", { payload: payloadB });
    const [ra, rb] = await Promise.all([
      post(ben, "/admin/commands/member.suspend", { payload: payloadA, assertion: benKey.assert(oa.json().options) }),
      post(carol, "/admin/commands/member.suspend", { payload: payloadB, assertion: carolKey.assert(ob.json().options) }),
    ]);
    const codes = [ra, rb].map((r) => (r.statusCode === 200 ? "ok" : r.json().code));
    // The first to take the lock suspends the other, whose request then finds itself inactive.
    expect(codes.filter((x) => x === "ok")).toHaveLength(1);
    expect(["last-administrator", "signed-out", "member-inactive", "signature-revoked", "signature-required"]).toContain(codes.find((x) => x !== "ok"));
    const admins = (await h.db.query("select count(*)::int as n from members where id in ($1, $2) and body->>'status' = 'active'", [BEN, CAROL])).rows[0].n;
    expect(admins).toBe(1);
  });

  it("SEC-07: a suspended Member's session and fresh sign-in are refused", async () => {
    const suspended = (await h.db.query("select id from members where id in ($1, $2) and body->>'status' = 'suspended'", [BEN, CAROL])).rows[0].id;
    const [cookie, key] = suspended === CAROL ? [carol, carolKey] : [ben, benKey];
    expect((await h.app.inject({ method: "GET", url: "/admin", headers: { cookie } })).statusCode).toBe(401);
    const o = await h.app.inject({ method: "POST", url: "/auth/login/options", headers: { origin: ORIGIN } });
    const login = await h.app.inject({ method: "POST", url: "/auth/login/verify", headers: { origin: ORIGIN }, payload: key.assert(o.json().options) as object });
    expect(login.statusCode).toBe(401);
    // Restore: the remaining administrator reactivates the other and signs back in.
    const [adminCookie, adminKey] = suspended === CAROL ? [ben, benKey] : [carol, carolKey];
    expect((await signed(adminCookie, adminKey, "member.reactivate", { member_id: suspended, reason: "restore" })).json().status).toBe("active");
    const o2 = await h.app.inject({ method: "POST", url: "/auth/login/options", headers: { origin: ORIGIN } });
    const back = await h.app.inject({ method: "POST", url: "/auth/login/verify", headers: { origin: ORIGIN }, payload: key.assert(o2.json().options) as object });
    expect(back.statusCode).toBe(200);
    const cookieBack = `cr_session=${back.cookies.find((c) => c.name === "cr_session")!.value}`;
    if (suspended === CAROL) carol = cookieBack; else ben = cookieBack;
  });

  it("SEC-09: a signature obtained before a revocation cannot be redeemed after it", async () => {
    const payload = { name: "Late project", mode: "general", default_rigor: "quick", lanes: ["internal"], qa_overlays: [] };
    const o = await post(carol, "/admin/commands/project.create/options", { payload });
    const assertion = carolKey.assert(o.json().options);
    await signed(ben, benKey, "qualification.revoke", { member_id: CAROL, reason: "no longer an administrator" });
    const r = await post(carol, "/admin/commands/project.create", { payload, assertion });
    expect(r.statusCode).toBe(403);
    expect(["passkey-expired", "passkey-unknown", "authority-missing"]).toContain(r.json().code);
  });

  it("SEC-15: a replayed signature is refused even when the passkey counter stays at zero", async () => {
    const payload = { theme_id: "corner-cafe" };
    const o = await post(carol, "/admin/commands/delegation.revoke/options", { payload });
    const assertion = carolKey.assert(o.json().options);
    await post(carol, "/admin/commands/delegation.revoke", { payload, assertion });
    const again = await post(carol, "/admin/commands/delegation.revoke", { payload, assertion });
    expect(again.json().code).toBe("passkey-expired");
  });

  it("SEC-12: one change request is approved once, even when approved twice at the same moment", async () => {
    const cr = (await unsigned(ben, "policy.propose", { policy: { hardware_attestation_formats: ["packed"], settings: { autonomy_ceiling: "2" } }, reason: "relax" })).json().id;
    const payload = { change_request_id: cr };
    const [o1, o2] = [await post(ben, "/admin/commands/policy.approve/options", { payload }), await post(ben, "/admin/commands/policy.approve/options", { payload })];
    const [r1, r2] = await Promise.all([
      post(ben, "/admin/commands/policy.approve", { payload, assertion: benKey.assert(o1.json().options) }),
      post(ben, "/admin/commands/policy.approve", { payload, assertion: benKey.assert(o2.json().options) }),
    ]);
    // The two signatures carry rising counters, so the passkey check can refuse the second before
    // the approval does. Either way exactly one approval goes through.
    const codes = [r1, r2].map((r) => (r.statusCode === 200 ? "ok" : r.json().code));
    expect(codes.filter((c) => c === "ok")).toHaveLength(1);
    expect(["not-proposed", "passkey-overtaken", "passkey-counter"]).toContain(codes.find((c) => c !== "ok"));
  });

  it("SEC-13: policy settings are typed; unknown or invalid values are refused", async () => {
    expect((await unsigned(ben, "policy.propose", { policy: { settings: { autonomy_ceiling: "invalid" } }, reason: "x" })).json().code).toBe("invalid-setting");
    expect((await unsigned(ben, "policy.propose", { policy: { settings: { autonomy_ceilng: "1" } }, reason: "x" })).json().code).toBe("unknown-setting");
  });

  it("SEC-14: expected refusals are answers, not server errors", async () => {
    const dup = await signed(ben, benKey, "member.enroll", { user_name: "carol" });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe("conflict");
    const badRepo = await signed(ben, benKey, "repo.bind", { project_id: "prj_missing", url: "https://example.invalid/x.git", default_branch: "main" });
    expect(badRepo.statusCode).toBeLessThan(500);
  });
});

describe("review round 2", () => {
  const frank = new VirtualAuthenticator();
  const FRANK = memberIdFor("frank");
  let frankCookie: string;

  it("invitations are only for a first passkey: an account with one cannot be taken over", async () => {
    frankCookie = await addPerson("frank", frank);
    const r = await signed(ben, benKey, "member.invite", { member_id: FRANK });
    expect(r.json().code).toBe("member-has-passkey");
    // An invitation issued earlier cannot be redeemed once the member has a passkey.
    await h.admin.query(
      "insert into member_invitations (token_hash, member_id, org_id, issued_by, expires_at) values (encode(sha256('stale-token'), 'hex'), $1, 'org_local', $2, now() + interval '1 day')",
      [FRANK, BEN]);
    const o = await h.app.inject({ method: "POST", url: "/auth/register/options", headers: { origin: ORIGIN }, payload: { invitation: "stale-token" } });
    const v = await h.app.inject({ method: "POST", url: "/auth/register/verify", headers: { origin: ORIGIN }, payload: new VirtualAuthenticator().register(o.json().options) as object });
    expect(v.statusCode).toBe(403);
    expect(v.json().code).toBe("registration-refused");
  });

  it("a pending passkey addition dies with the suspension of its member", async () => {
    const s = await post(frankCookie, "/auth/step-up/options", {});
    const o = await post(frankCookie, "/auth/register/options", { step_up: frank.assert(s.json().options) });
    expect(o.statusCode).toBe(200);
    await signed(ben, benKey, "member.suspend", { member_id: FRANK, reason: "investigation" });
    const v = await h.app.inject({ method: "POST", url: "/auth/register/verify", headers: { origin: ORIGIN }, payload: new VirtualAuthenticator().register(o.json().options) as object });
    expect(v.statusCode).toBeGreaterThanOrEqual(400);
    expect(v.statusCode).toBeLessThan(500);
    expect((await h.db.query("select count(*)::int as n from credentials where user_name = 'frank'")).rows[0].n).toBe(1);
    await signed(ben, benKey, "member.reactivate", { member_id: FRANK, reason: "cleared" });
    frankCookie = await logIn(h.app, frank);
  });

  it("revocation voids every challenge issued to the person, not only administrative ones", async () => {
    await post(frankCookie, "/auth/step-up/options", {});
    await signed(ben, benKey, "qualification.issue", { member_id: FRANK, licenses: [], disciplines: ["mechanical"], grades: ["general-service"], roles: ["checker"], authorities: [], reason: "checker" });
    expect((await h.db.query("select count(*)::int as n from challenges where data->>'issued_to' = 'frank'")).rows[0].n).toBeGreaterThan(0);
    await signed(ben, benKey, "qualification.revoke", { member_id: FRANK, reason: "reassigned" });
    expect((await h.db.query("select count(*)::int as n from challenges where data->>'issued_to' = 'frank'")).rows[0].n).toBe(0);
  });

  it("a null policy setting is refused, not a server error", async () => {
    const r = await unsigned(ben, "policy.propose", { policy: { settings: null }, reason: "x" });
    expect(r.statusCode).toBe(400);
  });

  it("a replay is refused after a successful first use, with a passkey whose counter stays at zero", async () => {
    const zero = new VirtualAuthenticator({ fixedCounter: true });
    expect((await addOwnPasskey(h.app, ben, benKey, zero)).statusCode).toBe(200);
    const payload = { name: "Zero counter project", mode: "general", default_rigor: "quick", lanes: ["internal"], qa_overlays: [] };
    const o = await post(ben, "/admin/commands/project.create/options", { payload });
    const assertion = zero.assert(o.json().options);
    expect((await post(ben, "/admin/commands/project.create", { payload, assertion })).statusCode).toBe(200);
    expect((await post(ben, "/admin/commands/project.create", { payload, assertion })).json().code).toBe("passkey-expired");
  });

  it("two passkeys revoked at once never leaves a member with none", async () => {
    const second = new VirtualAuthenticator();
    expect((await addOwnPasskey(h.app, frankCookie, frank, second)).statusCode).toBe(200);
    const ids = (await h.db.query<{ id: string }>("select id from credentials where user_name = 'frank' order by created_at")).rows.map((r) => r.id);
    expect(ids).toHaveLength(2);
    const payloads = ids.map((credential_id) => ({ credential_id, reason: "rotate" }));
    const opts: { json: () => { options: never } }[] = [];
    for (const p of payloads) opts.push(await post(frankCookie, "/admin/commands/credential.revoke/options", { payload: p }));
    const results = await Promise.all(payloads.map((p, i) => post(frankCookie, "/admin/commands/credential.revoke", { payload: p, assertion: (i === 0 ? second : frank).assert(opts[i]!.json().options) })));
    const codes = results.map((r) => (r.statusCode === 200 ? "ok" : r.json().code));
    expect(codes.filter((c) => c === "ok")).toHaveLength(1);
    const usable = (await h.db.query(
      `select count(*)::int as n from (select distinct on (credential_id) body from authenticator_credentials where member_id = $1 order by credential_id, version desc) x
        where (body->>'revoked')::boolean is not true`, [FRANK])).rows[0].n;
    expect(usable).toBe(1);
  });

  it("a removed member cannot sign in again with a passkey that was never revoked", async () => {
    await signed(ben, benKey, "member.remove", { member_id: FRANK, reason: "left" });
    const o = await h.app.inject({ method: "POST", url: "/auth/login/options", headers: { origin: ORIGIN } });
    const login = await h.app.inject({ method: "POST", url: "/auth/login/verify", headers: { origin: ORIGIN }, payload: frank.assert(o.json().options) as object });
    expect(login.statusCode).toBe(401);
  });
});

describe("review round 3", () => {
  it("a challenge issued to one person cannot be answered with another person's passkey", async () => {
    const harry = new VirtualAuthenticator();
    const harryCookie = await addPerson("harry", harry);
    const s = await post(harryCookie, "/auth/step-up/options", {});
    // Ben's passkey answers Harry's challenge, submitted from Ben's session: refused.
    const r = await post(ben, "/auth/register/options", { step_up: benKey.assert(s.json().options) });
    expect(r.statusCode).toBe(403);
    // The same holds for an administrative challenge, for the same command and payload.
    const payload = { name: "Crossed", mode: "general", default_rigor: "quick", lanes: ["internal"], qa_overlays: [] };
    const o = await post(harryCookie, "/admin/commands/project.create/options", { payload });
    const crossed = await post(ben, "/admin/commands/project.create", { payload, assertion: benKey.assert(o.json().options) });
    expect(crossed.json().code).toBe("passkey-other-person");
  });

  it("a policy setting named after a built in property is refused, not a server error", async () => {
    const r = await unsigned(ben, "policy.propose", { policy: { settings: { toString: "1" } }, reason: "x" });
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe("unknown-setting");
  });
});

describe("the administration registry", () => {
  it("lists each record as it stands now, for the Policies and Administration forms (plan task 5.4)", async () => {
    const waiting = await unsigned(ben, "policy.propose", { policy: { hardware_attestation_formats: [], settings: { budget_near_percent: "80" } }, reason: "alert budgets at 80" });
    expect(waiting.statusCode, waiting.body).toBe(200);
    const r = await h.app.inject({ method: "GET", url: "/admin", headers: { cookie: ben } });
    expect(r.statusCode, r.body).toBe(200);
    const reg = r.json().registry;
    // The formats signing accepts now: the approved policy's.
    expect(r.json().hardware_formats_in_force).toEqual(r.json().policy.hardware_attestation_formats);
    // Each Member's current qualification only, never an earlier version.
    const byMember = (id: string) => reg.qualifications.filter((q: Json) => q.member_id === id);
    expect(byMember(ALICE)).toHaveLength(1);
    const latest = (await h.db.query<{ v: number }>("select max(version)::int as v from signer_qualifications where member_id = $1", [ALICE])).rows[0]!.v;
    expect(byMember(ALICE)[0].version).toBe(latest);
    // Each passkey once, its current record, with when it was registered.
    const ids = reg.credentials.map((c: Json) => c.credential_id);
    expect(new Set(ids).size).toBe(ids.length);
    const usable = reg.credentials.filter((c: Json) => c.member_id === BEN && !c.revoked);
    expect(usable.length).toBeGreaterThan(0);
    for (const c of reg.credentials) expect(Number.isNaN(Date.parse(c.registered_at))).toBe(false);
    // Delegations say whether they were revoked; change requests list only those waiting on approval.
    for (const d of reg.delegations) expect(typeof d.revoked).toBe("boolean");
    expect(reg.change_requests.map((c: Json) => c.id)).toContain(waiting.json().id);
    expect(reg.change_requests.every((c: Json) => c.status === "proposed")).toBe(true);
    expect(reg.bindings.length).toBeGreaterThan(0);
    expect(reg.budgets.every((b: Json) => b.status !== "retired")).toBe(true);
    // Only this organization's records (Control Rod holds one active organization; see migration 009).
    const org = (await h.db.query<{ id: string }>("select tenancy_sole_org() as id")).rows[0]!.id;
    for (const rows of [reg.qualifications, reg.credentials, reg.delegations, reg.bindings, reg.change_requests, reg.budgets])
      for (const x of rows) expect(x.org_id).toBe(org);
  });

  it("shows a Member without administrator authority only their own passkeys, and no one license numbers, reasons or attestation evidence", async () => {
    const rita = await addPerson("rita", new VirtualAuthenticator());
    const r = await h.app.inject({ method: "GET", url: "/admin", headers: { cookie: rita } });
    expect(r.statusCode, r.body).toBe(200);
    const reg = r.json().registry;
    expect(reg.credentials.length).toBeGreaterThan(0);
    for (const c of reg.credentials) {
      expect(c.member_id).toBe(memberIdFor("rita"));
      expect(Object.keys(c).sort()).toEqual(["credential_id", "hardware", "id", "member_id", "org_id", "registered_at", "revoked"]);
    }
    for (const q of reg.qualifications) expect(Object.keys(q).sort()).toEqual(["authorities", "disciplines", "grades", "member_id", "org_id", "revoked", "roles", "version"]);
    // Delegations without their reasons; at least one exists by now.
    expect(reg.delegations.length).toBeGreaterThan(0);
    for (const d of reg.delegations) expect(d.reason).toBeUndefined();
    // Hardware eligibility as signing decides it now, under the policy in force.
    for (const c of reg.credentials) expect(c.hardware).toBe((await currentFloor(h.db, c.credential_id)).eligible);
    // An administrator sees everyone's.
    const all = (await h.app.inject({ method: "GET", url: "/admin", headers: { cookie: ben } })).json().registry;
    const owners = new Set(all.credentials.map((c: Json) => c.member_id));
    expect(owners.has(BEN) && owners.has(memberIdFor("rita"))).toBe(true);
  });

  it("refuses to leave no Member able to issue qualifications, even by ordinary replacement", async () => {
    // Ben is, by now, the only active Member with both administrator and policy authority.
    const issuers = (await h.db.query<{ member_id: string }>(
      `select q.body->>'member_id' as member_id from (select distinct on (id) body from signer_qualifications order by id, version desc) q
         join members m on m.id = q.body->>'member_id'
        where m.body->>'status' = 'active' and not (q.body->>'revoked')::boolean is true
          and q.body->'authorities' ? 'administrator' and q.body->'authorities' ? 'policy'`)).rows.map((r) => r.member_id);
    expect(issuers).toEqual([BEN]);
    const r = await signed(ben, benKey, "qualification.issue", { ...fullQualification(BEN), authorities: ["administrator"], reason: "drop policy" });
    expect(r.statusCode, r.body).toBe(409);
    // Its own code, with advice that actually lifts it.
    expect(r.json()).toMatchObject({ code: "last-qualification-issuer", message: expect.stringMatching(/only such a Member can issue qualifications/),
      change: "Issue another active member a qualification with both administrator and policy authority first." });
  });

  it("is refused to anyone not signed in", async () => {
    expect((await h.app.inject({ method: "GET", url: "/admin" })).statusCode).toBe(401);
  });
});
