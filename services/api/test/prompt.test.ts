import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearRepoFolders } from "../src/repo-folders.js";
import { FACTORY_SUBJECT, FACTORY_SUBJECT_CLI, factoryPolicy } from "../src/signing-policy.js";
import { CLI_TOKEN, type Harness, ORIGIN, VirtualAuthenticator, signIn, startHarness } from "./harness.js";

/** POST /prompt and GET /repos/local: pick a repo, type a task, it runs (the repo-first prompt, task 3). */
let h: Harness;
let ben: string;
const key = new VirtualAuthenticator();
const cli = { authorization: `Bearer ${CLI_TOKEN}` };

const post = (url: string, payload: unknown) => h.app.inject({ method: "POST", url, headers: { cookie: ben, origin: ORIGIN }, payload: payload as object });
async function signed(name: string, payload: Record<string, unknown>) {
  const o = await post(`/admin/commands/${name}/options`, { payload });
  expect(o.statusCode, o.body).toBe(200);
  return post(`/admin/commands/${name}`, { payload, assertion: key.assert(o.json().options) });
}
const saveFolders = async (folders: string[]) => expect((await signed("settings.repo-folders", { folders })).statusCode).toBe(200);
const prompt = (repo_path: string, text: string) => post("/prompt", { repo_path, text });
const captures = async () => (await h.app.inject({ method: "GET", url: "/captures", headers: { cookie: ben } })).json() as { id: string; text: string; lane?: string; source: string; checkout?: { path: string; branch: string } }[];
const local = async () => (await h.app.inject({ method: "GET", url: "/repos/local", headers: { cookie: ben } })).json() as { name: string; path: string; folder: string; folder_path: string; available: boolean; last_used_at?: string; project_id?: string; project_name?: string; author?: string; checker?: string; kind?: string }[];
/** A project made ahead of the first prompt, with a signed balanced policy. */
async function makeProject(repo: string, workspaceRoot: string, name = repo): Promise<string> {
  const r = await signed("project.workspace-create", { name, repo, workspaceRoot, signing_preset: "balanced" });
  expect(r.statusCode, r.body).toBeLessThan(300);
  return r.json().id as string;
}
function gitRepo(dir: string, remote?: string) {
  mkdirSync(dir, { recursive: true });
  const g = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" });
  g("init", "-q", "-b", "main");
  g("config", "user.email", "t@example.com");
  g("config", "user.name", "T");
  writeFileSync(join(dir, "README.md"), "hello\n");
  g("add", ".");
  g("commit", "-q", "-m", "first");
  if (remote) {
    g("remote", "add", "origin", remote);
  }
}

/** What the daemon last reported about its agents (the forecast reads it). */
const reportAgents = (runtimes: unknown[]) =>
  h.admin.query("insert into settings (key, value) values ('runtime_status', $1) on conflict (key) do update set value = excluded.value", [JSON.stringify({ reported_at: new Date().toISOString(), runtimes })]);

let scratch: string;
let home: string;
let drive: string;
const saved = new Map<string, string | undefined>();

beforeAll(async () => {
  h = await startHarness();
  ben = await signIn(h.app, key);
  await reportAgents([{ runtime: "claude", ready: true, login_checked: true }]);
}, 120_000);
afterAll(async () => h?.stop());

beforeEach(async () => {
  for (const k of ["HOME", "CONTROLROD_HOME", "CONTROLROD_WORKSPACE_ROOT"]) saved.set(k, process.env[k]);
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "cr-prompt-")));
  home = realpathSync(mkdtempSync(join(tmpdir(), "cr-prompt-home-")));
  process.env.HOME = home;
  process.env.CONTROLROD_HOME = join(scratch, "crhome");
  delete process.env.CONTROLROD_WORKSPACE_ROOT;
  drive = join(scratch, "repos");
  mkdirSync(drive);
  await h.db.query("delete from settings where key = 'repo_folders'").catch(() => undefined);
  clearRepoFolders();
});
afterEach(() => {
  for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(scratch, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
  clearRepoFolders();
});

describe("repos/local", () => {
  it("lists git repos under each named folder, most recently used first", async () => {
    const second = join(scratch, "more");
    mkdirSync(second);
    gitRepo(join(drive, "alpha"));
    gitRepo(join(drive, "beta"));
    gitRepo(join(second, "gamma"));
    mkdirSync(join(drive, "not-a-repo"));
    mkdirSync(join(drive, ".hidden"));
    await saveFolders([drive, second]);
    // Prompting into beta makes it the most recently used.
    await makeProject("beta", drive);
    expect((await prompt(join(drive, "beta"), "Fix the readme")).statusCode).toBe(201);
    const repos = await local();
    // A plain folder is listed too: Control Rod keeps its history beside it (folders-or-repos).
    expect(repos.map((r) => r.name)).toEqual(["beta", "alpha", "gamma", "not-a-repo"]);
    expect(repos.map((r) => r.kind)).toEqual(["git", "git", "git", "folder"]);
    expect(repos[0]).toMatchObject({ path: join(drive, "beta"), folder: drive, folder_path: drive, available: true, project_name: "beta", author: "claude", checker: "codex" });
    expect(repos[0]!.last_used_at).toBeTruthy();
    expect(repos[1]).toMatchObject({ path: join(drive, "alpha"), folder: drive, available: true });
    expect(repos[1]!.project_id).toBeUndefined();
  });

  it("skips an unavailable folder without failing", async () => {
    const gone = join(scratch, "gone");
    mkdirSync(gone);
    gitRepo(join(gone, "lost"));
    gitRepo(join(drive, "here"));
    await saveFolders([drive, gone]);
    renameSync(gone, `${gone}-away`);
    const r = await h.app.inject({ method: "GET", url: "/repos/local", headers: { cookie: ben } });
    expect(r.statusCode).toBe(200);
    expect((r.json() as { name: string }[]).map((x) => x.name)).toEqual(["here"]);
    // And a prompt into it says why.
    const p = await prompt(join(gone, "lost"), "Do it");
    expect(p.statusCode).toBe(409);
    expect(p.json().code).toBe("repo-folder-unavailable");
  });

  it("works for the command line token", async () => {
    gitRepo(join(drive, "alpha"));
    await saveFolders([drive]);
    const r = await h.app.inject({ method: "GET", url: "/repos/local", headers: cli });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toHaveLength(1);
  });
});

describe("POST /prompt", () => {
  it("the first prompt in a repo with no project makes the project and adds the card in one request", async () => {
    gitRepo(join(drive, "app"));
    await saveFolders([drive]);
    const before = (await captures()).length;
    const author = { ecosystem: "codex", model: "gpt-5.5", reasoning: "high" };
    const r = await post("/prompt", { repo_path: join(drive, "app"), text: "Add a health check", new_project: { mode: "software", author } });
    expect(r.statusCode, r.body).toBe(201);
    const b = r.json();
    expect(b.project_created).toBe(true);
    expect((await captures()).length).toBe(before + 1);
    const row = (await local()).find((x) => x.name === "app")!;
    expect(row.project_id).toBe(b.project_id);
    expect(row.author).toBe("codex");
    // The next prompt goes straight to that project and makes no second one.
    const again = await prompt(join(drive, "app"), "Another");
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json().project_id).toBe(b.project_id);
    expect(again.json().project_created).toBeUndefined();
  });

  it("after the project is made, a prompt adds the card in its own worktree and it starts under the balanced policy", async () => {
    gitRepo(join(drive, "app"));
    await saveFolders([drive]);
    const projectId = await makeProject("app", drive);
    const r = await prompt(join(drive, "app"), "Add a health check");
    expect(r.statusCode, r.body).toBe(201);
    const b = r.json();
    expect(b.project_id).toBe(projectId);
    expect(b.expected_to_start).toBe(true);
    const cap = (await captures()).find((c) => c.id === b.card_id)!;
    expect(cap.text).toContain(`[project-id:${projectId}]`);
    expect(cap.text).toContain("Add a health check");
    expect(cap.lane).toBe("internal");
    expect(cap.checkout!.branch).toMatch(/^cr\/add-a-health-check-[0-9a-f]{6}$/);
    expect(cap.checkout!.path.startsWith(join(drive, ".worktrees", "app"))).toBe(true);
    expect(existsSync(cap.checkout!.path)).toBe(true);
  });

  it("a simple ask goes straight to the author, with no planning run first (#376)", async () => {
    gitRepo(join(drive, "app"));
    await saveFolders([drive]);
    const projectId = await makeProject("app", drive);
    const runsOf = async (id: string) => (await h.db.query<{ role: string; status: string }>("select role, status from runs where package_id = $1", [id])).rows;
    const r = await prompt(join(drive, "app"), "Add a health check\n\nIt should answer 200 on /health.");
    expect(r.statusCode, r.body).toBe(201);
    const card = r.json().card_id as string;
    expect(await runsOf(card)).toEqual([]);
    const cap = (await h.db.query<{ body: Record<string, any> }>("select body from captures where id = $1", [card])).rows[0]!.body;
    expect(cap.disposition).toBe("package");
    const pkg = (await h.db.query<{ status: string; body: Record<string, any> }>("select status, body from packages where id = $1", [cap.package_id])).rows[0]!;
    expect(pkg.body).toMatchObject({ title: "Add a health check", project: projectId, mode: "software", rigor_mode: "quick", workflow: "playbook",
      objective: "Add a health check\n\nIt should answer 200 on /health.", agent_assignment: [{ role: "software-author" }] });
    expect(pkg.body.design_inputs).toEqual([{ doc: "request", revision: "0", use: expect.any(String) }]);
    // Released on its own under the project's signed policy: the author is queued.
    expect(pkg.status).not.toBe("draft");
    expect((await runsOf(cap.package_id)).map((x) => x.role)).toEqual(["author"]);

    // A question, or several tasks in one request, still go through intake.
    for (const text of ["How does the health check work?", "Fix the login page\n- add a test\n- update the docs", "The build is slow"]) {
      const q = await prompt(join(drive, "app"), text);
      expect(q.statusCode, q.body).toBe(201);
      expect((await runsOf(q.json().card_id)).map((x) => x.role), text).toEqual(["intake"]);
    }
  });

  it("with a press before release (Three-way on), a simple ask keeps its planning run", async () => {
    gitRepo(join(drive, "app"));
    await saveFolders([drive]);
    const projectId = await makeProject("app", drive);
    expect((await signed("project.set-signing-policy", { project_id: projectId, preset: "everything" })).statusCode).toBe(200);
    const r = await prompt(join(drive, "app"), "Add a health check");
    expect(r.statusCode, r.body).toBe(201);
    const runs = (await h.db.query<{ role: string }>("select role from runs where package_id = $1", [r.json().card_id])).rows;
    expect(runs.map((x) => x.role)).toEqual(["intake"]);
  });

  it("a repo bound as owner/name is matched by its folder name", async () => {
    gitRepo(join(drive, "Control-Rod"), "https://github.com/FlyFission/Control-Rod.git");
    await saveFolders([drive]);
    const projectId = await makeProject("FlyFission/Control-Rod", drive);
    // The prompt and the list find a project by the same rule (the folder name and the folder it sits in).
    // A prompt here would fetch origin on github.com, so the rule is read from the list.
    const l = (await local()).find((x) => x.name === "Control-Rod")!;
    expect(l.project_id).toBe(projectId);
    expect(l.project_name).toBe("FlyFission/Control-Rod");
  });

  it("a prompt in a repo bound as owner/name makes its worktree under the real Repo folder and binds the card", async () => {
    // origin is the GitHub ssh address the identity check wants; a stand-in `ssh` on the PATH serves it from a local bare repository, so the fetch needs no network.
    const bare = join(scratch, "origin.git");
    const shim = join(scratch, "bin");
    mkdirSync(shim);
    writeFileSync(join(shim, "ssh"), `#!/bin/sh\nfor last; do :; done\nexec sh -c "$(printf %s "$last" | sed "s#'FlyFission/Control-Rod.git'#'${bare}'#")"\n`, { mode: 0o755 });
    const path = process.env.PATH;
    process.env.PATH = `${shim}:${path}`;
    try {
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
    gitRepo(join(drive, "Control-Rod"), "git@github.com:FlyFission/Control-Rod.git");
    execFileSync("git", ["-C", join(drive, "Control-Rod"), "push", "-q", bare, "main"]);
    await saveFolders([drive]);
    const projectId = await makeProject("FlyFission/Control-Rod", drive);
    const r = await prompt(join(drive, "Control-Rod"), "Add a health check");
    expect(r.statusCode, r.body).toBe(201);
    const b = r.json();
    expect(b.project_id).toBe(projectId);
    const cap = (await captures()).find((c) => c.id === b.card_id)!;
    expect(cap.text).toContain(`[project-id:${projectId}]`);
    expect(cap.checkout!.path.startsWith(join(drive, ".worktrees", "Control-Rod"))).toBe(true);
    expect(existsSync(cap.checkout!.path)).toBe(true);
    } finally {
      process.env.PATH = path;
    }
  });

  it("with two projects on one repo, uses the most recently used", async () => {
    gitRepo(join(drive, "app"));
    await saveFolders([drive]);
    const first = await makeProject("app", drive, "First");
    const second = await makeProject("app", drive, "Second");
    // The newest project is used until the older one has the later capture.
    expect((await prompt(join(drive, "app"), "one")).json().project_id).toBe(second);
    // A card captured into the first project makes it the most recently used.
    const cap = await post("/captures", { text: `[mode:software] [project-id:${first}]\n\nby hand`, lane: "internal" });
    expect(cap.statusCode, cap.body).toBe(201);
    const r = await prompt(join(drive, "app"), "two");
    expect(r.json().project_id).toBe(first);
  });

  it("a project saved with another folder still owns the repo of its name, so the first task makes no second project", async () => {
    // Made before Repo folders existed (or from the clones list): its folder does not hold the repo.
    const old = join(home, "old-root");
    mkdirSync(old);
    gitRepo(join(drive, "sandbox"));
    await saveFolders([drive]);
    const projectId = await makeProject("sandbox", old, "Sandbox");
    const l = (await local()).find((x) => x.name === "sandbox")!;
    expect(l.project_id).toBe(projectId);
    expect(l.project_name).toBe("Sandbox");
    const r = await prompt(join(drive, "sandbox"), "Add a hello line");
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().project_id).toBe(projectId);
    const cap = (await captures()).find((c) => c.id === r.json().card_id)!;
    expect(cap.checkout!.path.startsWith(join(drive, ".worktrees", "sandbox"))).toBe(true);
  });

  it("a project whose own folder holds its repo is never lent to a same-named repo elsewhere, and two same-named repos share none", async () => {
    const second = join(scratch, "more");
    gitRepo(join(drive, "app"));
    gitRepo(join(second, "app"));
    gitRepo(join(drive, "tool"));
    gitRepo(join(second, "tool"));
    const old = join(home, "old-root");
    mkdirSync(old);
    await saveFolders([drive, second]);
    const placed = await makeProject("app", drive, "Placed");
    await makeProject("tool", old, "Elsewhere");
    const l = await local();
    expect(l.find((x) => x.path === join(drive, "app"))!.project_id).toBe(placed);
    expect(l.find((x) => x.path === join(second, "app"))!.project_id).toBeUndefined();
    // Two Repo folders hold a "tool": which one the project meant is a guess, so neither takes it.
    expect(l.filter((x) => x.name === "tool").map((x) => x.project_id)).toEqual([undefined, undefined]);
    // The first prompt gives that clone its own project, bound to its own folder, as the press did.
    const one = await prompt(join(second, "tool"), "one");
    expect(one.statusCode, one.body).toBe(201);
    expect(one.json().project_created).toBe(true);
    expect((await local()).find((x) => x.path === join(second, "tool"))!.project_id).toBe(one.json().project_id);
    expect((await local()).find((x) => x.path === join(drive, "tool"))!.project_id).toBeUndefined();
  });

  it("refuses a repo_path outside the named folders", async () => {
    const outside = join(scratch, "outside");
    gitRepo(join(outside, "app"));
    gitRepo(join(drive, "app"));
    await saveFolders([drive]);
    for (const p of [join(outside, "app"), drive, join(drive, "app", "src"), "relative/app", "/etc"]) {
      const r = await prompt(p, "x");
      expect(r.statusCode, p).toBe(400);
      expect(r.json().code, p).toBe("repo-not-in-folders");
    }
    // A folder whose .git is not a repository is neither a repository nor a plain folder.
    mkdirSync(join(drive, "broken"));
    writeFileSync(join(drive, "broken", ".git"), "not a gitdir\n");
    const broken = await prompt(join(drive, "broken"), "x");
    expect(broken.statusCode).toBe(404);
    expect(broken.json().code).toBe("repo-not-found");
  });

  it("takes a task in a plain folder: its card works in a copy, and the folder gets no .git (folders-or-repos)", async () => {
    mkdirSync(join(drive, "plain"));
    writeFileSync(join(drive, "plain", "notes.md"), "hello\n");
    await saveFolders([drive]);
    const plain = await prompt(join(drive, "plain"), "Tidy the notes");
    expect(plain.statusCode, plain.body).toBe(201);
    expect(plain.json().project_created).toBe(true);
    const cap = (await captures()).find((c) => c.text.includes("Tidy the notes"));
    expect(cap?.checkout?.path).toMatch(/\/\.worktrees\/plain\//);
    expect(existsSync(join(drive, "plain", ".git"))).toBe(false);
  });

  it("refuses empty text and text over the capture limit, removing the worktree it made", async () => {
    gitRepo(join(drive, "app"));
    await saveFolders([drive]);
    await makeProject("app", drive);
    const empty = await prompt(join(drive, "app"), "   ");
    expect(empty.statusCode).toBe(400);
    expect(existsSync(join(drive, ".worktrees"))).toBe(false);
    const huge = await prompt(join(drive, "app"), "x".repeat(200_000));
    expect(huge.statusCode).toBe(400);
    expect(huge.json().code).toBe("too-large");
    // The worktree it made for the refused card is gone again.
    const wt = join(drive, ".worktrees", "app");
    expect(!existsSync(wt) || execFileSync("ls", [wt]).toString().trim() === "").toBe(true);
    expect(execFileSync("git", ["-C", join(drive, "app"), "worktree", "list"]).toString().trim().split("\n")).toHaveLength(1);
  });

  it("the CLI token can prompt into a repo with a project, and into one without (the project is made)", async () => {
    gitRepo(join(drive, "app"));
    gitRepo(join(drive, "other"));
    await saveFolders([drive]);
    await makeProject("app", drive);
    const ok = await h.app.inject({ method: "POST", url: "/prompt", headers: cli, payload: { repo_path: join(drive, "app"), text: "From the terminal" } });
    expect(ok.statusCode, ok.body).toBe(201);
    expect((await captures()).find((c) => c.id === ok.json().card_id)!.source).toBe("cli");
    const none = await h.app.inject({ method: "POST", url: "/prompt", headers: cli, payload: { repo_path: join(drive, "other"), text: "x" } });
    expect(none.statusCode, none.body).toBe(201);
    expect(none.json().project_created).toBe(true);
    // Issue #401: the factory Light record says the command line made that project, and says a press
    // only for a project the app's own request made.
    gitRepo(join(drive, "pressed"));
    const web = await prompt(join(drive, "pressed"), "y");
    expect(web.statusCode, web.body).toBe(201);
    const factorySubject = async (id: string) => {
      const body = (await h.admin.query<{ body: Record<string, unknown> }>("select body from projects where id = $1", [id])).rows[0]!.body;
      // The factory default only stands while passkeys are off; this file runs with them on.
      const passkeys = process.env.CONTROLROD_PASSKEYS;
      delete process.env.CONTROLROD_PASSKEYS;
      try {
        return (await factoryPolicy(h.admin, body))?.subject_digest;
      } finally {
        if (passkeys !== undefined) process.env.CONTROLROD_PASSKEYS = passkeys;
      }
    };
    expect(await factorySubject(none.json().project_id)).toBe(FACTORY_SUBJECT_CLI);
    expect(await factorySubject(web.json().project_id)).toBe(FACTORY_SUBJECT);
  });

  it("expected_to_start is false when the passkey that signed the project's policy is no longer valid", async () => {
    gitRepo(join(drive, "app"));
    await saveFolders([drive]);
    const projectId = await makeProject("app", drive);
    expect((await prompt(join(drive, "app"), "first")).json().expected_to_start).toBe(true);
    await h.admin.query("update projects set body = jsonb_set(body, '{signing_policy,assertion,credential_id}', '\"gone\"') where id = $1", [projectId]);
    const r = await prompt(join(drive, "app"), "second");
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().expected_to_start).toBe(false);
  });

  it("expected_to_start is false while no real agent is ready, even with the practice agents ready (#443)", async () => {
    gitRepo(join(drive, "app"));
    await saveFolders([drive]);
    await makeProject("app", drive);
    try {
      await reportAgents([{ runtime: "claude", ready: false, login_checked: true, reason: "not signed in" }, { runtime: "practice", ready: true, login_checked: true }]);
      expect((await prompt(join(drive, "app"), "no agent")).json().expected_to_start).toBe(false);
      await h.admin.query("delete from settings where key = 'runtime_status'");
      expect((await prompt(join(drive, "app"), "no report yet")).json().expected_to_start).toBe(false);
    } finally {
      await reportAgents([{ runtime: "claude", ready: true, login_checked: true }]);
    }
  });

  it("expected_to_start follows the owner's signed default for a project made by a press, and not before it is signed", async () => {
    gitRepo(join(drive, "app"));
    await saveFolders([drive]);
    const made = await post("/admin/commands/project.workspace-create", { payload: { name: "app", repo: "app", workspaceRoot: drive } });
    expect(made.statusCode, made.body).toBe(200);
    expect(made.json().signing).toBeUndefined();
    expect((await prompt(join(drive, "app"), "before the default")).json().expected_to_start).toBe(false);
    expect((await signed("settings.default-signing-policy", { preset: "balanced" })).statusCode).toBe(200);
    expect((await prompt(join(drive, "app"), "after the default")).json().expected_to_start).toBe(true);
    await h.admin.query("delete from settings where key like 'default_signing_policy:%'");
  });

  it("a plain file called .git does not make a repository", async () => {
    mkdirSync(join(drive, "fake"));
    writeFileSync(join(drive, "fake", ".git"), "not a repo\n");
    gitRepo(join(drive, "real"));
    await saveFolders([drive]);
    expect((await local()).map((r) => r.name)).toEqual(["real"]);
    const r = await prompt(join(drive, "fake"), "x");
    expect(r.statusCode).toBe(404);
    expect(r.json().code).toBe("repo-not-found");
  });

  it("a linked worktree is not listed and is not prompted into", async () => {
    gitRepo(join(drive, "main"));
    execFileSync("git", ["-C", join(drive, "main"), "worktree", "add", "-q", join(drive, "main-wt")], { stdio: "pipe" });
    await saveFolders([drive]);
    expect((await local()).map((r) => r.name)).toEqual(["main"]);
    const r = await prompt(join(drive, "main-wt"), "Fix the readme");
    expect(r.statusCode).toBe(404);
    expect(r.json().message).toContain("is a git worktree");
  });

  it("a linked worktree of a repository whose metadata is kept elsewhere (--separate-git-dir) is also skipped", async () => {
    const meta = join(scratch, "metadata");
    const main = join(drive, "sep");
    execFileSync("git", ["init", "-q", "--separate-git-dir", meta, main], { stdio: "pipe" });
    execFileSync("git", ["-C", main, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "init"], { stdio: "pipe" });
    execFileSync("git", ["-C", main, "worktree", "add", "-q", join(drive, "sep-wt")], { stdio: "pipe" });
    await saveFolders([drive]);
    expect((await local()).map((r) => r.name)).toEqual(["sep"]);
    expect((await prompt(join(drive, "sep-wt"), "Fix the readme")).json().message).toContain("is a git worktree");
  });
});
