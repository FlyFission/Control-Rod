#!/usr/bin/env node
/**
 * Autonomy harness: runs the real card loop (prompt, intake, release, claim, fenced checkout,
 * setup, author, test gate, checker, accept, landing) with the real Claude Code CLI against a
 * scripted provider, under injected host faults, and scores how many cards finish alone.
 *
 *   node tools/autonomy-harness/run.mjs [--faults all|none|<name,...>] [--threshold 0.5] [--json out.json]
 *                                      [--run-as <user>] [--skip-build] [--keep] [--list]
 *
 * Linux: needs root (or passwordless sudo) for one private mount namespace; the stack runs as
 * --run-as (default: $SUDO_USER, else "ubuntu", else "runner"). Exits 1 below the threshold, 2 on a
 * harness error. See README.md.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "./lib/client.mjs";
import { makeFixtureRepo } from "./lib/fixtures.mjs";
import { inNamespace, macGlobal, reexecInNamespace } from "./lib/netns.mjs";
import { startProvider } from "./lib/provider.mjs";
import { observe } from "./lib/observe.mjs";
import { startStack, userOf, chownTree, runAs } from "./lib/stack.mjs";
import { makeTls } from "./lib/tls.mjs";
import { SCENARIOS } from "./scenarios.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../..");
const OS = platform();

function args(argv) {
  const a = { online: false, faults: "all", threshold: 0, json: "", runAs: "", skipBuild: false, keep: false, list: false, macGlobal: false, settleMs: 0 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => argv[++i];
    if (k === "--faults") a.faults = v();
    else if (k === "--threshold") a.threshold = Number(v());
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

function hostFacts() {
  const v = (cmd, a) => { try { return execFileSync(cmd, a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n")[0]; } catch { return "missing"; } };
  return {
    os: `${OS} ${v("uname", ["-r"])}`,
    commit: v("git", ["-C", REPO, "rev-parse", "--short=12", "HEAD"]),
    claude: v(which("claude") || "claude", ["--version"]),
    node: process.version, pnpm: v("pnpm", ["--version"]), go: v("go", ["version"]), python: v("python3", ["--version"]),
    bwrap: OS === "linux" ? v("bwrap", ["--version"]) : "n/a",
  };
}

/** Builds before the network namespace (go may fetch modules). --skip-build reuses services/api/dist and AH_DAEMON_BIN. */
function build(work) {
  const daemonBin = join(work, "controlrod");
  if (opts.skipBuild && existsSync(join(REPO, "services/api/dist/server.js")) && process.env.AH_DAEMON_BIN) {
    execFileSync("cp", [process.env.AH_DAEMON_BIN, daemonBin]);
    return daemonBin;
  }
  log("building the spec package, the control plane and the daemon");
  execFileSync("pnpm", ["--filter", "@control-rod/spec", "run", "build"], { cwd: REPO, stdio: ["ignore", "ignore", "inherit"] });
  execFileSync("pnpm", ["--filter", "@control-rod/api", "run", "build"], { cwd: REPO, stdio: ["ignore", "ignore", "inherit"] });
  execFileSync("go", ["build", "-o", daemonBin, "./cmd/controlrod"], { cwd: join(REPO, "daemon"), stdio: "inherit" });
  return daemonBin;
}

let current = null;
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, async () => {
    log(`${sig}: stopping the stack`);
    await current?.stop({ keep: opts.keep }).catch(() => undefined);
    process.exit(130);
  });
}

async function runScenario(sc, ctx) {
  const state = { quotaUntil: Date.now() + (sc.quotaMs ?? 0) };
  ctx.active.set(sc.name, { ...sc, quota: sc.quota ? (c) => sc.quota(c, state) : undefined });
  const base = mkdtempSync(join(ctx.work, `${sc.name}-`));
  chmodSync(base, 0o755);
  const started = Date.now();
  let stack;
  try {
    stack = await startStack({
      base, repoRoot: REPO, daemonBin: ctx.daemonBin, as: ctx.as, path: ctx.path, daemonEnv: sc.daemonEnv,
      tmp: ctx.tmp, daemonTimeout: sc.daemonTimeout ?? "20m",
    });
    current = stack;
    const client = new Client(stack.url);
    await client.setup(stack.crhome);
    const repo = join(stack.repos, sc.fixture);
    const write = (dir, rel, text) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); };
    const baseCommit = makeFixtureRepo(sc.fixture, repo, { PNPM_VERSION: ctx.facts.pnpm, ...(sc.vars ?? {}) }, sc.mutate ? (d) => sc.mutate(d, write) : undefined, ctx.as);
    const project = await client.project(sc.fixture, stack.repos, { author: "claude", checker: "fake" });
    await stack.startDaemon();
    const typed = `${sc.agent ? "Add a small helper with a test" : "Do the task"} (ah-scenario=${sc.name})`;
    const made = await client.prompt(repo, typed);
    log(`${sc.name}: card ${made.card_id} in project ${project.id ?? made.project_id}`);
    let killed = false;
    const onTick = async ({ pkgs }) => {
      // The crash fault: kill the daemon while the author's run is in flight, then start it again.
      if (!sc.killDaemonDuringAuthor || killed) return;
      const running = pkgs.flatMap((v) => v.runs ?? []).some((r) => r.role === "author" && r.status === "running");
      if (!running) return;
      killed = true;
      await new Promise((r) => setTimeout(r, 4000));
      log(`${sc.name}: killing the daemon (SIGKILL) mid-run`);
      await stack.killDaemon("SIGKILL");
      await new Promise((r) => setTimeout(r, 3000));
      await stack.startDaemon();
      log(`${sc.name}: daemon started again`);
    };
    const result = await observe({ client, sc, captureId: made.card_id, deadlineMs: sc.settleMs || opts.settleMs || 0, minWatchMs: sc.minWatchMs ?? 0, log, onTick });
    if (result.outcome === "finished") {
      // Proof the work landed: the repository's main branch moved past the fixture base, with the author's files.
      const git = (...a) => runAs(ctx.as, "git", ["-C", repo, ...a]).trim();
      const head = git("rev-parse", "main");
      const files = head === baseCommit ? [] : git("diff", "--name-only", baseCommit, head).split("\n").filter(Boolean);
      result.landed_files = files;
      if (!files.length) Object.assign(result, { outcome: "stopped", reason: `the card says it landed, but main is still the fixture base (${baseCommit.slice(0, 10)})` });
    }
    return { ...result, base_commit: baseCommit, seconds: Math.round((Date.now() - started) / 1000), logs: opts.keep ? base : undefined };
  } catch (e) {
    return { outcome: "harness-error", reason: String(e?.message ?? e).slice(0, 600), seconds: Math.round((Date.now() - started) / 1000), logs: base,
      daemon_tail: stack?.log("daemon").slice(-1500), api_tail: stack?.log("api").slice(-1500) };
  } finally {
    ctx.active.delete(sc.name);
    await stack?.stop({ keep: opts.keep }).catch(() => undefined);
    current = null;
  }
}

/** Pass: a finish expectation needs the card accepted with no person action; a stop expectation needs one settled stop whose reason matches. */
function judge(sc, r) {
  if (r.outcome === "skipped") return "skip";
  if (r.outcome === "harness-error") return "error";
  if (sc.expect.kind === "finish") return r.outcome === "finished" ? "PASS" : "FAIL";
  // Stop once: the named reason, and no more than one author round spent on it.
  return r.outcome === "stopped" && sc.expect.reason.test(r.reason ?? "") && (r.rounds ?? 0) <= 1 ? "PASS" : "FAIL";
}

function table(rows) {
  const cols = ["scenario", "expected", "actual", "result", "rounds", "runs a/c", "secs", "reason"];
  const data = rows.map((r) => [r.name, r.expected, r.actual, r.result, String(r.rounds ?? ""), r.author_runs === undefined ? "" : `${r.author_runs}/${r.check_runs}`, String(r.seconds ?? ""), (r.reason ?? "").replace(/\s+/g, " ").slice(0, 110)]);
  const w = cols.map((c, i) => Math.max(c.length, ...data.map((d) => d[i].length)));
  const line = (cells) => cells.map((c, i) => c.padEnd(w[i])).join(" | ");
  return [line(cols), w.map((n) => "-".repeat(n)).join("-|-"), ...data.map(line)].join("\n");
}

async function main() {
  if (opts.list) {
    for (const s of SCENARIOS) console.log(`${s.name.padEnd(30)} ${s.expect.kind.padEnd(7)} ${s.platforms.join(",").padEnd(13)} ${s.fault}`);
    return 0;
  }
  if (OS === "linux" && !inNamespace()) {
    if (process.getuid() !== 0) {
      const user = process.env.USER || userOf(process.env.LOGNAME)?.name;
      log("re-running under sudo for a private mount namespace (nothing outside it changes)");
      const r = execFileSync("sudo", ["-n", "-E", process.execPath, ...process.argv.slice(1), ...(opts.runAs ? [] : ["--run-as", user])], { stdio: "inherit" });
      return 0;
    }
    const work = mkdtempSync(join(process.env.AH_TMP ?? tmpdir(), "autonomy-harness-"));
    chmodSync(work, 0o755);
    build(work);
    const tls = makeTls(work);
    return await reexecInNamespace(work, tls, process.argv.slice(1), { offline: !opts.online });
  }

  const work = process.env.AH_WORK ?? mkdtempSync(join(tmpdir(), "autonomy-harness-"));
  const tls = OS === "linux" ? { key: join(work, "server.key"), cert: join(work, "server.crt"), ca: join(work, "ca.crt") } : makeTls(work);
  if (OS === "darwin") {
    if (!opts.macGlobal) throw new Error("macOS: pass --mac-global on a disposable runner (it edits /etc/hosts and trusts the harness CA machine wide)");
    macGlobal(tls);
  }
  const runAsName = opts.runAs || process.env.SUDO_USER || ["ubuntu", "runner"].find((u) => { try { return userOf(u); } catch { return false; } });
  const as = process.getuid?.() === 0 ? userOf(runAsName) : null;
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
  if (opts.json) writeFileSync(opts.json, JSON.stringify(report, null, 1));
  if (as) chownTree(work, null);
  if (errors) return 2;
  return score < opts.threshold ? 1 : 0;
}

main().then((code) => process.exit(code ?? 0), (e) => { console.error(e?.stack ?? e); process.exit(2); });
