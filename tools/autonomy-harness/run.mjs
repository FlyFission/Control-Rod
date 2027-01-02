#!/usr/bin/env node
/**
 * Autonomy harness: runs the real card loop (prompt, intake, release, claim, fenced checkout,
 * setup, author, test gate, checker, accept, landing) with the real Claude Code CLI against a
 * scripted provider, under injected host faults, and scores how many cards finish alone.
 *
 *   node tools/autonomy-harness/run.mjs [--faults all|none|<name,...>] [--threshold 0.5] [--gate alone|expected] [--json out.json]
 *                                      [--run-as <user>] [--skip-build] [--keep] [--list]
 *
 * Linux: needs root (or passwordless sudo) for one private mount namespace. The build runs first, as
 * the person who started the harness (before sudo), so nothing in the checkout or their caches ends up
 * owned by root; the stack runs as --run-as (default: $SUDO_USER, else "ubuntu", else "runner").
 * Exits 1 below the threshold, 2 on a harness error. See README.md.
 *
 * Process levels on Linux: [person] -> sudo -> [root, outside] -> unshare -> [root, inside: the stack].
 * Each outer level passes a stop signal in and waits for the level below; only the innermost one
 * handles signals itself (stops the stack). The root-outside level owns the work folder and removes it.
 */
import { copyFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { tmpdir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scenarioClock } from "./lib/phases.mjs";
import { Client } from "./lib/client.mjs";
import { makeFixtureRepo } from "./lib/fixtures.mjs";
import { awaitChild, inNamespace, macGlobal, reexecInNamespace } from "./lib/netns.mjs";
import { startProvider } from "./lib/provider.mjs";
import { observe } from "./lib/observe.mjs";
import { startStack, userOf, chownTree, runAs, asUser } from "./lib/stack.mjs";
import { makeTls } from "./lib/tls.mjs";
import { SCENARIOS, authorFiles } from "./scenarios.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const OS = platform();

function args(argv) {
  const a = { online: false, faults: "all", threshold: 0, json: "", runAs: "", skipBuild: false, keep: false, list: false, macGlobal: false, settleMs: 0, gate: "alone" };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => argv[++i];
    if (k === "--faults") a.faults = v();
    else if (k === "--threshold") a.threshold = Number(v());
    else if (k === "--gate") a.gate = v() === "expected" ? "expected" : "alone";
    else if (k === "--json") a.json = resolve(v());
    else if (k === "--run-as") a.runAs = v();
    else if (k === "--skip-build") a.skipBuild = true;
    else if (k === "--keep") a.keep = true;
    else if (k === "--list") a.list = true;
    else if (k === "--mac-global") a.macGlobal = true;
    else if (k === "--settle-ms") a.settleMs = Number(v());
    else if (k === "--online") a.online = true;
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

const opts = args(process.argv.slice(2));
const log = (...m) => console.error(`[harness ${new Date().toISOString().slice(11, 19)}]`, ...m);

function selected() {
  if (opts.faults === "all") return SCENARIOS;
  const names = opts.faults.split(",").map((s) => s.trim()).flatMap((n) => (n === "none" ? SCENARIOS.filter((s) => s.fault === "none").map((s) => s.name) : [n]));
  const unknown = names.filter((n) => !SCENARIOS.some((s) => s.name === n));
  if (unknown.length) throw new Error(`unknown scenario(s): ${unknown.join(", ")}`);
  return SCENARIOS.filter((s) => names.includes(s.name));
}

function which(bin, path = process.env.PATH ?? "") {
  for (const d of path.split(":")) if (d && existsSync(join(d, bin))) return join(d, bin);
  return "";
}

/** PATH for the stack: the host toolchain the cards need, and no agent CLI other than claude. */
function stackPath() {
  const dirs = [];
  for (const b of ["node", "pnpm", "go", "git", "python3", "claude", "bwrap", "socat", "rg", "initdb"]) {
    const p = which(b, `${process.env.PATH}:/usr/lib/postgresql/16/bin:/usr/lib/postgresql/17/bin`);
    if (p && !dirs.includes(dirname(p))) dirs.push(dirname(p));
  }
  for (const d of ["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]) if (!dirs.includes(d)) dirs.push(d);
  const others = ["codex", "opencode", "grok", "gemini", "agy", "antigravity"];
  return dirs.filter((d) => !others.some((o) => existsSync(join(d, o)))).join(":");
}

/**
 * Versions of the host toolchain. Each probe runs with a throwaway HOME and no XDG folders, so a probe
 * run as root (`claude --version` in particular) never writes into the person's own ~/.claude or caches.
 */
function hostFacts() {
  const home = mkdtempSync(join(tmpdir(), "autonomy-harness-facts-"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("XDG_")));
  Object.assign(env, { HOME: home });
  const v = (cmd, a) => { try { return execFileSync(cmd, a, { encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n")[0]; } catch { return "missing"; } };
  try {
    return {
      os: `${OS} ${v("uname", ["-r"])}`,
      commit: v("git", ["-c", `safe.directory=${REPO}`, "-C", REPO, "rev-parse", "--short=12", "HEAD"]),
      claude: v(which("claude") || "claude", ["--version"]),
      node: process.version, pnpm: v("pnpm", ["--version"]), go: v("go", ["version"]), python: v("python3", ["--version"]),
      bwrap: OS === "linux" ? v("bwrap", ["--version"]) : "n/a",
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** The checkout's owner, when this process is root and someone else owns the checkout: the build runs as them. */
function repoOwner() {
  if (process.getuid?.() !== 0) return null;
  const { uid, gid } = statSync(REPO);
  if (uid === 0) return null;
  let home = "";
  try { home = execFileSync("getent", ["passwd", String(uid)], { encoding: "utf8" }).split(":")[5] ?? ""; } catch { /* macOS: no getent */ }
  if (!home) try { home = execFileSync("sh", ["-c", 'eval echo "~$(id -nu "$1")"', "sh", String(uid)], { encoding: "utf8" }).trim(); } catch { /* none */ }
  return { uid, gid, home };
}

/**
 * Builds the spec package, the control plane (services/api/dist) and the daemon into `outDir`, before
 * any network namespace (go may fetch modules). Run as the person who owns the checkout, with their own
 * HOME, so dist/ and the go and pnpm caches stay theirs. --skip-build reuses services/api/dist and
 * AH_DAEMON_BIN.
 */
function build(outDir) {
  const daemonBin = join(outDir, "controlrod");
  if (opts.skipBuild && existsSync(join(REPO, "services/api/dist/server.js")) && process.env.AH_DAEMON_BIN) {
    copyFileSync(process.env.AH_DAEMON_BIN, daemonBin);
    return daemonBin;
  }
  const owner = repoOwner();
  const run = (cmd, a, cwd) => {
    if (!owner) return execFileSync(cmd, a, { cwd, stdio: ["ignore", "ignore", "inherit"] });
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("XDG_") && !k.startsWith("SUDO_")));
    Object.assign(env, { HOME: owner.home || mkdtempSync(join(tmpdir(), "autonomy-harness-home-")) });
    const u = asUser({ uid: owner.uid, gid: owner.gid, name: String(owner.uid) }, cmd, a);
    return execFileSync(u.cmd, u.args, { cwd, env, stdio: ["ignore", "ignore", "inherit"], ...u.opts });
  };
  log(`building the spec package, the control plane and the daemon${owner ? ` as uid ${owner.uid}` : ""}`);
  run("pnpm", ["--filter", "@control-rod/spec", "run", "build"], REPO);
  run("pnpm", ["--filter", "@control-rod/api", "run", "build"], REPO);
  // The binary is written where the builder can write, then copied into place.
  const tmpBin = owner ? join(mkdtempSync(join(tmpdir(), "autonomy-harness-bin-")), "controlrod") : daemonBin;
  if (owner) chownTree(dirname(tmpBin), { uid: owner.uid, gid: owner.gid });
  run("go", ["build", "-o", tmpBin, "./cmd/controlrod"], join(REPO, "daemon"));
  if (tmpBin !== daemonBin) {
    copyFileSync(tmpBin, daemonBin);
    rmSync(dirname(tmpBin), { recursive: true, force: true });
  }
  return daemonBin;
}

function runAsUser() {
  const name = opts.runAs || process.env.SUDO_USER || ["ubuntu", "runner"].find((u) => { try { return userOf(u); } catch { return false; } });
  return process.getuid?.() === 0 ? userOf(name) : null;
}

/** The work folder when the run ends: removed, or with --keep handed to the stack user. */
function finishWork(work, as) {
  if (opts.keep) {
    if (as) chownTree(work, as);
    log(`kept ${work}`);
  } else {
    rmSync(work, { recursive: true, force: true });
  }
}

let current = null;
const cleanups = [];
/** Only the process that runs the stack handles stop signals itself: it stops the stack, undoes host changes, then exits. */
function handleStops() {
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, async () => {
      log(`${sig}: stopping the stack`);
      await current?.stop({ keep: opts.keep }).catch(() => undefined);
      for (const f of cleanups.splice(0).reverse()) try { f(); } catch { /* best effort */ }
      process.exit(130);
    });
  }
}

async function runScenario(sc, ctx) {
  const state = { quotaUntil: Date.now() + (sc.quotaMs ?? 0) };
  ctx.active.set(sc.name, { ...sc, quota: sc.quota ? (c) => sc.quota(c, state) : undefined });
  const base = mkdtempSync(join(ctx.work, `${sc.name}-`));
  chmodSync(base, 0o755);
  const started = Date.now();
  const { phases, time } = scenarioClock(sc.name, log);
  let stack, report;
  try {
    stack = await time("control plane", () => startStack({
      base, repoRoot: REPO, daemonBin: ctx.daemonBin, as: ctx.as, path: ctx.path, daemonEnv: sc.daemonEnv, apiEnv: sc.apiEnv,
      tmp: ctx.tmp, daemonTimeout: sc.daemonTimeout ?? "20m",
    }));
    current = stack;
    const client = new Client(stack.url);
    await time("setup", () => client.setup(stack.crhome));
    const repo = join(stack.repos, sc.fixture);
    const write = (dir, rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
    const baseCommit = makeFixtureRepo(sc.fixture, repo, { PNPM_VERSION: ctx.facts.pnpm, ...(sc.vars ?? {}) }, sc.mutate ? (d) => sc.mutate(d, write) : undefined, ctx.as);
    const project = await time("project", () => client.project(sc.fixture, stack.repos, { author: "claude", checker: "fake" }));
    await time("daemon start", () => stack.startDaemon());
    const typed = `${sc.typed ?? (sc.agent ? "Add a small helper with a test" : "Do the task")} (ah-scenario=${sc.name})`;
    const made = await time("submit", () => client.prompt(repo, typed));
    log(`${sc.name}: card ${made.card_id} in project ${project.id ?? made.project_id}`);
    let killed = false;
    const onTick = async ({ pkgs }) => {
      // The crash fault: kill the daemon while the author's run is in flight, then start it again.
      if (!sc.killDaemonDuringAuthor || killed) return;
      const pkg = pkgs.find(v => v.runs?.some(r => r.role === "author" && r.status === "running"));
      if (!pkg) return;
      await new Promise((r) => setTimeout(r, 4000));
      const fresh = await client.get(`/packages/${pkg.package.id}`);
      if (!fresh.runs?.some(r => r.role === "author" && r.status === "running")) return;
      log(`${sc.name}: killing the daemon (SIGKILL) mid-run`);
      await time("interrupt", () => stack.killDaemon("SIGKILL"));
      killed = true;
      await new Promise((r) => setTimeout(r, 3000));
      await time("daemon restart", () => stack.startDaemon());
      log(`${sc.name}: daemon started again`);
    };
    const result = await time("observe", () => observe({ client, sc, captureId: made.card_id, deadlineMs: sc.settleMs || opts.settleMs || 0, minWatchMs: sc.minWatchMs ?? 0, log, onTick }));
    if (sc.killDaemonDuringAuthor && !killed) throw new Error("The daemon restart scenario never observed a running author.");
    if (result.outcome === "finished") {
      // Proof the work landed: main moved past the fixture base, holds every file the scripted author
      // wrote, and holds the commit each landing record names.
      const git = (...a) => runAs(ctx.as, "git", ["-C", repo, ...a]).trim();
      const head = git("rev-parse", "main");
      const files = head === baseCommit ? [] : git("diff", "--name-only", baseCommit, head).split("\n").filter(Boolean);
      const wanted = authorFiles(sc);
      const missing = wanted.filter((f) => !files.includes(f));
      const commits = (result.landed_events ?? []).map((e) => String(e.data?.commit ?? "")).filter(Boolean);
      const offMain = commits.filter((c) => { try { git("merge-base", "--is-ancestor", c, "main"); return false; } catch { return true; } });
      result.landed_files = files;
      result.landed_reported_files = (result.landed_events ?? []).reduce((n, e) => n + (Number(e.data?.files) || 0), 0);
      if (!files.length) Object.assign(result, { outcome: "stopped", reason: `the card says it landed, but main is still the fixture base (${baseCommit.slice(0, 10)})` });
      else if (missing.length) Object.assign(result, { outcome: "stopped", reason: `the card says it landed, but main lacks the author's ${missing.join(", ")}` });
      else if (!commits.length) Object.assign(result, { outcome: "stopped", reason: "the landing record names no commit" });
      else if (offMain.length) Object.assign(result, { outcome: "stopped", reason: `the landing record names ${offMain.map((c) => c.slice(0, 10)).join(", ")}, which main does not hold` });
    }
    report = { ...result, phases, base_commit: baseCommit, logs: opts.keep ? base : undefined };
  } catch (e) {
    report = { phases, outcome: "harness-error", reason: String(e?.message ?? e).slice(0, 600), logs: opts.keep || !stack ? base : undefined,
      daemon_tail: stack?.log("daemon").slice(-1500), api_tail: stack?.log("api").slice(-1500) };
  } finally {
    ctx.active.delete(sc.name);
    try {
      if (stack) await time("shutdown", () => stack.stop({ keep: opts.keep }));
    } catch (error) {
      report.outcome = "harness-error";
      report.reason = [report.reason, "Shutdown failed. " + String(error)].filter(Boolean).join(" ");
    } finally {
      current = null;
    }
  }
  return { ...report, seconds: Math.round((Date.now() - started) / 1000) };
}

/**
 * Pass: a finish expectation needs the card accepted with no person action and its work on main; a
 * stop expectation needs one settled stop whose reason matches, no more than one author round, no
 * more author runs than the scenario allows (0 where the correct stop comes before any author run),
 * and no more person decisions than it allows (0 where nobody should have pressed anything yet).
 */
function judge(sc, r) {
  if (r.outcome === "skipped") return "skip";
  if (r.outcome === "harness-error") return "error";
  if (sc.expect.kind === "finish") return r.outcome === "finished" ? "PASS" : "FAIL";
  const runsOk = sc.expect.maxAuthorRuns === undefined || (r.author_runs ?? 0) <= sc.expect.maxAuthorRuns;
  const pressesOk = sc.expect.maxPersonDecisions === undefined || (r.person_decisions ?? 0) <= sc.expect.maxPersonDecisions;
  return r.outcome === "stopped" && sc.expect.reason.test(r.reason ?? "") && (r.rounds ?? 0) <= 1 && runsOk && pressesOk ? "PASS" : "FAIL";
}

function table(rows) {
  const cols = ["scenario", "expected", "actual", "result", "rounds", "runs a/c", "secs", "reason"];
  const data = rows.map((r) => [r.name, r.expected, r.actual, r.result, String(r.rounds ?? ""), r.author_runs === undefined ? "" : `${r.author_runs}/${r.check_runs}`, String(r.seconds ?? ""), (r.reason ?? "").replace(/\s+/g, " ").slice(0, 110)]);
  const w = cols.map((c, i) => Math.max(c.length, ...data.map((d) => d[i].length)));
  const line = (cells) => cells.map((c, i) => c.padEnd(w[i])).join(" | ");
  return [line(cols), w.map((n) => "-".repeat(n)).join("-|-"), ...data.map(line)].join("\n");
}

/** The person's level (Linux): build as the person, then run the harness again as root through sudo, and wait for it. */
async function viaSudo() {
  const user = process.env.USER || userOf(process.env.LOGNAME)?.name;
  const prebuilt = mkdtempSync(join(tmpdir(), "autonomy-harness-build-"));
  try {
    const bin = opts.skipBuild && process.env.AH_DAEMON_BIN ? resolve(process.env.AH_DAEMON_BIN) : build(prebuilt);
    log("re-running under sudo for a private mount namespace (nothing outside it changes)");
    // sudo's secure_path would replace PATH; `env` puts the person's PATH (their node, pnpm, go, claude) back.
    const child = spawn("sudo", ["-n", "-E", "env", `PATH=${process.env.PATH ?? ""}`, `AH_PREBUILT=${bin}`,
      process.execPath, ...process.argv.slice(1), ...(opts.runAs ? [] : ["--run-as", user])], { stdio: "inherit" });
    return await awaitChild(child);
  } finally {
    rmSync(prebuilt, { recursive: true, force: true });
  }
}

/** Root, outside the namespace (Linux): the work folder, the daemon binary and the CA, then the namespace. */
async function outsideNamespace() {
  const as = runAsUser();
  const work = mkdtempSync(join(process.env.AH_TMP ?? tmpdir(), "autonomy-harness-"));
  chmodSync(work, 0o755);
  try {
    const daemonBin = join(work, "controlrod");
    if (process.env.AH_PREBUILT) copyFileSync(process.env.AH_PREBUILT, daemonBin);
    else build(work);
    const tls = makeTls(work);
    return await reexecInNamespace(work, tls, process.argv.slice(1), { offline: !opts.online });
  } finally {
    finishWork(work, as);
  }
}

async function main() {
  if (opts.list) {
    for (const s of SCENARIOS) console.log(`${s.name.padEnd(30)} ${s.expect.kind.padEnd(7)} ${s.platforms.join(",").padEnd(13)} ${s.fault}`);
    return 0;
  }
  if (OS === "linux" && !inNamespace()) return process.getuid() !== 0 ? viaSudo() : outsideNamespace();

  // From here on this process runs the stack.
  handleStops();
  const as = runAsUser();
  const ownWork = !process.env.AH_WORK;
  // The real path: macOS tmpdir() is under /var, a link to /private/var, and Repo folders are
  // compared by real path, so a linked path is "not inside one of your Repo folders".
  const work = realpathSync(process.env.AH_WORK ?? mkdtempSync(join(tmpdir(), "autonomy-harness-")));
  // mkdtemp makes the folder 0700 and owned by root; the stack user must reach the daemon binary and
  // the scenario folders inside it, as outsideNamespace() allows on Linux.
  if (ownWork) chmodSync(work, 0o755);
  // Outside Linux nothing outside this process owns the work folder: it is removed (or kept) here.
  if (ownWork) cleanups.push(() => finishWork(work, as));
  try {
    return await inside(work, as);
  } finally {
    for (const f of cleanups.splice(0).reverse()) try { f(); } catch (e) { log(`cleanup: ${e?.message ?? e}`); }
  }
}

async function inside(work, as) {
  const tls = OS === "linux" ? { key: join(work, "server.key"), cert: join(work, "server.crt"), ca: join(work, "ca.crt") } : makeTls(work);
  if (OS === "darwin") {
    if (!opts.macGlobal) throw new Error("macOS: pass --mac-global on a disposable CI runner (it edits /etc/hosts and trusts the harness CA machine wide, and undoes both at the end)");
    cleanups.push(macGlobal(tls));
  }
  const facts = hostFacts();
  log("host", JSON.stringify(facts));
  const daemonBin = OS === "linux" ? join(work, "controlrod") : build(work);
  chmodSync(daemonBin, 0o755);
  const tmp = join(work, "tmp");
  mkdirSync(tmp, { recursive: true, mode: 0o1777 });
  chmodSync(tmp, 0o1777);

  const active = new Map();
  const provider = await startProvider({
    key: tls.key, cert: tls.cert, log: join(work, "provider.jsonl"),
    scenario: (name) => active.get(name),
  });
  const ctx = { work, daemonBin, as, path: stackPath(), facts, active, provider, tmp };
  const rows = [];
  for (const sc of selected()) {
    let r;
    if (!sc.platforms.includes(OS)) r = { outcome: "skipped", reason: `fault shows only on ${sc.platforms.join(", ")}` };
    else if ((sc.requires ?? []).some((b) => !which(b, ctx.path))) r = { outcome: "skipped", reason: `needs ${sc.requires.join(", ")} on the host` };
    else {
      log(`scenario ${sc.name}: ${sc.fault}`);
      r = await runScenario(sc, ctx);
    }
    // A fault that shows only on another system still runs here, as a control: the same loop must finish.
    const control = sc.showsOn && !sc.showsOn.includes(OS) ? " (control)" : "";
    const row = { name: sc.name, fault: sc.fault, expected: (sc.expect.kind === "finish" ? "finish alone" : "stop, named") + control, actual: r.outcome, ...r };
    row.result = judge(sc, r);
    rows.push(row);
    log(`${sc.name}: ${row.result} (${r.outcome}${r.reason ? `: ${r.reason.slice(0, 200)}` : ""})`);
  }
  await provider.close();

  const ran = rows.filter((r) => r.result !== "skip");
  const alone = ran.filter((r) => r.actual === "finished").length;
  const passed = ran.filter((r) => r.result === "PASS").length;
  const errors = ran.filter((r) => r.result === "error").length;
  const score = ran.length ? alone / ran.length : 0;
  console.log(`\nAutonomy harness, ${new Date().toISOString().slice(0, 10)}, commit ${facts.commit}, ${facts.os}, ${facts.claude}\n`);
  console.log(table(rows));
  console.log(`\nfinished alone: ${alone}/${ran.length} = ${score.toFixed(2)}   expected outcome met: ${passed}/${ran.length}   harness errors: ${errors}   threshold: ${opts.threshold}`);
  const report = { date: new Date().toISOString(), host: facts, threshold: opts.threshold, finished_alone: alone, ran: ran.length, score, expected_met: passed, rows };
  writeFileSync(join(work, "report.json"), JSON.stringify(report, null, 1));
  if (opts.json) {
    writeFileSync(opts.json, JSON.stringify(report, null, 1));
    if (as) chownTree(opts.json, as);
  }
  if (errors) return 2;
  // --gate expected: the share of cards that met their expected outcome (a correct named stop counts);
  // the default gates on the share that finished alone.
  const gated = opts.gate === "expected" ? (ran.length ? passed / ran.length : 0) : score;
  return gated < opts.threshold ? 1 : 0;
}

main().then((code) => process.exit(code ?? 0), (e) => { console.error(e?.stack ?? e); process.exit(2); });
