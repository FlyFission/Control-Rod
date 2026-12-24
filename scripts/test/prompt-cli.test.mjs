// `controlrod "<task>"` inside a repo: run for real (scripts/cr.mjs) against a stand-in for the app.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { taskFromArgs } from "../lib/cards.mjs";

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const cr = join(repoRoot, "scripts", "cr.mjs");
const tmp = (n) => realpathSync(mkdtempSync(join(tmpdir(), `cr-${n}-`)));

/** A stand-in app answering by "METHOD /path"; records what it was asked. */
async function app(answers) {
  const calls = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      calls.push({ method: req.method, path: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : undefined });
      const a = answers[`${req.method} ${req.url}`] ?? [404, { message: "no route" }];
      res.writeHead(a[0], { "content-type": "application/json" });
      res.end(JSON.stringify(a[1]));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { calls, port: server.address().port, close: () => server.close() };
}

function run(args, { cwd, port, token = true }) {
  const home = tmp("home");
  if (token) writeFileSync(join(home, "cli.token"), "tok\n");
  return new Promise((done) => {
    const child = spawn(process.execPath, [cr, ...args], {
      cwd,
      env: { PATH: process.env.PATH, HOME: home, CONTROLROD_HOME: join(home), CONTROLROD_PORT: String(port), CONTROLROD_CLI: "1", GIT_CEILING_DIRECTORIES: resolve(cwd, "..") },
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("exit", (code) => done({ code, out: out.trim() }));
  });
}

function gitRepo() {
  const dir = join(tmp("repos"), "app");
  mkdirSync(dir);
  spawnSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}

test('controlrod "fix x" inside a repo with a project adds and starts the card', async () => {
  const a = await app({ "POST /prompt": [201, { card_id: "P-1", project_id: "PRJ-1", expected_to_start: true }], "GET /workspace/projects": [200, [{ id: "PRJ-1", name: "app" }]] });
  const dir = gitRepo();
  const r = await run(["fix x"], { cwd: dir, port: a.port });
  a.close();
  assert.equal(r.code, 0, r.out);
  const post = a.calls.find((c) => c.method === "POST");
  assert.deepEqual(post.body, { repo_path: dir, text: "fix x" });
  assert.equal(post.auth, "Bearer tok");
  assert.equal(r.out, "Added to app; it starts on its own.");
});

test("typed inside a linked worktree, the task goes to the main repository", async () => {
  const a = await app({ "POST /prompt": [201, { card_id: "P-1", project_id: "PRJ-1", expected_to_start: true }], "GET /workspace/projects": [200, [{ id: "PRJ-1", name: "app" }]] });
  const dir = gitRepo();
  const g = (...x) => spawnSync("git", ["-c", "user.email=t@e.com", "-c", "user.name=T", ...x], { cwd: dir });
  g("commit", "-q", "--allow-empty", "-m", "first");
  const wt = join(tmp("worktrees"), "app-feature");
  assert.equal(g("worktree", "add", "-q", "-b", "feature", wt).status, 0);
  const r = await run(["fix x"], { cwd: wt, port: a.port });
  a.close();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(a.calls.find((c) => c.method === "POST").body, { repo_path: dir, text: "fix x" });
});

test("does not say the card starts when the project's policy will not start it", async () => {
  const a = await app({ "POST /prompt": [201, { card_id: "P-1", project_id: "PRJ-1", expected_to_start: false }], "GET /workspace/projects": [200, [{ id: "PRJ-1", name: "app" }]] });
  const r = await run(["fix x"], { cwd: gitRepo(), port: a.port });
  a.close();
  assert.equal(r.out, "Added to app; it does not start on its own. `controlrod cards` shows what it waits for.");
});

test("outside a git repo, says so", async () => {
  const a = await app({});
  const r = await run(["fix x"], { cwd: tmp("plain"), port: a.port });
  a.close();
  assert.equal(r.code, 1);
  assert.equal(r.out, "This folder isn't in a git repository.");
  assert.equal(a.calls.some((c) => c.method === "POST"), false);
});

test("in a repo with no project, says to type it once in the browser prompt", async () => {
  const a = await app({ "POST /prompt": [409, { code: "project-needs-passkey", message: "app has no project yet." }] });
  const dir = gitRepo();
  const r = await run(["fix x"], { cwd: dir, port: a.port });
  a.close();
  assert.equal(r.code, 1);
  assert.equal(r.out, "app has no project yet. Type this task once in the board's prompt in your browser to make it (one press).");
});

test("a repo outside Repo folders gets the refusal and how to add its folder", async () => {
  const a = await app({ "POST /prompt": [400, { code: "repo-not-in-folders", message: "That repository is not inside one of your Repo folders." }] });
  const dir = gitRepo();
  const r = await run(["fix x"], { cwd: dir, port: a.port });
  a.close();
  assert.equal(r.code, 1);
  assert.equal(r.out, `That repository is not inside one of your Repo folders.\nAdd its folder with: controlrod folders add ${resolve(dir, "..")}`);
});

test("when Control Rod is not running, says what card add says", async () => {
  const r = await run(["fix x"], { cwd: gitRepo(), port: 1, token: false });
  assert.equal(r.code, 1);
  assert.match(r.out, /Control Rod is not running .*Run `controlrod start` first\./);
});

test("an existing command name is never treated as a task", async () => {
  const a = await app({ "GET /workspace/projects": [200, []], "GET /packages": [200, []], "GET /captures": [200, []] });
  const r = await run(["cards"], { cwd: gitRepo(), port: a.port });
  a.close();
  assert.equal(r.out, "No cards yet.");
  assert.equal(a.calls.some((c) => c.path === "/prompt"), false);
  const known = new Set(["cards", "card", "status"]);
  assert.equal(taskFromArgs(["cards"], known), null);
  assert.equal(taskFromArgs(["card", "add"], known), null, "more than one argument is never a task");
  assert.equal(taskFromArgs(["statu"], known), null, "one word may be a mistyped command");
  assert.equal(taskFromArgs(["--help"], known), null);
  assert.equal(taskFromArgs(["fix the login typo"], known), "fix the login typo");
});
