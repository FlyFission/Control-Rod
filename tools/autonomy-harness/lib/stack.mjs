/**
 * One real Control Rod install for one scenario: the built control plane (services/api/dist) with its
 * embedded PostgreSQL, and the Go run daemon offering the real `claude` runtime (plus the scripted
 * `fake` runtime, used only as the checker; see README "What is covered"). Everything runs as an
 * unprivileged user in a throwaway home, with a clean environment: no proxy, no CA override, no key.
 *
 * Adapted from apps/web/e2e/live/stack.ts (same launch, same daemon flags), without the browser.
 */
import { spawn, execFileSync } from "node:child_process";
import { chownSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { createServer } from "node:net";
import { join } from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function freePort() {
  return new Promise((ok, bad) => {
    const s = createServer();
    s.once("error", bad);
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => ok(a.port));
    });
  });
}

/** A user by name, from `id` (macOS keeps users outside /etc/passwd). */
export function userOf(name) {
  if (!name) return null;
  const id = (flag) => Number(execFileSync("id", [flag, name], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
  return { name, uid: id("-u"), gid: id("-g") };
}

/**
 * Kills what a stack left behind: agent and setup processes run in their own process groups, so
 * stopping the daemon does not end them. Linux: every process whose working folder or command line
 * is under the stack's folder. Elsewhere: pkill on the folder's path.
 */
export function sweep(base) {
  if (process.platform !== "linux") {
    try { execFileSync("pkill", ["-9", "-f", base], { stdio: "ignore" }); } catch { /* none */ }
    return;
  }
  for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d))) {
    if (Number(pid) === process.pid) continue;
    let hit = false;
    try { hit = readlinkSync(`/proc/${pid}/cwd`).startsWith(base); } catch { /* gone or not ours */ }
    if (!hit) try { hit = readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(base); } catch { /* gone */ }
    if (hit) try { process.kill(Number(pid), "SIGKILL"); } catch { /* gone */ }
  }
}

export function chownTree(path, as) {
  if (!as) return;
  chownSync(path, as.uid, as.gid);
  if (statSync(path).isDirectory()) for (const f of readdirSync(path)) chownTree(join(path, f), as);
}

/**
 * How to start a program as the stack's user: setpriv on Linux (with that user's groups only), and
 * Node's own uid/gid switch elsewhere (macOS has no setpriv).
 */
export function asUser(as, cmd, args) {
  if (!as) return { cmd, args, opts: {} };
  if (process.platform === "linux") return { cmd: "setpriv", args: [`--reuid=${as.uid}`, `--regid=${as.gid}`, "--init-groups", cmd, ...args], opts: {} };
  return { cmd, args, opts: { uid: as.uid, gid: as.gid } };
}

/** A run of a command as the stack's user, for fixture setup (git) and checks. */
export function runAs(as, cmd, args, opts = {}) {
  const u = asUser(as, cmd, args);
  return execFileSync(u.cmd, u.args, { stdio: "pipe", encoding: "utf8", ...u.opts, ...opts });
}

/**
 * @param {object} o
 * @param {string} o.base      an empty folder for this stack (made and owned by the stack user)
 * @param {string} o.repoRoot  the Control Rod checkout under test
 * @param {string} o.daemonBin a built controlrod binary
 * @param {object|null} o.as   the user to run as (required when the harness runs as root)
 * @param {(env: object) => object} [o.daemonEnv] a fault's change to the daemon's environment
 * @param {Record<string, string>} [o.apiEnv] a scenario's extra settings for the control plane
 * @param {string} o.path      PATH for the stack (the host toolchain, without agent CLIs other than claude)
 * @param {string} [o.daemonTimeout] the daemon's per-run time limit
 */
export async function startStack(o) {
  const { base, repoRoot, daemonBin, as } = o;
  const home = join(base, "home");
  const crhome = join(base, "crhome");
  const repos = join(base, "repos");
  for (const d of [home, crhome, repos, join(crhome, "trust-anchors")]) mkdirSync(d, { recursive: true, mode: 0o700 });
  // The CLI's own login, as `claude login` leaves it: an OAuth token that only the scripted provider
  // accepts. It has no sk-ant- prefix, so secret scanners do not flag the fixture.
  mkdirSync(join(home, ".claude"), { recursive: true, mode: 0o700 });
  writeFileSync(join(home, ".claude", ".credentials.json"), JSON.stringify({
    claudeAiOauth: { accessToken: "autonomy-harness-fixture-access-token", refreshToken: "autonomy-harness-fixture-refresh-token",
      expiresAt: Date.now() + 7 * 86400_000, scopes: ["user:inference", "user:profile"], subscriptionType: "max" },
  }), { mode: 0o600 });
  writeFileSync(join(home, ".claude.json"), JSON.stringify({ hasCompletedOnboarding: true }), { mode: 0o600 });
  const fake = join(base, "fake");
  cpSync(join(repoRoot, "tests/e2e/fake"), fake, { recursive: true });
  // The repo folder, as `controlrod folders` writes it: the daemon and the API both read this file.
  writeFileSync(join(crhome, "repo-folders.json"), JSON.stringify({ version: 1, folders: [{ typed: repos, real: repos }] }), { mode: 0o600 });
  chownTree(base, as);

  const [port, pgPort] = [o.port ?? (await freePort()), o.pgPort ?? (await freePort())];
  const env = {
    PATH: o.path,
    HOME: home,
    USER: as?.name ?? process.env.USER ?? "harness",
    LOGNAME: as?.name ?? process.env.USER ?? "harness",
    LANG: "C.UTF-8",
    TMPDIR: o.tmp ?? "/tmp",
    CONTROLROD_HOME: crhome,
    CONTROLROD_PORT: String(port),
    CONTROLROD_PG_PORT: String(pgPort),
    CONTROLROD_FAKE_SCRIPTS: fake,
    CONTROLROD_PASSKEYS: "off",
    CONTROLROD_UPDATE_CHECK: "0",
    CONTROLROD_ALLOW_FAKE: "1",
  };
  const logs = { api: join(base, "api.log"), daemon: join(base, "daemon.log") };
  const procs = { api: null, daemon: null };

  const launch = async (which, cmd, args, e, onOutput) => {
    const u = asUser(as, cmd, args);
    writeFileSync(logs[which], "", { flag: "a" });
    const child = spawn(u.cmd, u.args, { env: e, cwd: base, detached: true, stdio: ["ignore", "pipe", "pipe"], ...u.opts });
    const append = (b) => writeFileSync(logs[which], b, { flag: "a" });
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    if (onOutput) {
      child.stdout.on("data", onOutput);
      child.stderr.on("data", onOutput);
    }
    await once(child, "spawn");
    procs[which] = child;
    return child;
  };
  const log = (w) => (existsSync(logs[w]) ? readFileSync(logs[w], "utf8") : "");
  const exited = (child, ms) => {
    if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
    return new Promise(resolve => {
      function done() {
        clearTimeout(timer);
        child.off("exit", done);
        resolve();
      }
      const timer = setTimeout(done, ms);
      child.once("exit", done);
    });
  };
  const killGroup = (c, sig) => {
    if (!c?.pid || c.exitCode !== null || c.signalCode !== null) return;
    try { process.kill(-c.pid, sig); } catch { /* gone */ }
  };
  const url = `http://127.0.0.1:${port}`;

  const stack = {
    url, base, home, crhome, repos, env, logs, log, port,
    async startApi() {
      await launch("api", process.execPath, [join(repoRoot, "services/api/dist/server.js")], { ...env, ...(o.apiEnv ?? {}) });
      const end = Date.now() + 90_000;
      while (Date.now() < end) {
        if (await fetch(`${url}/health`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.ok, () => false)) return;
        if (procs.api.exitCode !== null) break;
        await sleep(250);
      }
      throw new Error(`control plane did not start; log tail:\n${log("api").slice(-3000)}`);
    },
    async startDaemon() {
      const denv = (o.daemonEnv ?? ((x) => x))({ ...env, CONTROLROD_API: url });
      // The log file spans restarts. Only this child's output can establish readiness.
      let recent = "";
      let ready = false;
      const watch = data => {
        recent += data.toString();
        if (recent.includes("daemon started")) ready = true;
        recent = recent.slice(-3000);
      };
      const child = await launch("daemon", daemonBin, ["daemon", "--parallel", "2", "--timeout", o.daemonTimeout ?? "6m"], denv, watch);
      try {
        const end = Date.now() + 60_000;
        while (Date.now() < end && child.exitCode === null && child.signalCode === null) {
          if (ready) return;
          await sleep(200);
        }
        throw new Error(`daemon did not start; log tail:\n${recent}`);
      } finally {
        child.stdout.off("data", watch);
        child.stderr.off("data", watch);
      }
    },
    daemonRunning: () => !!procs.daemon && procs.daemon.exitCode === null && procs.daemon.signalCode === null,
    async killDaemon(sig = "SIGKILL") {
      const child = procs.daemon;
      if (!stack.daemonRunning()) throw new Error("The daemon was not running at the interruption step.");
      killGroup(child, sig);
      await exited(child, 10_000);
      if (child.signalCode !== sig) throw new Error(`Daemon exit by ${sig} was not observed.`);
    },
    async stop({ keep = false } = {}) {
      killGroup(procs.daemon, "SIGTERM");
      killGroup(procs.api, "SIGTERM");
      await Promise.all([exited(procs.daemon, 10_000), exited(procs.api, 20_000)]);
      killGroup(procs.daemon, "SIGKILL");
      killGroup(procs.api, "SIGKILL");
      sweep(base);
      if (!keep) rmSync(base, { recursive: true, force: true });
    },
  };
  try {
    await stack.startApi();
  } catch (e) {
    // No handle reaches the caller, so nothing else can stop what did start (the API's process group,
    // its embedded PostgreSQL): stop it here, keeping the folder for its logs, then report the failure.
    await stack.stop({ keep: true }).catch(() => undefined);
    throw e;
  }
  return stack;
}
