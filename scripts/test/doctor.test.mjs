import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { CLAUDE_NATIVE_INSTALL, agentCliRows, agentRunProblems, checkMachine, checkoutPnpm, machine, projectRepoRows, projectRepoWarningRows } from "../lib/doctor.mjs";

const ELF = Buffer.from([0x7f, 0x45, 0x4c, 0x46]);
const SCRIPT = Buffer.from("#!/u");

// A stand-in machine: a platform, a user id and the commands on PATH (with what --version says).
function fake({ os = "linux", uid = 1000, env = {}, path = {}, bwrapWorks = true, heads = {} } = {}) {
  const ran = [];
  return {
    ran,
    platform: () => os,
    getuid: () => uid,
    env,
    node: "22.24.0",
    nodeFloor: "22.23.4",
    pnpm: { cmd: "pnpm" },
    which: (cmd) => (cmd in path ? `/usr/bin/${cmd}` : null),
    version: (cmd) => (cmd in path ? path[cmd] : null),
    run: (cmd, args) => {
      ran.push([cmd, ...args]);
      return { status: bwrapWorks ? 0 : 1 };
    },
    realpath: (p) => p,
    head: (p) => heads[p] ?? ELF,
  };
}

const tools = { node: "v22.24.0", pnpm: "10.0.0", go: "go1.24", python3: "Python 3.13" };
const linuxReady = { ...tools, bwrap: "0.9", socat: "1.8", claude: "2.1.0" };

test("as root, doctor says so in one row and still checks the rest (CLI-7)", () => {
  const r = checkMachine(fake({ uid: 0, path: linuxReady }));
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /^MISSING {2}ordinary user: you are running as root/);
  assert.ok(r.lines.some((l) => l.startsWith("ok    pnpm")), "the other tools are still checked");
  assert.ok(r.agentLines.some((l) => l.startsWith("ok    agent runs")));
});

test("as root with a database of your own, there is no root row", () => {
  const r = checkMachine(fake({ uid: 0, env: { CONTROLROD_DATABASE_URL: "postgres://x" }, path: linuxReady }));
  assert.equal(r.ok, true);
  assert.ok(!r.lines.some((l) => l.includes("root")));
});

test("a machine that can run agents passes doctor --strict", () => {
  const r = checkMachine(fake({ path: linuxReady }));
  assert.equal(r.ok, true);
  assert.equal(r.agentsOk, true);
  assert.equal(r.blocking, false);
  assert.deepEqual(r.notes, []);
});

test("missing bubblewrap and socat are agent problems: the app can start, --strict fails (CLI-6)", () => {
  const r = checkMachine(fake({ path: { ...tools, claude: "2.1.0" } }), { me: "controlrod" });
  assert.equal(r.ok, true, "the app still starts");
  assert.equal(r.agentsOk, false);
  assert.ok(r.agentLines.some((l) => l.includes("bubblewrap is missing: sudo apt install bubblewrap")));
  assert.ok(r.agentLines.some((l) => l.includes("socat is missing")));
  assert.ok(r.notes.some((n) => n.includes("`controlrod doctor --strict` exits 1")));
});

test("a bubblewrap that cannot make a sandbox points to the Linux setup", () => {
  const d = fake({ path: linuxReady, bwrapWorks: false });
  const problems = agentRunProblems(d);
  assert.equal(problems.length, 1);
  assert.match(problems[0].text, /Linux setup/);
  assert.equal(d.ran[0][0], "bwrap");
});

test("native Windows is a MISSING row that points to WSL2 (CLI-6)", () => {
  const r = checkMachine(fake({ os: "win32", uid: undefined, path: { ...tools, claude: "2.1.0" } }));
  assert.equal(r.blocking, true);
  assert.equal(r.agentsOk, false);
  const row = r.agentLines.find((l) => l.includes("agent runs"));
  assert.match(row, /^MISSING {2}agent runs: native Windows can't run agents\. Install WSL2/);
});

test("no agent CLI at all fails --strict and says how to install Claude Code natively", () => {
  const r = checkMachine(fake({ path: { ...tools, bwrap: "0.9", socat: "1.8" } }));
  assert.equal(r.agentsOk, false);
  assert.ok(r.agentLines.some((l) => l.includes("claude (Claude Code): not installed") && l.includes(CLAUDE_NATIVE_INSTALL)));
});

test("a Claude Code that starts through a script gets the native install command (DMN-3, RM-6)", () => {
  const rows = agentCliRows(fake({ path: linuxReady, heads: { "/usr/bin/claude": SCRIPT } }));
  const row = rows.find((l) => l.includes("claude (Claude Code)"));
  assert.match(row, /^-- {4}claude \(Claude Code\): starts through a script/);
  assert.ok(row.includes(CLAUDE_NATIVE_INSTALL));
});

test("a native Claude Code is ok with its version", () => {
  const rows = agentCliRows(fake({ path: linuxReady }));
  assert.ok(rows.includes("ok    claude (Claude Code, your login): 2.1.0"));
});

test("on Linux, Antigravity says it runs on macOS only, and Grok CLI counts (RM-6)", () => {
  const d = fake({ path: { ...linuxReady, agy: "1.0", grok: "0.5" } });
  const rows = agentCliRows(d);
  assert.ok(rows.includes("--    agy (Antigravity): found, but Control Rod runs it on macOS only (its sandbox is checked there alone)"));
  assert.ok(rows.includes("ok    grok (Grok CLI): 0.5"));
  // Found but not startable here, so they do not count as an agent that can run.
  const only = checkMachine(fake({ path: { ...tools, bwrap: "0.9", socat: "1.8", agy: "1.0" } }));
  assert.equal(only.agentsOk, false);
  const grokOnly = checkMachine(fake({ path: { ...tools, bwrap: "0.9", socat: "1.8", grok: "0.5" } }));
  assert.equal(grokOnly.agentsOk, true);
});

test("on macOS, Antigravity counts as an agent that can run", () => {
  const r = checkMachine(fake({ os: "darwin", path: { ...tools, "sandbox-exec": "", agy: "1.0" } }));
  assert.equal(r.agentsOk, true);
  assert.ok(r.agentLines.includes("ok    agy (Antigravity): 1.0"));
});

test("an installed app is not asked for the tools a checkout builds with", () => {
  const none = fake({ path: { bwrap: "0.9", socat: "1.8", claude: "2.1.0" } });
  const installed = checkMachine(none, { packaged: true });
  assert.equal(installed.ok, true);
  assert.deepEqual(installed.lines, ["ok    runtime: built in (node 22.24.0)"]);
  const checkout = checkMachine(none);
  assert.equal(checkout.ok, false, "a checkout still needs them");
  assert.ok(checkout.lines.some((l) => l.startsWith("MISSING  pnpm")));
});

// Issue #446. The stand-in pnpm does what pnpm does: it answers as the version the current folder's
// package.json pins, and as its own version anywhere else. doctor is run from another folder, as
// `controlrod doctor` can be, while update always starts pnpm in the checkout.
test("doctor reports the pnpm update runs, not the pnpm of the folder it is run from (#446)", { skip: process.platform === "win32" }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "cr-doctor-pnpm-"));
  const [bin, checkout, elsewhere] = ["bin", "checkout", "elsewhere"].map((n) => join(dir, n));
  for (const d of [bin, checkout, elsewhere]) mkdirSync(d);
  writeFileSync(join(checkout, "package.json"), JSON.stringify({ packageManager: "pnpm@10.99.1" }));
  writeFileSync(join(bin, "pnpm"), '#!/bin/sh\npinned=$(sed -n \'s/.*"packageManager":"pnpm@\\([^"]*\\)".*/\\1/p\' package.json 2>/dev/null)\necho "${pinned:-9.15.0}"\n');
  chmodSync(join(bin, "pnpm"), 0o755);
  const before = { cwd: process.cwd(), path: process.env.PATH };
  t.after(() => {
    process.chdir(before.cwd);
    process.env.PATH = before.path;
  });
  process.env.PATH = `${bin}${delimiter}${before.path}`;
  process.chdir(elsewhere);

  const pnpm = checkoutPnpm(checkout, process.env);
  const d = machine(process.env, pnpm, "22.23.4");
  assert.equal(d.version("pnpm"), "9.15.0", "the old lookup: pnpm --version in the folder doctor was run from");
  // What update's install starts (scripts/cr.mjs updateCommand), asked for its version.
  const updateRuns = spawnSync(pnpm.cmd, ["--version"], { encoding: "utf8", ...pnpm.opts }).stdout.trim();
  assert.equal(updateRuns, "10.99.1");
  assert.ok(checkMachine(d).lines.includes(`ok    pnpm: ${updateRuns}`), "doctor reports the version update runs");
});

test("an old node is MISSING with what was found", () => {
  const d = fake({ path: { ...linuxReady, node: "v20.1.0" } });
  d.node = "20.1.0";
  const r = checkMachine(d);
  assert.equal(r.ok, false);
  assert.ok(r.lines.includes("MISSING  node 22.23.4+: found v20.1.0, need >= v22.23.4"));
});

test("warns about a project whose repo folder is missing: repoint under Repo folders, and the folders add hint only when it helps", () => {
  const projects = [
    { id: "P1", name: "Lost", repo: "FlyFission/app", workspaceRoot: "" },
    { id: "P2", name: "Fine", repo: "fine", workspaceRoot: "/work" },
    { id: "P3", name: "Other root", repo: "gone.git", workspaceRoot: "/elsewhere" },
    { id: "P4", name: "No repo", repo: "", workspaceRoot: "" },
  ];
  // /elsewhere exists; the default root (the missing ~/projects) does not.
  const isDir = (p) => p === "/work/fine" || p === "/elsewhere";
  const rows = projectRepoRows(projects, { defaultRoot: "/home/me/projects", isDir });
  assert.deepEqual(rows, [
    "--    Project Lost: its repository folder /home/me/projects/app is missing. Repoint it under Repo folders in Setup. If no Repo folder holds it yet, first run: controlrod folders add <the folder that holds it>",
    "--    Project Other root: its repository folder /elsewhere/gone.git is missing. Repoint it under Repo folders in Setup. If no Repo folder holds it yet, first run: controlrod folders add <the folder that holds it>",
  ]);
  // A Repo folder already holds a same-named repo: no folders add hint at all.
  const held = projectRepoRows(projects, { defaultRoot: "/home/me/projects", isDir: (p) => isDir(p) || p === "/Volumes/P7/dev/repos/gone.git", folders: ["/Volumes/P7/dev/repos"] });
  assert.equal(held[1], "--    Project Other root: its repository folder /elsewhere/gone.git is missing. Repoint it under Repo folders in Setup.");
  // The hint never names a folder: the project's own root is known not to hold the repository.
  assert.ok(rows.every((r) => !r.includes("folders add /")));
  assert.deepEqual(projectRepoRows(projects, { defaultRoot: "/work", isDir: () => true }), []);
});

test("project rows skip unsafe repo names, expand ~, and still show when the default root can't be fetched", async () => {
  const projects = [
    { name: "Tilde", repo: "app", workspaceRoot: "~/work" },
    { name: "Hidden", repo: ".ssh", workspaceRoot: "" },
    { name: "Dashed", repo: "-rf", workspaceRoot: "" },
    { name: "Default", repo: "svc", workspaceRoot: "" },
  ];
  const call = async (method, path) => {
    if (path === "/workspace/projects") return projects;
    throw new Error("down");
  };
  const rows = await projectRepoWarningRows(call, { isDir: () => false, env: {}, home: "/home/me" });
  assert.deepEqual(rows.map((r) => r.match(/folder (\S+) is missing/)[1]), ["/home/me/work/app", "/home/me/projects/svc"]);
  const env = { CONTROLROD_WORKSPACE_ROOT: "/srv/code" };
  assert.match((await projectRepoWarningRows(call, { isDir: () => false, env, home: "/home/me" }))[1], /\/srv\/code\/svc/);
});

test("OpenCode is ok and startable on Linux when on PATH", () => {
  const rows = agentCliRows(fake({ path: { ...linuxReady, opencode: "1.19.6" } }));
  assert.ok(rows.includes("ok    opencode (OpenCode, open models): 1.19.6"));
  assert.ok(!agentCliRows(fake({ path: linuxReady })).some((l) => l.includes("opencode")));
  const only = checkMachine(fake({ os: "linux", path: { ...tools, bwrap: "0.9", socat: "1.8", opencode: "1.19.6" } }));
  assert.equal(only.agentsOk, true);
  assert.ok(only.agentLines.includes("ok    opencode (OpenCode, open models): 1.19.6"));
});

test("on macOS, OpenCode warns about issue #505 and does not count as startable", () => {
  const r = checkMachine(fake({ os: "darwin", path: { ...tools, "sandbox-exec": "", opencode: "1.19.6" } }));
  assert.equal(r.agentsOk, false);
  const row = r.agentLines.find((l) => l.includes("opencode"));
  assert.match(row, /^-- {4}opencode \(OpenCode, open models\):.*#505/);
});

test("on Windows, OpenCode reports non-ok and does not count as startable", () => {
  const r = checkMachine(fake({ os: "win32", uid: undefined, path: { ...tools, opencode: "1.19.6" } }));
  assert.equal(r.agentsOk, false);
  const row = r.agentLines.find((l) => l.includes("opencode"));
  assert.match(row, /^-- {4}opencode \(OpenCode, open models\):.*Linux only.*#505/);
});
