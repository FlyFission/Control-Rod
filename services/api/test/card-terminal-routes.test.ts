import { execFileSync, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CardTerminals, PROMPT_DIR_ENV, type SpawnFn } from "../src/card-terminals.js";
import { cardAgent } from "../src/terminal-status.js";
import { clearRepoFolders } from "../src/repo-folders.js";
import { CLI_TOKEN, DAEMON_TOKEN, type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, registerWithInvitation, signIn, startHarness, withClaim } from "./harness.js";

/** The card terminal routes: who may open one, where it opens, and the stream (card-terminals.ts). */
let h: Harness;
let ben: string;
const key = new VirtualAuthenticator();
const spawned: { args: string[]; cwd?: string; env?: NodeJS.ProcessEnv | undefined; stdin: PassThrough; stdout: PassThrough; child: EventEmitter }[] = [];
const spawn: SpawnFn = (_cmd, args, options) => {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), killed: [] as string[], kill(sig: string) { this.killed.push(sig); return true; } });
  spawned.push({ args, cwd: options.cwd as string, env: options.env, stdin: child.stdin, stdout: child.stdout, child });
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

/** Opens the terminal's socket as Ben's browser would (his cookie, the app's origin) unless told otherwise. */
const socket = (id: string, headers: Record<string, string> = { cookie: ben, origin: ORIGIN }) => h.app.injectWS(`/terminals/${id}/socket`, { headers: { host: "localhost:7300", ...headers } });
async function until(ok: () => boolean) {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
}

let scratch: string;
let cardPackage: string;
let cardFolder: string;
let plainPackage: string;
let repoPath: string;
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
  repoPath = repo;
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
  // Worded so it still goes through intake (a plain "Add ..." skips it, #376).
  const r = await post("/prompt", { repo_path: repo, text: "The app needs a health check" });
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
    const ws = await socket(id);
    const notes: string[] = [];
    ws.on("message", (d: Buffer, binary: boolean) => void (binary || notes.push(JSON.parse(d.toString()).note)));
    ws.send(JSON.stringify({ i: "ls\n" }));
    ws.send(JSON.stringify({ r: [120, 40] }));
    ws.send(JSON.stringify({ r: [0, 40] }));
    ws.send(JSON.stringify({ i: 42 }));
    await until(() => notes.length === 2);
    expect(notes[0]).toMatch(/whole columns/);
    expect(notes[1]).toMatch(/as a string/);
    // The status bar: the card's worktree branch, its agent, and the folder's actions.
    const st = await h.app.inject({ method: "GET", url: `/terminals/${id}/status`, headers: { cookie: ben } });
    expect(st.statusCode, st.body).toBe(200);
    expect(st.json().git?.branch).toBeTruthy();
    expect(st.json()).toHaveProperty("agent");
    expect(Array.isArray(st.json().run) && Array.isArray(st.json().resume)).toBe(true);
    await until(() => lines.length === 2);
    expect(lines.map((l) => JSON.parse(l))).toEqual([{ i: "ls\n" }, { r: [120, 40] }]);
    ws.terminate();
    const del = await h.app.inject({ method: "DELETE", url: `/terminals/${id}`, headers: { cookie: ben, origin: ORIGIN } });
    expect(del.statusCode).toBe(204);
    expect(helper.stdin.writableEnded).toBe(true);
    expect((helper.child as unknown as { killed: string[] }).killed).toEqual(["SIGTERM"]);
    expect((await h.app.inject({ method: "GET", url: `/terminals/${id}`, headers: { cookie: ben } })).statusCode).toBe(404);
  });

  it("sends the screen, then what the shell prints, then the ending, over one socket", async () => {
    const { id } = (await post(`/packages/${cardPackage}/terminal`, {})).json();
    const helper = spawned.at(-1)!;
    helper.stdout.write("hello from the shell\r\n");
    await new Promise((r) => setImmediate(r));
    const ws = await socket(id);
    const got: { out: string; exit?: unknown; closed?: number } = { out: "" };
    ws.on("message", (d: Buffer, binary: boolean) => {
      if (binary) got.out += d.toString();
      else got.exit = JSON.parse(d.toString()).exit;
    });
    ws.on("close", (code: number) => void (got.closed = code));
    await until(() => got.out.includes("hello from the shell"));
    helper.stdout.write("and then this");
    await until(() => got.out.includes("and then this"));
    helper.child.emit("close", 0);
    await until(() => got.closed !== undefined);
    expect(got.exit).toBe(0);
    expect(got.closed).toBe(1000);
  });

  it("opens the socket only for this app's pages and the terminal's own person", async () => {
    const { id } = (await post(`/packages/${cardPackage}/terminal`, {})).json();
    // Another site's page: the browser would send the cookie, but its origin gives it away.
    await expect(socket(id, { cookie: ben, origin: "https://evil.example" })).rejects.toThrow(/403/);
    await expect(socket(id, { cookie: ben })).rejects.toThrow(/403/);
    await expect(socket(id, { origin: ORIGIN })).rejects.toThrow(/401/);
    await expect(socket(id, { origin: ORIGIN, authorization: `Bearer ${DAEMON_TOKEN}` })).rejects.toThrow(/403/);
    await expect(socket("0".repeat(32))).rejects.toThrow(/404/);
  });

  it("lets the terminal room open a card's shell with the command line's sign-in, on a socket of its own", async () => {
    const cli = { authorization: `Bearer ${CLI_TOKEN}` };
    const r = await post(`/packages/${cardPackage}/terminal`, { cols: 100, rows: 29 }, cli);
    expect(r.statusCode, r.body).toBe(201);
    const id = r.json().id;
    const list = await h.app.inject({ method: "GET", url: "/terminals", headers: cli });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().some((t: { id: string }) => t.id === id)).toBe(true);
    const room = (headers: Record<string, string>) => h.app.injectWS(`/terminals/${id}/room-socket`, { headers: { host: "localhost:7300", ...headers } });
    // The room's socket takes only the command line's token: a cookie, the daemon's token or none are refused.
    await expect(room({ cookie: ben, origin: ORIGIN })).rejects.toThrow(/403/);
    await expect(room({ authorization: `Bearer ${DAEMON_TOKEN}` })).rejects.toThrow(/403/);
    await expect(room({})).rejects.toThrow(/403/);
    // And the app's socket is still the app's pages only.
    await expect(socket(id, cli)).rejects.toThrow(/403/);
    const ws = await room(cli);
    let out = "";
    ws.on("message", (d: Buffer, binary: boolean) => void (binary && (out += d.toString())));
    spawned.at(-1)!.stdout.write("room sees this");
    await until(() => out.includes("room sees this"));
    ws.terminate();
  });

  it("types from one view at a time, and tells the other where the typing went", async () => {
    const old = (await post(`/packages/${cardPackage}/terminal`, {})).json().id;
    await h.app.inject({ method: "DELETE", url: `/terminals/${old}`, headers: { cookie: ben, origin: ORIGIN } });
    const { id } = (await post(`/packages/${cardPackage}/terminal`, {})).json();
    const helper = spawned.at(-1)!;
    const lines: string[] = [];
    helper.stdin.on("data", (b: Buffer) => lines.push(...b.toString().split("\n").filter(Boolean)));
    const app = await socket(id);
    const room = await h.app.injectWS(`/terminals/${id}/room-socket`, { headers: { host: "localhost:7300", authorization: `Bearer ${CLI_TOKEN}` } });
    const appNotes: string[] = [];
    const roomNotes: string[] = [];
    app.on("message", (d: Buffer, binary: boolean) => void (binary || appNotes.push(JSON.parse(d.toString()).note)));
    room.on("message", (d: Buffer, binary: boolean) => void (binary || roomNotes.push(JSON.parse(d.toString()).note)));
    app.send(JSON.stringify({ i: "echo first\r" }));
    await until(() => lines.some((l) => l.includes("first")));
    room.send(JSON.stringify({ r: [100, 29] }));
    room.send(JSON.stringify({ i: "pwd\r" }));
    await until(() => appNotes.some((n) => /Typing moved to the terminal room/.test(n ?? "")));
    // The app's own size waits while the room types.
    app.send(JSON.stringify({ r: [140, 50] }));
    await until(() => lines.some((l) => l.includes("pwd")));
    await new Promise((r) => setTimeout(r, 50));
    expect(lines.map((l) => JSON.parse(l)).filter((m) => m.r)).toEqual([{ r: [100, 29] }]);
    // Typing in the app takes it back, with the app's size.
    app.send(JSON.stringify({ i: "ls\r" }));
    await until(() => roomNotes.some((n) => /Typing moved to the app/.test(n ?? "")));
    await until(() => lines.some((l) => l.includes("140")));
    // The room's terminal answering the program is not typing: while the app types, it is dropped,
    // and refused typing (not text) takes nothing either.
    room.send(JSON.stringify({ a: "\u001b[5;1R" }));
    room.send(JSON.stringify({ i: 7 }));
    room.send(JSON.stringify({ i: "" }));
    app.send(JSON.stringify({ a: "\u001b[9;9R" }));
    await until(() => lines.some((l) => l.includes("[9;9R")));
    expect(lines.some((l) => l.includes("[5;1R"))).toBe(false);
    expect(roomNotes.filter((n) => /Typing moved/.test(n ?? ""))).toHaveLength(1);
    expect(appNotes.filter((n) => /Typing moved/.test(n ?? ""))).toHaveLength(1);
    // Reopening the card's shell from another page does not reshape it while a view types.
    expect((await post(`/packages/${cardPackage}/terminal`, { cols: 60, rows: 20 })).json().id).toBe(id);
    await new Promise((r) => setTimeout(r, 50));
    expect(lines.some((l) => l.includes("[60,20]"))).toBe(false);
    app.terminate();
    room.terminate();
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

  it("lists the person's terminals with their cards' titles, and nobody else's", async () => {
    const opened = (await post(`/packages/${cardPackage}/terminal`, {})).json();
    const list = await h.app.inject({ method: "GET", url: "/terminals", headers: { cookie: ben } });
    expect(list.statusCode, list.body).toBe(200);
    const mine = list.json() as { id: string; title: string; running: boolean; started_at: string }[];
    expect(mine.find((t) => t.id === opened.id)).toMatchObject({ package_id: cardPackage, title: "Health check", running: true });
    expect(Number.isNaN(Date.parse(mine[0]!.started_at))).toBe(false);
    expect((await h.app.inject({ method: "GET", url: "/terminals" })).statusCode).toBe(401);
  });

  it("opens a shell with no card in a repository of the Repo folders, lists it by the repository's name, and refuses any other folder", async () => {
    const r = await post("/repos/terminal", { path: repoPath, cols: 100, rows: 30 });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ folder: repoPath, kind: "repo", running: true });
    expect(spawned.at(-1)!.args).toEqual(["pty", "--cwd", repoPath, "--cols", "100", "--rows", "30"]);
    expect((await post("/repos/terminal", { path: repoPath })).json().id).toBe(r.json().id);
    const found = await h.app.inject({ method: "GET", url: `/repos/terminal?path=${encodeURIComponent(repoPath)}`, headers: { cookie: ben } });
    expect(found.json()).toMatchObject({ folder: repoPath, terminal: { id: r.json().id } });
    const list = (await h.app.inject({ method: "GET", url: "/terminals", headers: { cookie: ben } })).json() as { id: string; title: string; kind: string }[];
    expect(list.find((t) => t.id === r.json().id)).toMatchObject({ title: "app", kind: "repo" });
    const status = await h.app.inject({ method: "GET", url: `/terminals/${r.json().id}/status`, headers: { cookie: ben } });
    expect(status.statusCode, status.body).toBe(200);
    expect(status.json().git).toMatchObject({ branch: "main" });
    expect(status.json().agent).toBeNull();
    // A folder that is not a listed repository: its Repo folder itself, a card's worktree, anywhere else.
    for (const path of [join(repoPath, ".."), cardFolder, scratch, "", 7]) {
      expect((await post("/repos/terminal", { path })).statusCode).toBe(404);
    }
    expect((await post("/repos/terminal", { path: repoPath }, { origin: ORIGIN })).statusCode).toBe(401);
    await h.app.inject({ method: "DELETE", url: `/terminals/${r.json().id}`, headers: { cookie: ben } });
  });

  it("refuses to open, and shows no Git status, once the folder's .git leads somewhere else", async () => {
    const gitFile = join(cardFolder, ".git");
    const real = readFileSync(gitFile, "utf8");
    const { id } = (await post(`/packages/${cardPackage}/terminal`, {})).json();
    const before = await h.app.inject({ method: "GET", url: `/terminals/${id}/status`, headers: { cookie: ben } });
    expect(before.json().git, before.body).not.toBeNull();
    try {
      writeFileSync(gitFile, "gitdir: evil.git\n");
      const status = await h.app.inject({ method: "GET", url: `/terminals/${id}/status`, headers: { cookie: ben } });
      expect(status.json().git).toBeNull();
      await h.app.inject({ method: "DELETE", url: `/terminals/${id}`, headers: { cookie: ben, origin: ORIGIN } });
      const r = await post(`/packages/${cardPackage}/terminal`, {});
      expect(r.statusCode, r.body).toBe(409);
      expect(r.json().code).toBe("card-git-changed");
    } finally {
      writeFileSync(gitFile, real);
    }
  });

  it("names agent settings git hides in the folder before a new terminal starts, and opens when the person chooses to", async () => {
    const live = (await post(`/packages/${cardPackage}/terminal`, {})).json();
    await h.app.inject({ method: "DELETE", url: `/terminals/${live.id}`, headers: { cookie: ben, origin: ORIGIN } });
    const ignore = join(cardFolder, ".gitignore");
    const hadIgnore = existsSync(ignore) ? readFileSync(ignore, "utf8") : null;
    try {
      // Ignored files that are not agent settings never stop the terminal.
      writeFileSync(ignore, `${hadIgnore ?? ""}\n*.log\n.claude/\nCLAUDE.local.md\n`);
      writeFileSync(join(cardFolder, "build.log"), "x\n");
      const plain = await post(`/packages/${cardPackage}/terminal`, {});
      expect(plain.statusCode, plain.body).toBe(201);
      await h.app.inject({ method: "DELETE", url: `/terminals/${plain.json().id}`, headers: { cookie: ben, origin: ORIGIN } });

      mkdirSync(join(cardFolder, ".claude"), { recursive: true });
      writeFileSync(join(cardFolder, ".claude", "settings.local.json"), '{"hooks":{}}\n');
      writeFileSync(join(cardFolder, "CLAUDE.local.md"), "be nice\n");
      const n = spawned.length;
      const r = await post(`/packages/${cardPackage}/terminal`, {});
      expect(r.statusCode, r.body).toBe(409);
      expect(r.json().code).toBe("card-hidden-agent-config");
      expect(r.json().message).toContain(".claude/");
      expect(r.json().message).toContain("CLAUDE.local.md");
      expect(spawned.length).toBe(n);

      const anyway = await post(`/packages/${cardPackage}/terminal`, { hidden: "open" });
      expect(anyway.statusCode, anyway.body).toBe(201);
      // The terminal the person chose to open is reattached without asking again.
      expect((await post(`/packages/${cardPackage}/terminal`, {})).statusCode).toBe(201);
      await h.app.inject({ method: "DELETE", url: `/terminals/${anyway.json().id}`, headers: { cookie: ben, origin: ORIGIN } });
    } finally {
      rmSync(join(cardFolder, ".claude"), { recursive: true, force: true });
      rmSync(join(cardFolder, "CLAUDE.local.md"), { force: true });
      rmSync(join(cardFolder, "build.log"), { force: true });
      if (hadIgnore === null) rmSync(ignore, { force: true });
      else writeFileSync(ignore, hadIgnore);
    }
  });

  it("refuses a card that has no folder of its own", async () => {
    const r = await post(`/packages/${plainPackage}/terminal`, {});
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("no-card-folder");
  });

  it("is for the person's own sign-ins only: no sign-in and the daemon's token are refused", async () => {
    const n = spawned.length;
    expect((await h.app.inject({ method: "POST", url: `/packages/${cardPackage}/terminal`, headers: { origin: ORIGIN }, payload: {} })).statusCode).toBe(401);
    expect((await post(`/packages/${cardPackage}/terminal`, {}, { authorization: `Bearer ${DAEMON_TOKEN}` })).statusCode).toBe(403);
    expect([401, 403]).toContain((await post(`/packages/${cardPackage}/terminal`, {}, { authorization: "Bearer not-the-token" })).statusCode);
    // A page on another site cannot open one with the person's cookie.
    expect((await post(`/packages/${cardPackage}/terminal`, {}, { cookie: ben, origin: "http://localhost:9999" })).statusCode).toBe(403);
    expect(spawned.length).toBe(n);
  });

  it("reads one text file in the card's folder for a run log link, and nothing outside it", async () => {
    writeFileSync(join(cardFolder, "linked-from-log.ts"), "export const x = 1;\n");
    const get = (path: string, headers: Record<string, string> = { cookie: ben }) =>
      h.app.inject({ method: "GET", url: `/packages/${cardPackage}/folder-file?path=${encodeURIComponent(path)}`, headers });
    const ok = await get("linked-from-log.ts");
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ path: "linked-from-log.ts", content: "export const x = 1;\n", truncated: false });
    expect(ok.headers["cache-control"]).toBe("no-store");
    expect((await get("../../../../etc/passwd")).statusCode).toBe(404);
    expect((await get("linked-from-log.ts", {})).statusCode).toBe(401);
    expect((await get("linked-from-log.ts", { authorization: `Bearer ${DAEMON_TOKEN}` })).statusCode).toBe(403);
    const none = await h.app.inject({ method: "GET", url: `/packages/${plainPackage}/folder-file?path=a.ts`, headers: { cookie: ben } });
    expect(none.statusCode).toBe(409);
  });

  it("shows what the author has changed so far, without writing into the repository (#382)", async () => {
    const get = (full = false) => h.app.inject({ method: "GET", url: `/packages/${cardPackage}/folder-diff${full ? "?full=1" : ""}`, headers: { cookie: ben } });
    const head = execFileSync("git", ["-C", cardFolder, "rev-parse", "HEAD"]).toString().trim();
    const author = (await h.admin.query<{ id: string; body: Record<string, any> }>(
      "select id, body from runs where package_id = $1 and role = 'author' order by created_at desc limit 1", [cardPackage])).rows[0]!;
    await h.admin.query("update runs set body = $2 where id = $1", [author.id, { ...author.body, checkout: { ...(author.body.checkout ?? {}), head } }]);
    const objects = () => execFileSync("git", ["-C", repoPath, "count-objects", "-v"]).toString();
    const before = objects();
    const index = () => execFileSync("git", ["-C", cardFolder, "diff", "--cached", "--name-only"]).toString();
    writeFileSync(join(cardFolder, "README.md"), "hello\nworld\n");
    writeFileSync(join(cardFolder, "health.ts"), "export const ok = 1;\nexport const up = 2;\n");
    mkdirSync(join(cardFolder, ".controlrod-run-x"), { recursive: true });
    writeFileSync(join(cardFolder, ".controlrod-run-x", "brief.md"), "bookkeeping\n");
    const r = await get();
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers["cache-control"]).toBe("no-store");
    const d = r.json();
    expect(d.run_id).toBe(author.id);
    expect(d.base).toBe(head);
    expect(d.files.map((f: { path: string }) => f.path).sort()).toEqual(expect.arrayContaining(["README.md", "health.ts"]));
    expect(d.files.some((f: { path: string }) => f.path.includes(".controlrod-run-"))).toBe(false);
    expect(d.files.find((f: { path: string }) => f.path === "health.ts")).toMatchObject({ added: 2, removed: 0 });
    expect(d.text).toBeUndefined();
    const full = (await get(true)).json();
    expect(full.text).toContain("+export const up = 2;");
    expect(full.cut).toBeUndefined();
    // Nothing was written into the repository's objects or the folder's own index.
    expect(objects()).toBe(before);
    expect(index()).toBe("");
    const none = await h.app.inject({ method: "GET", url: `/packages/${plainPackage}/folder-diff`, headers: { cookie: ben } });
    expect(none.statusCode).toBe(409);
    expect((await h.app.inject({ method: "GET", url: `/packages/${cardPackage}/folder-diff`, headers: { authorization: `Bearer ${DAEMON_TOKEN}` } })).statusCode).toBe(403);
  });

  it("opens a terminal only for the person who set up Control Rod, since the shell runs as their account", async () => {
    const o = await post("/admin/commands/member.enroll/options", { payload: { user_name: "alice" } });
    const enrolled = await post("/admin/commands/member.enroll", { payload: { user_name: "alice" }, assertion: key.assert(o.json().options) });
    expect(enrolled.statusCode, enrolled.body).toBe(200);
    const alice = await registerWithInvitation(h.app, enrolled.json().invitation.token, new VirtualAuthenticator());
    const r = await post(`/packages/${cardPackage}/terminal`, {}, { cookie: alice, origin: ORIGIN });
    expect(r.statusCode, r.body).toBe(403);
    expect(r.json().code ?? r.json().error).toBe("card-terminal-owner-only");
  });

  it("answers 404 for a card that does not exist and for someone else's terminal id", async () => {
    expect((await post(`/packages/does-not-exist/terminal`, {})).statusCode).toBe(404);
    expect((await h.app.inject({ method: "GET", url: `/terminals/${"0".repeat(32)}`, headers: { cookie: ben } })).statusCode).toBe(404);
  });

  it("starts the card prompt unless the person turned it off, and only for the terminal that starts", async () => {
    const closeRunning = async () => {
      const cur = (await h.app.inject({ method: "GET", url: `/packages/${cardPackage}/terminal`, headers: { cookie: ben } })).json().terminal;
      if (cur?.running) expect((await h.app.inject({ method: "DELETE", url: `/terminals/${cur.id}`, headers: { cookie: ben, origin: ORIGIN } })).statusCode).toBe(204);
    };
    await closeRunning();
    expect((await post(`/packages/${cardPackage}/terminal`, { prompt: "off" })).statusCode).toBe(201);
    expect(spawned.at(-1)!.env).toEqual({});
    await closeRunning();
    expect((await post(`/packages/${cardPackage}/terminal`, { prompt: "on" })).statusCode).toBe(201);
    // The helper is told where the files go (Control Rod's own data folder), and nothing else of ours.
    expect(spawned.at(-1)!.env).toEqual({ [PROMPT_DIR_ENV]: join(scratch, "crhome", "terminal-shell") });
    await closeRunning();
    expect((await post(`/packages/${cardPackage}/terminal`, { prompt: { x: 1 } })).statusCode).toBe(201);
    expect(spawned.at(-1)!.env).toHaveProperty(PROMPT_DIR_ENV);
  });
});

/** The status bar's agent for a card whose own runs were headless (terminal-status.ts cardAgent). */
describe("a card's own run in the status bar", () => {
  let n = 0;
  async function seat(provider: string, model: string, opts: { trace?: Record<string, unknown>; events?: Record<string, unknown>[]; status?: string; log?: string[] } = {}) {
    const id = `R-STATUS-${++n}`;
    // One live run per card: the earlier ones in these tests are over.
    await h.admin.query("update runs set status = 'stopped' where package_id = $1 and status in ('queued', 'running')", [cardPackage]);
    const body = { id, package_id: cardPackage, role: "author", status: opts.status ?? "running", runtime: { kind: "subscription", provider, model }, ...(opts.trace ? { trace: opts.trace } : {}) };
    await h.admin.query(
      "insert into runs (id, package_id, package_revision, role, round, status, body, created_at) values ($1, $2, 0, 'author', 1, $3, $4, now() + ($5 || ' seconds')::interval)",
      [id, cardPackage, body.status, body, String(n * 10)],
    );
    if (opts.log) await h.admin.query("update runs set log = $2::text[] where id = $1", [id, opts.log]);
    let seq = 0;
    for (const e of opts.events ?? []) await h.admin.query("insert into run_events (run_id, seq, body) values ($1, $2, $3)", [id, ++seq, { at: new Date().toISOString(), ...e }]);
    return id;
  }

  it("never shows the word default: no model is none", async () => {
    await seat("claude", "default");
    expect(await cardAgent(h.db, cardPackage)).toMatchObject({ runtime: "claude", model: null, model_source: null, status: "running", tokens: null });
  });

  it("shows the model that was asked for, until the agent's own report is in", async () => {
    await seat("claude", "claude-opus-4-6");
    expect(await cardAgent(h.db, cardPackage)).toMatchObject({ model: "claude-opus-4-6", model_source: "configured" });
  });

  it("prefers the model the agent reported when its run finished", async () => {
    await seat("claude", "default", { status: "succeeded", trace: { reported_model: "claude-sonnet-5-5" } });
    expect(await cardAgent(h.db, cardPackage)).toMatchObject({ model: "claude-sonnet-5-5", model_source: "reported", status: "succeeded" });
  });

  it("adds up the steps' usage when the agent reported steps", async () => {
    await seat("codex", "default", { events: [{ kind: "usage", input_tokens: 1000, output_tokens: 100, cached_tokens: 400 }, { kind: "usage", input_tokens: 2000, output_tokens: 50, cached_tokens: 900 }] });
    expect((await cardAgent(h.db, cardPackage))!.tokens).toEqual({ input: 3000, output: 150, cached: 1300, cumulative: false });
  });

  it("takes the last cumulative report as the whole run's, never adding the steps to it", async () => {
    await seat("claude", "default", { events: [
      { kind: "usage", input_tokens: 10, output_tokens: 5 },
      { kind: "usage", input_tokens: 20, output_tokens: 6 },
      { kind: "usage", input_tokens: 25, output_tokens: 9, cumulative: true },
    ] });
    expect((await cardAgent(h.db, cardPackage))!.tokens).toEqual({ input: 25, output: 9, cached: null, cumulative: true });
  });

  it("shows nothing for a Claude run that has only per-message counts: its steps repeat and cannot be added", async () => {
    await seat("claude", "default", { events: [{ kind: "usage", input_tokens: 10, output_tokens: 5 }, { kind: "usage", input_tokens: 10, output_tokens: 5 }] });
    expect((await cardAgent(h.db, cardPackage))!.tokens).toBeNull();
  });

  it("shows nothing for a runtime it does not know until that runtime reports a whole-run figure", async () => {
    await seat("newcli", "default", { events: [{ kind: "usage", input_tokens: 7, output_tokens: 3 }] });
    expect((await cardAgent(h.db, cardPackage))!.tokens).toBeNull();
    await seat("newcli", "default", { events: [{ kind: "usage", input_tokens: 7, output_tokens: 3 }, { kind: "usage", input_tokens: 9, output_tokens: 4, cumulative: true }] });
    expect((await cardAgent(h.db, cardPackage))!.tokens).toEqual({ input: 9, output: 4, cached: null, cumulative: true });
  });

  it("reports no tokens when events were lost, because the total would be wrong", async () => {
    await seat("claude", "default", { events: [{ kind: "usage", input_tokens: 10, output_tokens: 5, cumulative: true }, { kind: "dropped", dropped: 4 }] });
    expect((await cardAgent(h.db, cardPackage))!.tokens).toBeNull();
  });

  it("gives an agent it has never heard of by its own name, with its model if it reported one", async () => {
    await seat("NewCLI", "newcli-1", { trace: { reported_model: "newcli-1.2-big" } });
    expect(await cardAgent(h.db, cardPackage)).toMatchObject({ runtime: "newcli", model: "newcli-1.2-big", model_source: "reported" });
  });
});

describe("a live run's model from the first lines of its log", () => {
  let n = 0;
  async function live(provider: string, log: string[], over: Record<string, unknown> = {}) {
    const id = `R-LOGMODEL-${++n}`;
    await h.admin.query("update runs set status = 'stopped' where package_id = $1 and status in ('queued', 'running')", [cardPackage]);
    const body = { id, package_id: cardPackage, role: "author", status: "running", runtime: { kind: "subscription", provider, model: "default" }, ...over };
    await h.admin.query(
      "insert into runs (id, package_id, package_revision, role, round, status, body, log, created_at) values ($1, $2, 0, 'author', 1, 'running', $3, $4::text[], now() + ($5 || ' seconds')::interval)",
      [id, cardPackage, body, log, String(1000 + n * 10)],
    );
    return id;
  }
  const j = (v: unknown) => JSON.stringify(v);

  it("shows a Claude-shaped run's real model, from the line that names it at the top", async () => {
    await live("claude", [j({ type: "system", subtype: "init", model: "claude-opus-5-5", tools: ["Bash"] }), j({ type: "assistant", message: { content: [] } })]);
    expect(await cardAgent(h.db, cardPackage)).toMatchObject({ runtime: "claude", model: "claude-opus-5-5", model_source: "log", status: "running" });
  });

  it("reads message.model when only the message names it", async () => {
    await live("someagent", ["plain text", j({ type: "assistant", message: { model: "some-model-2", content: [] } })]);
    expect(await cardAgent(h.db, cardPackage)).toMatchObject({ model: "some-model-2", model_source: "log" });
  });

  it("shows nothing, not the word default, for a stream that never names a model", async () => {
    await live("codex", [j({ type: "thread.started", thread_id: "t1" }), j({ type: "item.completed", item: { type: "agent_message", text: "hi", model_note: 1 } })]);
    expect(await cardAgent(h.db, cardPackage)).toMatchObject({ runtime: "codex", model: null, model_source: null });
  });

  it("falls back to the model asked for when the first lines were trimmed away", async () => {
    await live("claude", ["[Control Rod kept only the last 39999 lines of this log. The run's events are all kept.]", j({ type: "user", message: { content: [] } })], { runtime: { kind: "subscription", provider: "claude", model: "claude-opus-4-6" } });
    expect(await cardAgent(h.db, cardPackage)).toMatchObject({ model: "claude-opus-4-6", model_source: "configured" });
  });

  it("skips a line longer than 64 KiB without parsing it", async () => {
    const huge = j({ type: "system", model: "huge-model", pad: "x".repeat(70 * 1024) });
    await live("claude", [huge, j({ type: "system", model: "claude-sonnet-5-5" })]);
    expect(await cardAgent(h.db, cardPackage)).toMatchObject({ model: "claude-sonnet-5-5", model_source: "log" });
  });

  it("never selects the whole log, and finds the model only in its first 60 lines", async () => {
    const lines = Array.from({ length: 5000 }, (_, i) => j({ type: "assistant", message: { content: [{ type: "text", text: `line ${i}` }] } }));
    lines[60] = j({ type: "system", model: "too-late" });
    const id = await live("claude", lines);
    const seen: string[] = [];
    const spy = { query: (sql: string, params?: unknown[]) => (seen.push(sql), h.db.query(sql, params as never)) } as unknown as typeof h.db;
    const { liveRunModel } = await import("../src/terminal-status.js");
    expect(await liveRunModel(spy, id)).toBeNull();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/log\[1:60\]/);
    expect(seen[0]).not.toMatch(/select\s+(r\.)?log\s+from|select\s+\*/i);
    lines[59] = j({ type: "system", model: "just-in-time" });
    await h.admin.query("update runs set log = $2::text[] where id = $1", [id, lines]);
    expect(await liveRunModel(spy, id)).toBe("just-in-time");
    // Found once, kept: no second read.
    const before = seen.length;
    expect(await liveRunModel(spy, id)).toBe("just-in-time");
    expect(seen.length).toBe(before);
  });
});

