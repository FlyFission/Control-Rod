import { execFileSync, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CardTerminals, type SpawnFn } from "../src/card-terminals.js";
import { clearRepoFolders } from "../src/repo-folders.js";
import { CLI_TOKEN, DAEMON_TOKEN, type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/** The card terminal routes: who may open one, where it opens, and the stream (card-terminals.ts). */
let h: Harness;
let ben: string;
const key = new VirtualAuthenticator();
const spawned: { args: string[]; cwd?: string; stdin: PassThrough; stdout: PassThrough; child: EventEmitter }[] = [];
const spawn: SpawnFn = (_cmd, args, options) => {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), killed: [] as string[], kill(sig: string) { this.killed.push(sig); return true; } });
  spawned.push({ args, cwd: options.cwd as string, stdin: child.stdin, stdout: child.stdout, child });
  return child as unknown as ChildProcess;
};

const post = (url: string, payload: unknown, headers: Record<string, string> = { cookie: ben, origin: ORIGIN }) =>
  h.app.inject({ method: "POST", url, headers, payload: payload as object });
async function signed(name: string, payload: Record<string, unknown>) {
  const o = await post(`/admin/commands/${name}/options`, { payload });
  expect(o.statusCode, o.body).toBe(200);
  return post(`/admin/commands/${name}`, { payload, assertion: key.assert(o.json().options) });
}

/** Runs a capture's intake on the test runtime and returns the package it drafted. */
async function intake(captureId: string): Promise<string> {
  await h.admin.query("update runs set status = 'stopped' where status = 'queued' and package_id <> $1", [captureId]);
  const r = await h.app.inject({ method: "POST", url: "/runner/claim", headers: daemonHeaders, payload: { runtimes: ["fake", "claude", "codex"], supports_checkouts: true } });
  expect(r.statusCode, r.body).toBe(200);
  const job = r.json();
  expect(job.run.package_id).toBe(captureId);
  claims.set(job.run.id, job.claim.token);
  const draft = {
    schema_version: "0.1.0", id: "HEALTH", revision: 0, title: "Health check", project: "PRJ-TEST", mode: "software", status: "draft",
    rigor_mode: "standard", data_lane: "internal", objective: "Add a health check", deliverables: [{ id: "HEALTH-D1", type: "report", format: ["md"] }],
    design_inputs: [], agent_assignment: [{ role: "general-author", agent_baseline: "author", baseline_revision: 0 }],
    acceptance_criteria: ["The check exists"],
    verification: { method: "agent-pre-check", verifier: "checker", verifier_receives: ["deliverables"],
      required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false } },
  };
  const url = `/runner/runs/${job.run.id}/complete`;
  const done = await h.app.inject({ method: "POST", url, headers: daemonHeaders,
    payload: withClaim(url, { status: "succeeded", outputs: [{ name: "packages/HEALTH.json", content_base64: b64(JSON.stringify(draft)) }] }) });
  expect(done.statusCode, done.body).toBe(200);
  return (await h.db.query<{ id: string }>("select id from packages where capture_id = $1", [captureId])).rows[0]!.id;
}

let scratch: string;
let cardPackage: string;
let cardFolder: string;
let plainPackage: string;
const saved = new Map<string, string | undefined>();

beforeAll(async () => {
  for (const k of ["HOME", "CONTROLROD_HOME", "CONTROLROD_WORKSPACE_ROOT"]) saved.set(k, process.env[k]);
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "cr-term-")));
  process.env.HOME = join(scratch, "home");
  mkdirSync(process.env.HOME);
  process.env.CONTROLROD_HOME = join(scratch, "crhome");
  delete process.env.CONTROLROD_WORKSPACE_ROOT;
  h = await startHarness({ cardTerminals: new CardTerminals({ spawn, binary: () => "/opt/cr/controlrod", env: () => ({}) }) });
  ben = await signIn(h.app, key);
  await h.db.query("delete from settings where key = 'repo_folders'").catch(() => undefined);
  clearRepoFolders();
  const drive = join(scratch, "repos");
  const repo = join(drive, "app");
  mkdirSync(repo, { recursive: true });
  const g = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "T");
  writeFileSync(join(repo, "README.md"), "hello\n");
  g("add", ".");
  g("commit", "-q", "-m", "first");
  expect((await signed("settings.repo-folders", { folders: [drive] })).statusCode).toBe(200);
  const made = await signed("project.workspace-create", { name: "app", repo: "app", workspaceRoot: drive, signing_preset: "balanced" });
  expect(made.statusCode, made.body).toBeLessThan(300);
  const r = await post("/prompt", { repo_path: repo, text: "Add a health check" });
  expect(r.statusCode, r.body).toBe(201);
  const capture = r.json().card_id as string;
  cardPackage = await intake(capture);
  cardFolder = (await h.admin.query<{ path: string }>("select body->'checkout'->>'path' as path from captures where id = $1", [capture])).rows[0]!.path;
  const plain = await post("/captures", { text: "Write a short note about the plant", lane: "internal" });
  expect(plain.statusCode, plain.body).toBe(201);
  plainPackage = await intake(plain.json().id);
}, 180_000);

afterAll(async () => {
  await h?.stop();
  for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  clearRepoFolders();
  rmSync(scratch, { recursive: true, force: true });
});

describe("card terminal routes", () => {
  it("opens the terminal in the card's own worktree, and reuses it", async () => {
    const r = await post(`/packages/${cardPackage}/terminal`, { cols: 90, rows: 20 });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ package_id: cardPackage, folder: cardFolder, running: true });
    expect(cardFolder).toContain(join(".worktrees", "app"));
    expect(spawned.at(-1)!.args).toEqual(["pty", "--cwd", cardFolder, "--cols", "90", "--rows", "20"]);
    const again = await post(`/packages/${cardPackage}/terminal`, {});
    expect(again.json().id).toBe(r.json().id);
  });

  it("types into it, resizes it and closes it", async () => {
    const { id } = (await post(`/packages/${cardPackage}/terminal`, {})).json();
    const helper = spawned.at(-1)!;
    const lines: string[] = [];
    helper.stdin.on("data", (b: Buffer) => lines.push(...b.toString().split("\n").filter(Boolean)));
    expect((await post(`/terminals/${id}/input`, { data: "ls\n" })).statusCode).toBe(204);
    expect((await post(`/terminals/${id}/resize`, { cols: 120, rows: 40 })).statusCode).toBe(204);
    expect((await post(`/terminals/${id}/resize`, { cols: 0, rows: 40 })).statusCode).toBe(400);
    // The status bar: the card's worktree branch, its agent, and the folder's actions.
    const st = await h.app.inject({ method: "GET", url: `/terminals/${id}/status`, headers: { cookie: ben } });
    expect(st.statusCode, st.body).toBe(200);
    expect(st.json().git?.branch).toBeTruthy();
    expect(st.json()).toHaveProperty("agent");
    expect(Array.isArray(st.json().run) && Array.isArray(st.json().resume)).toBe(true);
    await new Promise((r) => setImmediate(r));
    expect(lines.map((l) => JSON.parse(l))).toEqual([{ i: "ls\n" }, { r: [120, 40] }]);
    const del = await h.app.inject({ method: "DELETE", url: `/terminals/${id}`, headers: { cookie: ben, origin: ORIGIN } });
    expect(del.statusCode).toBe(204);
    expect(helper.stdin.writableEnded).toBe(true);
    expect((helper.child as unknown as { killed: string[] }).killed).toEqual(["SIGTERM"]);
    expect((await h.app.inject({ method: "GET", url: `/terminals/${id}`, headers: { cookie: ben } })).statusCode).toBe(404);
  });

  it("streams the scrollback and the ending as events", async () => {
    const { id } = (await post(`/packages/${cardPackage}/terminal`, {})).json();
    const helper = spawned.at(-1)!;
    helper.stdout.write("hello from the shell\r\n");
    await new Promise((r) => setImmediate(r));
    helper.child.emit("close", 0);
    const s = await h.app.inject({ method: "GET", url: `/terminals/${id}/stream`, headers: { cookie: ben }, payloadAsStream: true });
    expect(s.statusCode).toBe(200);
    expect(s.headers["content-type"]).toContain("text/event-stream");
    let text = "";
    for await (const chunk of s.stream()) {
      text += chunk.toString();
      if (text.includes("event: exit")) break;
    }
    const out = /event: out\ndata: (.+)\n/.exec(text)![1]!;
    expect(Buffer.from(out, "base64").toString()).toBe("hello from the shell\r\n");
    expect(text).toContain('event: exit\ndata: {"code":0}');
  });

  it("says whether a card has a folder, and which terminal is open there", async () => {
    const get = (id: string) => h.app.inject({ method: "GET", url: `/packages/${id}/terminal`, headers: { cookie: ben } });
    const plain = await get(plainPackage);
    expect(plain.statusCode).toBe(200);
    expect(plain.json()).toMatchObject({ folder: null, terminal: null });
    expect(plain.json().reason).toMatch(/no folder of its own/);
    const card = (await get(cardPackage)).json();
    expect(card.folder).toBe(cardFolder);
    const opened = (await post(`/packages/${cardPackage}/terminal`, {})).json();
    expect((await get(cardPackage)).json().terminal).toMatchObject({ id: opened.id, running: true });
    expect((await get("does-not-exist")).statusCode).toBe(404);
  });

  it("refuses a card that has no folder of its own", async () => {
    const r = await post(`/packages/${plainPackage}/terminal`, {});
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("no-card-folder");
  });

  it("is only for a signed-in browser session: no sign-in, the daemon's token or the command line's token are refused", async () => {
    const n = spawned.length;
    expect((await h.app.inject({ method: "POST", url: `/packages/${cardPackage}/terminal`, headers: { origin: ORIGIN }, payload: {} })).statusCode).toBe(401);
    expect((await post(`/packages/${cardPackage}/terminal`, {}, { authorization: `Bearer ${DAEMON_TOKEN}` })).statusCode).toBe(403);
    expect([401, 403]).toContain((await post(`/packages/${cardPackage}/terminal`, {}, { authorization: `Bearer ${CLI_TOKEN}` })).statusCode);
    // A page on another site cannot open one with the person's cookie.
    expect((await post(`/packages/${cardPackage}/terminal`, {}, { cookie: ben, origin: "http://localhost:9999" })).statusCode).toBe(403);
    expect(spawned.length).toBe(n);
  });

  it("answers 404 for a card that does not exist and for someone else's terminal id", async () => {
    expect((await post(`/packages/does-not-exist/terminal`, {})).statusCode).toBe(404);
    expect((await post(`/terminals/${"0".repeat(32)}/input`, { data: "x" })).statusCode).toBe(404);
  });
});
