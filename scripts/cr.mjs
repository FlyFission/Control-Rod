#!/usr/bin/env node
// Control Rod on one machine. Run as `controlrod <command>` from any folder once `pnpm cr link` has
// put that command on PATH, or as `pnpm cr <command>` inside this checkout: start, stop, restart,
// status, open, logs, update, doctor, setup, verify <file> (checks a downloaded inclusion proof
// offline), receipt, bench (Control Rod's own cross-vendor checking benchmark), link and unlink.
// A quoted task of more than one word (controlrod "fix the typo") is added to the repository you are in; one word is never a task, so a mistyped command adds no card.
// Any other command goes to the run daemon's own CLI (`controlrod agents update`, for example).
// Starts the control plane (with an embedded Postgres unless CONTROLROD_DATABASE_URL is set),
// the run daemon, and serves the web app at http://localhost:7300.
import { spawn, spawnSync } from "node:child_process";
import { accessSync, closeSync, constants as fsConstants, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir, platform, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureApiDist, newer } from "./lib/api-dist.mjs";
import { checkMachine, checkoutNodeFloor, checkoutPnpm, machine } from "./lib/doctor.mjs";
import { commandPath, link, ownerOf, refresh, unlink } from "./lib/link.mjs";
import { stopLeftoverDatabase } from "./lib/leftover-db.mjs";
import { chooseNode, findMise } from "./lib/toolchain.mjs";
import { daemonRestarts } from "./lib/daemon-restarts.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

// The command's own dependencies (package.json "dependencies") must load before anything imports
// them; an update stopped between moving the code and installing leaves them missing or half
// installed, and the command then installs them first instead of failing to load. Never while an
// update is running: that update installs them itself.
{
  const deps = Object.keys(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).dependencies ?? {});
  const missingDeps = async () => {
    const out = [];
    for (const d of deps) {
      try {
        await import(d);
      } catch (e) {
        if (!["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"].includes(e?.code)) throw e;
        out.push(d);
      }
    }
    return out;
  };
  const missing = await missingDeps();
  if (missing.length) {
    // The repair holds the update lock (the same proper-lockfile folder, kept fresh while pnpm
    // runs), so it never installs alongside an update or another repair. A lock nobody has
    // refreshed for 15 seconds is stale, as proper-lockfile treats it.
    const gitEnv = { ...process.env };
    for (const k of Object.keys(gitEnv)) if (k.startsWith("GIT_")) delete gitEnv[k];
    const gd = spawnSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: root, encoding: "utf8", env: gitEnv }).stdout?.trim();
    const lock = gd ? join(gd, "controlrod-update.lock") : join(root, "node_modules", ".controlrod-repair.lock");
    // Ownership-aware without files inside the folder (proper-lockfile removes a stale lock with a
    // plain rmdir): a holder knows its lock by the folder's inode and only ever removes that one. A
    // stale lock is taken over by renaming it aside (only one process can win that rename) and
    // checking that what was moved is still the stale folder that was looked at.
    const look = (dir) => {
      try {
        const st = statSync(dir);
        return { ino: st.ino, age: Date.now() - st.mtimeMs };
      } catch {
        return null;
      }
    };
    let mine = null;
    const take = () => {
      try {
        mkdirSync(lock);
      } catch (e) {
        if (e?.code !== "EEXIST") throw e;
        return false;
      }
      mine = look(lock)?.ino ?? null;
      return mine !== null;
    };
    const ownerOf = (dir) => look(dir)?.ino ?? null;
    let held = take();
    if (!held) {
      const seen = look(lock);
      if (seen && seen.age > 15000) {
        const aside = `${lock}.stale.${process.pid}.${Date.now()}`;
        let moved = false;
        try {
          renameSync(lock, aside);
          moved = true;
        } catch {}
        if (moved) {
          const now = look(aside);
          if (now && now.ino === seen.ino && now.age > 15000) {
            rmSync(aside, { recursive: true, force: true });
            held = take();
          } else {
            // Another command took the lock between the look and the rename: give it back.
            try {
              renameSync(aside, lock);
            } catch {}
          }
        }
      }
    }
    if (!held) {
      console.error("Control Rod is being updated or its dependencies installed right now. Try again when that has finished.");
      process.exit(1);
    }
    const release = () => {
      if (ownerOf(lock) === mine) rmSync(lock, { recursive: true, force: true });
    };
    // A plain install first; pnpm trusts a half-installed node_modules, so the second try forces a
    // reinstall. Each try runs this command again in a fresh process, since a module that failed to
    // load stays failed in this one.
    const attempt = Number(process.env.CONTROLROD_DEPS_ATTEMPT ?? 0);
    const installed = attempt < 2;
    if (installed) {
      // Progress goes to standard error, so a command whose output is redirected (`receipt`) stays exact.
      console.error(`Installing Control Rod's dependencies first (missing: ${missing.join(", ")})...`);
      const touch = setInterval(() => {
        try {
          if (ownerOf(lock) === mine) utimesSync(lock, new Date(), new Date());
        } catch {}
      }, 3000);
      await new Promise((done) => {
        const child = spawn("pnpm", ["install", "--frozen-lockfile", ...(attempt ? ["--force"] : [])], { cwd: root, stdio: ["inherit", 2, 2] });
        child.on("error", done);
        child.on("exit", done);
      });
      clearInterval(touch);
    }
    release();
    if (!installed) {
      console.error(`Could not install ${missing.join(", ")}. In ${root}, run: pnpm install --frozen-lockfile --force`);
      process.exit(1);
    }
    const again = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
      stdio: "inherit",
      env: { ...process.env, CONTROLROD_DEPS_ATTEMPT: String(attempt + 1) },
    });
    process.exit(again.status ?? 1);
  }
  delete process.env.CONTROLROD_DEPS_ATTEMPT;
}
const { alive, claimRecord, clearRecord, findRunning, freeOrphanedSegments, healthy, orphanedSegments, readRecord, segmentUse, stopLauncher } =
  await import("./lib/instance.mjs");
const { cleanEnv, gitRunner, update, UpdateError } = await import("./lib/update.mjs");
const { stackStartEnv } = await import("./lib/stack-env.mjs");
// An external database was named. On macOS its address reaches the control plane in the secrets file
// (lib/stack-env.mjs), so a launcher started in the background knows of it only by this marker.
const externalDatabase = () => Boolean(process.env.CONTROLROD_DATABASE_URL) || process.env.CONTROLROD_EXTERNAL_DATABASE === "1";
// Resolved once against the folder the command was run in, and handed to every child as an
// absolute path, so a relative CONTROLROD_HOME means the same folder everywhere.
const home = resolve(process.env.INIT_CWD ?? process.cwd(), process.env.CONTROLROD_HOME ?? join(homedir(), ".controlrod"));
process.env.CONTROLROD_HOME = home;
// A saved team address (`controlrod team`) is the app's address for every launch, the desktop app's too.
const { applyTeamAddress, clearTeamAddress, parseTeamAddress, readTeamAddress, saveTeamAddress } = await import("./lib/team-address.mjs");
applyTeamAddress(home);
const bin = join(home, "bin");
const port = Number(process.env.CONTROLROD_PORT ?? 7300);
const logFile = join(home, "logs", "controlrod.log");
const cli = process.env.CONTROLROD_CLI === "1";
const me = cli ? "controlrod" : "pnpm cr";
const appUrl = () => process.env.CONTROLROD_ORIGIN ?? `http://localhost:${port}`;

// Finds a program on PATH without running `which` or `where`, which some minimal systems lack.
const which = (cmd) => whichIn(cmd, process.env.PATH);
function whichIn(cmd, PATH) {
  const win = platform() === "win32";
  const exts = win ? ["", ...(process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)] : [""];
  for (const dir of (PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = join(dir, cmd + ext);
      try {
        if (!statSync(p).isFile()) continue;
        if (!win) accessSync(p, fsConstants.X_OK);
        return p;
      } catch {
        // Not here, or not runnable: keep looking.
      }
    }
  }
  return null;
}
const version = (cmd, args = ["--version"]) => {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  return r.status === 0 ? (r.stdout || r.stderr).trim().split("\n")[0] : null;
};
const run = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", cwd: root, ...opts });
  if (r.status !== 0) {
    console.error(`\nFailed: ${cmd} ${args.join(" ")}`);
    process.exit(r.status ?? 1);
  }
};

/**
 * The bundled PostgreSQL is a prebuilt binary. On Linux it links against system libraries (ICU in
 * particular) whose version differs between distributions; when one is missing it dies with a stack
 * trace deep inside the database package. Look first and say so plainly. Returns text, or null if fine.
 */
function embeddedDatabaseProblem() {
  if (platform() !== "linux" || !which("ldd")) return null;
  const store = join(root, "node_modules", ".pnpm");
  if (!existsSync(store)) return null;
  const pkg = readdirSync(store).find((d) => d.startsWith("@embedded-postgres+linux-"));
  if (!pkg) return null;
  const initdb = join(store, pkg, "node_modules", "@embedded-postgres", pkg.slice("@embedded-postgres+".length).replace(/@.*$/, ""), "native", "bin", "initdb");
  if (!existsSync(initdb)) return null;
  const r = spawnSync("ldd", [initdb], { encoding: "utf8" });
  const missing = (r.stdout ?? "").split("\n").filter((l) => l.includes("not found")).map((l) => l.trim().split(" ")[0]);
  return missing.length ? `It needs shared libraries this system does not have: ${missing.join(", ")}.` : null;
}

/** Prints the database row for `doctor`; false when the bundled database cannot run and no other is set. */
function databaseOk() {
  if (externalDatabase()) {
    console.log("ok    database: using CONTROLROD_DATABASE_URL");
    return true;
  }
  const problem = embeddedDatabaseProblem();
  if (!problem) {
    console.log("ok    database: bundled PostgreSQL");
    return true;
  }
  console.log("MISSING  database: the bundled PostgreSQL cannot start on this machine");
  console.log(`\n${problem}\n`);
  console.log(
    "First try a clean install, which creates library links an older install can skip:\n" +
      "  rm -rf node_modules && pnpm install\n" +
      "If that does not fix it, use your own PostgreSQL 17 instead. For example, with Docker:\n" +
      "  docker run -d --name controlrod-pg -e POSTGRES_PASSWORD=controlrod -p 127.0.0.1:5432:5432 postgres:17\n" +
      "  export CONTROLROD_DATABASE_URL=postgres://postgres:controlrod@127.0.0.1:5432/postgres\n" +
      "Postgres.app or Homebrew (`brew install postgresql@17`) work the same way: point CONTROLROD_DATABASE_URL at a\n" +
      "superuser connection, then run this command again.\n",
  );
  return false;
}

/**
 * The checks of `doctor`. The machine rows come from scripts/lib/doctor.mjs; the database rows need the
 * installed packages and stay here. Returns ok (the app can start), agentsOk (agent runs can start
 * too, which `doctor --strict` requires), blocking (this platform can never run agents) and the rows
 * that bear on agent runs, which a background start always prints.
 */
function doctor({ agents = false, fix = false } = {}) {
  // The desktop app and the .deb run on the Node inside Electron, so only a checkout has a floor to meet.
  const m = checkMachine(machine(process.env, checkoutPnpm(root, cleanEnv()), process.env.CONTROLROD_PACKAGED === "1" ? process.versions.node : checkoutNodeFloor(root)), { me, packaged: process.env.CONTROLROD_PACKAGED === "1" });
  for (const l of m.lines) console.log(l);
  let ok = m.ok;
  if (!databaseOk()) ok = false;
  if (platform() === "darwin" && !externalDatabase()) {
    const dead = orphanedSegments();
    if (!dead.length) console.log("ok    database memory: no shared memory left behind by stopped databases");
    else if (fix) {
      const n = freeOrphanedSegments(dead);
      console.log(`ok    database memory: freed ${n} shared memory segment${n === 1 ? "" : "s"} left behind by stopped databases`);
    } else {
      console.log(
        `--    database memory: ${dead.length} shared memory segment${dead.length === 1 ? "" : "s"} left behind by PostgreSQL runs that were killed.` +
          `\n      macOS has 32 in all; when they run out the database cannot start. \`${me} doctor --fix\` frees them (only ones whose PostgreSQL is gone).`,
      );
    }
  }
  for (const l of m.agentLines) console.log(l);
  for (const n of m.notes) console.log(`\n${n}`);
  if (agents && (existsSync(daemonBinary()) || which("go"))) {
    // The first run compiles the daemon, which can take minutes with nothing else on screen.
    console.log(`\nChecking each agent the way the run daemon will${existsSync(daemonBinary()) ? "" : " (this compiles the daemon first, which can take a few minutes)"}...`);
    agentChecks();
    projectReadiness();
  }
  if (!which("codex")) {
    console.log(
      "\nWithout Codex, a pre-check waits for an independent runtime, unless a signed policy picks the author's own agent to check." +
        "\nTo go ahead with Claude alone, open each held pre-check, write why, and sign the override (with your passkey when passkeys are on, otherwise with your signed-in session)." +
        "\nA different Claude model does not count as independent. The signed override is recorded, and the pre-check" +
        "\nrecord shows a shared runtime with your override.",
    );
  }
  return { ok, agentsOk: m.agentsOk, blocking: m.blocking, agentLines: m.agentLines };
}

/**
 * With Control Rod running, warns about each project whose repository folder is missing. Quietly does
 * nothing when it is not running: those rows need the app's list of projects. A warning, never a failure.
 */
async function projectRepoWarnings() {
  try {
    const m = await import("./lib/cards.mjs");
    const rows = await (await import("./lib/doctor.mjs")).projectRepoWarningRows(m.client({ home, port, me }), {
      isDir: (p) => {
        try {
          return statSync(p).isDirectory();
        } catch {
          return false;
        }
      },
      env: process.env,
      home: homedir(),
      me,
    });
    for (const r of rows) console.log(r);
  } catch {
    // Not running, or the app answered something unexpected: the machine rows above stand alone.
  }
}

/**
 * Runs the daemon's own startup checks for each agent CLI (`controlrod runtimes`): sign-in, the
 * sandbox preflight and, for Codex, whether this version turns on anything Control Rod has not
 * qualified. So doctor says what the daemon will refuse before anything starts. Uses the built
 * daemon when there is one; otherwise compiles it once with `go run`.
 */
/** The run daemon's binary: the desktop app's own (CONTROLROD_DAEMON_BIN), or this checkout's build. */
function daemonBinary() {
  return process.env.CONTROLROD_DAEMON_BIN || join(bin, "controlrod");
}

function agentChecks() {
  const built = daemonBinary();
  const r = existsSync(built)
    ? spawnSync(built, ["runtimes"], { encoding: "utf8", timeout: 120000 })
    : spawnSync("go", ["run", "./cmd/controlrod", "runtimes"], { cwd: join(root, "daemon"), encoding: "utf8", timeout: 300000 });
  const out = (r.stdout ?? "").trim();
  if (r.status !== 0 || !out) {
    console.log(`--    agents: the daemon's checks could not run here; \`${me} start\` reports each agent when it starts`);
    return;
  }
  console.log("\nAgents, as the daemon will find them:");
  console.log(out);
}

/**
 * The host checks a card in the repository doctor was started from meets on this computer
 * (`controlrod readiness`: checkout rule, setup programs, test command and sandbox, the kept base
 * test result), so doctor says whether a card there is expected to finish before one is paid for.
 * Prints nothing outside a Git repository. Change record baseline-first-gate.
 */
function projectReadiness() {
  const dir = process.env.INIT_CWD || process.cwd();
  const built = daemonBinary();
  const r = existsSync(built)
    ? spawnSync(built, ["readiness", "--dir", dir], { encoding: "utf8", timeout: 120000 })
    : spawnSync("go", ["run", "./cmd/controlrod", "readiness", "--dir", dir], { cwd: join(root, "daemon"), encoding: "utf8", timeout: 300000 });
  const out = (r.stdout ?? "").trim();
  if (r.status !== 0 || !out) return;
  console.log(`\nCards in ${dir}, as the daemon will run them:`);
  console.log(out);
}

/**
 * Builds the run daemon. On macOS it is then signed (ad hoc, as the Go linker already signs it) with
 * the restrict flag, which makes macOS hide its start-up environment from every other program.
 */
function buildDaemon(out) {
  run("go", ["build", "-o", out, "./cmd/controlrod"], { cwd: join(root, "daemon") });
  if (platform() !== "darwin") return;
  const r = spawnSync("codesign", ["--sign", "-", "--force", "--options", "restrict", out], { encoding: "utf8" });
  if (r.status !== 0) console.error(`warn  the run daemon could not be signed to hide its environment: ${(r.stderr || r.error?.message || "").trim()}`);
}

function setup() {
  if (process.env.CONTROLROD_PACKAGED === "1") return;
  mkdirSync(bin, { recursive: true });
  if (!existsSync(join(root, "node_modules"))) run("pnpm", ["install", "--frozen-lockfile"]);
  // An update builds everything again: a change to a build config or a workspace package does
  // not show in an app's own sources.
  const force = process.env.CONTROLROD_FORCE_BUILD === "1";
  if (force || newer(join(root, "apps", "web", "src"), join(root, "apps", "web", "dist", "index.html"))) {
    run("pnpm", ["--filter", "@control-rod/web", "build"]);
  }
  if (force || newer(join(root, "services", "api", "src"), join(root, "services", "api", "dist", "server.js"))) {
    run("pnpm", ["--filter", "@control-rod/api", "build"]);
  }
  buildDaemon(join(bin, "controlrod"));
  // A `controlrod` command that points here is rewritten if this version writes it differently.
  try {
    refresh(root);
  } catch {
    /* the command is a convenience; never fail a build over it */
  }
}

/** Says what runs already; true when the caller should not start another. */
async function alreadyRunning({ open = false } = {}) {
  const running = await findRunning(home, port, root);
  if (!running) return false;
  if (running.foreign) {
    console.error(
      `Port ${port} is already in use${running.command ? ` by: ${running.command}` : ""}.\n` +
        `Stop that program, or start Control Rod on another port with CONTROLROD_PORT.`,
    );
    process.exit(1);
  }
  console.log(`Control Rod is already running at ${appUrl()} (${running.mode === "background" ? "in the background" : "in another terminal"}).`);
  if (open && process.stdout.isTTY && !process.env.CI) openUrl(readRecord(home)?.url ?? appUrl());
  else console.log(`Open it with \`${me} open\`, or stop it with \`${me} stop\`.`);
  return true;
}

/**
 * macOS has only 32 shared memory segments in all, and every PostgreSQL that is killed outright
 * leaves one behind; when they run out, no PostgreSQL starts. When they are about to run out (the
 * database could not start anyway), start frees the ones that are certainly dead: this user's,
 * PostgreSQL's 56-byte interlock size, nothing attached, and the process that made them gone. It
 * says what it freed. The owner chose this over a separate `doctor --fix` step (2026-11-24).
 */
function freeDeadDatabaseMemory() {
  if (platform() !== "darwin" || externalDatabase()) return;
  const use = segmentUse();
  if (!use || use.used < use.limit - 2) return;
  const dead = orphanedSegments();
  const freed = dead.length ? freeOrphanedSegments(dead) : 0;
  if (freed) {
    console.log(`Freed ${freed} shared memory segment${freed === 1 ? "" : "s"} left behind by stopped databases (macOS allows ${use.limit} in all).`);
  } else {
    console.log(
      `\nmacOS is almost out of shared memory segments (${use.used} of ${use.limit} in use) and none are safe to free here, ` +
        "so the database may not start. Restarting the Mac frees them.",
    );
  }
}

/**
 * Stops the bundled database when a control plane that was killed outright left it running (see
 * lib/leftover-db.mjs). Called only when no Control Rod is running on this data folder. Says what it
 * did, and returns whether it stopped one.
 */
async function stopLeftoverDatabaseHere(when) {
  if (externalDatabase()) return false;
  const pid = await stopLeftoverDatabase(join(home, "pg"));
  if (!pid) return false;
  const what = `the database (process ${pid})`;
  if (when === "crash") console.error(`Stopped ${what} too, so the next \`${me} start\` works. Your records are kept.`);
  else if (when === "stop") console.log(`Control Rod is not running, but ${what} was left running when it last stopped abruptly. Stopped it; your records are kept.`);
  else console.log(`Stopped ${what} left running when Control Rod last stopped abruptly. Your records are kept.`);
  return true;
}

/** Opens the app in the browser when someone is at this terminal to see it. */
function openWhenInteractive(url, wanted) {
  if (!wanted || !process.stdout.isTTY || process.env.CI) return;
  openUrl(url);
}

/** The address the browser uses. In GitHub Codespaces that is the forwarded https address. */
function origin() {
  if (process.env.CONTROLROD_ORIGIN) return process.env.CONTROLROD_ORIGIN;
  const csName = process.env.CODESPACE_NAME;
  const csDomain = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN;
  return csName && csDomain ? `https://${csName}-${port}.${csDomain}` : `http://localhost:${port}`;
}

async function start() {
  if (await alreadyRunning()) return;
  // Claimed before anything is built or started, so two starts at once cannot both go ahead.
  const background = process.env.CONTROLROD_LAUNCH_MODE === "background";
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const claimed = await claimRecord(home, {
    root,
    port,
    url: origin(),
    mode: background ? "background" : "foreground",
    log: background ? logFile : null,
    startedAt: new Date().toISOString(),
  });
  if (!claimed) {
    if (!(await alreadyRunning())) console.log(`Another Control Rod is starting. See \`${me} status\`; if none is, one just stopped abruptly: try again in 15 seconds.`);
    return;
  }
  process.on("exit", () => clearRecord(home));
  const packaged = process.env.CONTROLROD_PACKAGED === "1";
  if (!packaged && !doctor().ok) process.exit(1);
  setup();
  // On a first run the database package was not installed yet when `doctor` looked; look again now.
  if (!databaseOk()) process.exit(1);
  await stopLeftoverDatabaseHere("start");
  freeDeadDatabaseMemory();
  const env = { ...stackStartEnv(home), CONTROLROD_HOME: home };
  // In GitHub Codespaces the browser reaches the app at a forwarded https address, not localhost, and a
  // passkey is bound to the address it was made on. Use that address unless the caller chose one.
  const csName = process.env.CODESPACE_NAME;
  const csDomain = process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN;
  if (csName && csDomain && !process.env.CONTROLROD_ORIGIN) {
    const host = `${csName}-${port}.${csDomain}`;
    env.CONTROLROD_ORIGIN = `https://${host}`;
    env.CONTROLROD_RP_ID ??= host;
  }
  const daemonBin = daemonBinary();
  if (packaged && !existsSync(daemonBin)) {
    console.error(`The run daemon is missing from the desktop app (${daemonBin}). Reinstall Control Rod.`);
    process.exit(1);
  }
  env.PATH = [dirname(daemonBin), bin, env.PATH].filter(Boolean).join(delimiter);

  let apiExited = false;
  let apiExitCode = 0;
  let stopping = false;
  // One Ctrl+C can arrive twice (from the terminal and relayed by pnpm), so only a press at least a
  // second after the first counts as the second press that skips the drain.
  let stopAt = 0;
  /** @type {import("node:child_process").ChildProcess | undefined} */
  let daemon;
  let daemonExited = false;
  // Exit only after the daemon has stopped: it lets running work finish and saves completions to its
  // outbox, and the daemon bounds that wait itself (its grace, stop ladder and final drain).
  const afterDaemon = (exit) => {
    if (!daemon || daemonExited) return exit();
    daemon.once("exit", exit);
    daemon.kill("SIGTERM");
  };
  // The daemon shares the terminal, so a Ctrl+C reaches it directly and it starts its own graceful
  // stop. The control plane, and the embedded PostgreSQL it starts, run in their own process group
  // where a Ctrl+C does not reach them: this launcher stops them only after the daemon has exited,
  // so the daemon's final completions still have somewhere to go. The control plane also stops by
  // itself if this launcher disappears (CONTROLROD_LAUNCHER_PID).
  const runningCommit = packaged ? "" : gitRunner(root)(["rev-parse", "--verify", "HEAD"]).out;
  const api = spawn(process.execPath, [join(root, "services", "api", "dist", "server.js")], {
    env: { ...env, CONTROLROD_LAUNCHER_PID: String(process.pid), CONTROLROD_RUNNING_COMMIT: runningCommit },
    stdio: "inherit",
    detached: true,
  });
  api.on("exit", (code, signal) => {
    apiExited = true;
    apiExitCode = code ?? (signal ? 1 : 0);
    if (!stopping) {
      stopping = true;
      stopAt = performance.now();
      console.error(`\nThe control plane exited unexpectedly (code=${code ?? signal}). Stopping the run daemon first.`);
      // Killed outright, the control plane leaves its database running; stop that too, or the next
      // start fails on the database's lock.
      afterDaemon(async () => {
        await stopLeftoverDatabaseHere("crash");
        process.exit(apiExitCode || 1);
      });
    }
  });
  // A second Ctrl+C (SIGINT) skips the drain. SIGTERM and SIGHUP, which `controlrod stop` and a
  // closed terminal send, only ever ask for the graceful stop, however often they arrive.
  const stop = (force) => {
    if (stopping) {
      if (!force || performance.now() - stopAt < 1000) return;
      // A second Ctrl+C does not wait: stop both now. Unsaved completions stay in the daemon's outbox.
      console.error("\nStopping now.");
      if (daemon && !daemonExited) daemon.kill("SIGKILL");
      if (!apiExited) api.kill("SIGTERM");
      process.exit(130);
    }
    stopping = true;
    stopAt = performance.now();
    console.log("\nStopping: running work finishes and its results are saved first (Ctrl+C again to stop now).");
    // The daemon stops first, while the control plane is still up to take its final completions.
    afterDaemon(() => {
      if (apiExited) process.exit(apiExitCode);
      const hardExit = setTimeout(() => process.exit(0), 5000);
      hardExit.unref();
      api.once("exit", () => process.exit(0));
      api.kill("SIGTERM");
    });
  };
  // Installed before the health wait, so a Ctrl+C during startup also stops the control plane.
  process.on("SIGINT", () => stop(true));
  process.on("SIGTERM", () => stop(false));
  process.on("SIGHUP", () => stop(false));
  // If the launcher exits any other way (an error such as a failed start), take the children with it.
  process.on("exit", () => {
    clearRecord(home);
    if (daemon && !daemonExited) daemon.kill("SIGTERM");
    if (!apiExited) api.kill("SIGTERM");
  });
  for (let i = 0; i < 120; i++) {
    if (stopping) return;
    if (apiExited) throw new Error(`The control plane exited before becoming healthy (code=${apiExitCode})`);
    try {
      const r = await fetch(`http://127.0.0.1:${port}/health`);
      if (r.ok) break;
    } catch {
      /* not up yet */
    }
    if (i === 119) throw new Error("The control plane did not start");
    await new Promise((r) => setTimeout(r, 500));
  }
  // Shutdown began during startup: never start the daemon.
  if (stopping) return;
  // The daemon reads its token from CONTROLROD_HOME/daemon.token, and reads it again if the control
  // plane restarts and writes a new one; passing it in the environment would pin the old token.
  const daemonEnv = { ...env, CONTROLROD_API: `http://127.0.0.1:${port}`, CONTROLROD_LAUNCHER_PID: String(process.pid) };
  delete daemonEnv.CONTROLROD_DAEMON_TOKEN;
  // The desktop app runs this launcher and the control plane on Electron's own Node
  // (ELECTRON_RUN_AS_NODE=1). The daemon and the agent CLIs it starts must not inherit that: an
  // Electron-based agent CLI would start as plain Node instead of itself.
  delete daemonEnv.ELECTRON_RUN_AS_NODE;
  // A daemon that dies on its own (a crash, kill -9, the OOM killer) is started again, so queued
  // runs do not wait for a person to notice; on start it reports what its earlier self left (its
  // spawn receipts). One that keeps dying is left stopped after DAEMON_RESTARTS tries in a row.
  const restarts = daemonRestarts();
  const startDaemon = () => {
    daemonExited = false;
    daemon = spawn(daemonBin, ["daemon", "--parallel", process.env.CONTROLROD_PARALLEL ?? "3"], {
      env: daemonEnv,
      stdio: "inherit",
    });
    const startedAt = performance.now();
    daemon.on("error", (err) => {
      daemonExited = true;
      console.error(`\nThe run daemon could not start (${err.message}); runs will wait until it is restarted.`);
    });
    daemon.on("exit", (code, signal) => {
      daemonExited = true;
      if (stopping || apiExited) return;
      const wait = restarts.next(performance.now() - startedAt);
      if (wait === null) {
        console.error(`\nThe run daemon exited (code=${code ?? signal}) and keeps exiting, so it was not started again; runs wait until \`${me} restart\`.`);
        return;
      }
      console.error(`\nThe run daemon exited (code=${code ?? signal}); starting it again in ${Math.round(wait / 1000)} s.`);
      setTimeout(() => {
        if (!stopping && !apiExited) startDaemon();
      }, wait).unref();
    });
  };
  startDaemon();
  const how = process.env.CONTROLROD_LAUNCH_MODE === "background" ? `\`${me} stop\` stops everything` : "Ctrl+C stops everything";
  console.log(`\nControl Rod: open ${env.CONTROLROD_ORIGIN ?? `http://localhost:${port}`} (${how})\n`);
  if (!cli && ownerOf(commandPath()) === "none") {
    console.log("Tip: run `pnpm cr link` once to get the `controlrod` command (controlrod start, update, stop) in any folder.\n");
  }
}

/**
 * Checks downloaded inclusion proofs with nothing but the files: no database, no server. Builds the
 * control plane first if its sources changed, since the check is the control plane's own function.
 */
function verify(files) {
  const built = ensureApiDist(root, "verify-bundle.js");
  if (built !== 0) process.exit(built);
  const r = spawnSync(process.execPath, [join(root, "services", "api", "dist", "verify-bundle.js"), ...files], {
    stdio: "inherit",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", CONTROLROD_CLI_NAME: me },
  });
  process.exit(r.status ?? 1);
}

/**
 * Builds an honest Markdown PR receipt from a downloaded package inclusion proof offline. The
 * receipt is the only thing written to standard output (or to `--out <file>`); install and build
 * progress goes to standard error, because `pnpm cr verify --receipt` wants the receipt exactly.
 */
function receipt(args) {
  const built = ensureApiDist(root, "pr-receipt.js");
  if (built !== 0) process.exit(built);
  const r = spawnSync(process.execPath, [join(root, "services", "api", "dist", "pr-receipt.js"), ...args], {
    stdio: "inherit",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", CONTROLROD_CLI_NAME: me },
  });
  process.exit(r.status ?? 1);
}

function resolveCliArgs(argv) {
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--receipt" || a === "--out" || a === "-o") {
      out.push(a);
      if (i + 1 < argv.length) out.push(resolve(cwd, argv[++i]));
      continue;
    }
    if (a === "--diff-sha256" || a === "--head-sha" || a === "--revision") {
      out.push(a);
      if (i + 1 < argv.length) out.push(argv[++i]);
      continue;
    }
    if (a.startsWith("-")) {
      out.push(a);
      continue;
    }
    out.push(resolve(cwd, a));
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The short commit and its date, for `version` and `status`. */
function versionLine() {
  // The desktop app's runtime is not a git clone, and on a Mac without the developer tools
  // running `git` at all opens the "install command line tools" dialog.
  if (process.env.CONTROLROD_PACKAGED === "1") return "Control Rod (desktop app)";
  const git = gitRunner(root);
  const sha = git(["rev-parse", "--short", "HEAD"]);
  const date = git(["log", "-1", "--format=%cs"]);
  return sha.ok ? `Control Rod ${sha.out} (${date.out || "unknown date"})` : "Control Rod (not a git clone)";
}

/** Keeps the log from growing without end: one older copy, rotated at start. */
function openLog() {
  mkdirSync(dirname(logFile), { recursive: true });
  try {
    if (statSync(logFile).size > 10 * 1024 * 1024) renameSync(logFile, `${logFile}.1`);
  } catch {
    /* no log yet */
  }
  return openSync(logFile, "a", 0o600);
}

function tail(file, lines) {
  try {
    return readFileSync(file, "utf8").split("\n").slice(-lines - 1).join("\n");
  } catch {
    return "";
  }
}

/**
 * Starts Control Rod detached from this terminal, its output going to the log. Builds in the
 * foreground first, so the person sees progress and errors here, then waits until it answers.
 */
async function startBackground({ open = false } = {}) {
  if (await alreadyRunning({ open })) return 0;
  // The checks print in full only when something the app needs is missing; the full list is in
  // `doctor`. The rows that bear on agent runs always print, so a missing sandbox is seen now and not
  // when the first run is refused. The installed app carries its own Node, server and run daemon and
  // builds nothing, so it skips the source checks (Node, pnpm, Go, Python), as `start` in the
  // foreground does: on a clean machine with only the installer, `controlrod` refused to start.
  if (process.env.CONTROLROD_PACKAGED !== "1") {
    const said = [];
    const print = console.log;
    console.log = (...a) => said.push(a.join(" "));
    let checked;
    try {
      checked = doctor();
    } finally {
      console.log = print;
    }
    if (!checked.ok) {
      console.log(said.join("\n"));
      return 1;
    }
    console.log(checked.agentLines.join("\n"));
  }
  setup();
  if (!databaseOk()) return 1;
  freeDeadDatabaseMemory();
  const fd = openLog();
  const child = spawn(process.execPath, [join(root, "scripts", "cr.mjs"), "start", "--foreground"], {
    cwd: root,
    detached: true,
    stdio: ["ignore", fd, fd],
    // The home as resolved here: on macOS INIT_CWD is left out, so a relative CONTROLROD_HOME would resolve elsewhere.
    env: { ...stackStartEnv(home), CONTROLROD_HOME: home, CONTROLROD_LAUNCH_MODE: "background" },
  });
  closeSync(fd);
  child.unref();
  process.stdout.write("\nStarting Control Rod in the background");
  // Two minutes is the usual limit. A first start can take longer (a database to create, a build
  // to finish), so past it the wait goes on while the launch is still writing to its log, up to
  // ten minutes in all.
  const logSize = () => {
    try {
      return statSync(logFile).size;
    } catch {
      return 0;
    }
  };
  let lastSize = logSize();
  let lastGrowth = 0;
  for (let i = 0; i < 1200; i++) {
    if (child.exitCode !== null || !alive(child.pid)) break;
    const size = logSize();
    if (size !== lastSize) [lastSize, lastGrowth] = [size, i];
    if (i >= 240 && i - lastGrowth >= 60) break;
    // Ready means this launch answers: its own record, and the port healthy.
    if (readRecord(home)?.pid === child.pid && (await healthy(port))) {
      console.log(`\nControl Rod is running at ${appUrl()}`);
      // Before the first passkey, registering it needs the code the server wrote for this person only.
      const setupCode = existsSync(join(home, "setup-code")) ? readFileSync(join(home, "setup-code"), "utf8").trim() : "";
      if (setupCode) console.log(`To set it up, open it and type this setup code: ${setupCode}`);
      console.log(`Log: ${logFile}  (\`${me} logs\`)`);
      console.log(`Stop it with \`${me} stop\`.`);
      openWhenInteractive(readRecord(home)?.url ?? appUrl(), open);
      return 0;
    }
    if (i % 4 === 3) process.stdout.write(".");
    await sleep(500);
  }
  // Do not leave a launch that never became ready running unseen.
  if (child.exitCode === null && alive(child.pid)) child.kill("SIGTERM");
  else {
    // Another start won the race: that one is running, which is what was asked for.
    const other = await findRunning(home, port, root);
    if (other && !other.foreign) {
      console.log(`\nControl Rod is already running at ${readRecord(home)?.url ?? appUrl()} (started by another command).`);
      openWhenInteractive(readRecord(home)?.url ?? appUrl(), open);
      return 0;
    }
  }
  console.error(`\nControl Rod did not start. The end of its log (${logFile}):\n`);
  console.error(tail(logFile, 30));
  return 1;
}

async function stopCommand({ now = false, quiet = false } = {}) {
  const running = await findRunning(home, port, root);
  if (!running) {
    const stopped = await stopLeftoverDatabaseHere("stop");
    if (!quiet && !stopped) console.log("Control Rod is not running.");
    return { code: 0, wasRunning: false };
  }
  if (running.foreign) {
    console.error(`Something other than a Control Rod started here is using port ${port}${running.command ? `: ${running.command}` : ""}. Not stopping it.`);
    return { code: 1, wasRunning: false };
  }
  console.log(now ? "Stopping Control Rod now..." : "Stopping Control Rod (running work finishes and is saved first)...");
  if (!(await stopLauncher(running.pid, { now, started: running.started }))) {
    console.error(`Control Rod is still finishing running work. Wait, or run \`${me} stop --now\` to stop without waiting.`);
    return { code: 1, wasRunning: true, stuck: true, mode: running.mode };
  }
  console.log("Stopped.");
  return { code: 0, wasRunning: true, mode: running.mode };
}

/** Runs the launcher in this terminal as a child, so this process can return its exit code. */
function startHere(tool = { node: process.execPath, env: cleanEnv() }) {
  return new Promise((done) => {
    const child = spawn(tool.node, [join(root, "scripts", "cr.mjs"), "start", "--foreground"], { cwd: root, stdio: "inherit", env: tool.env });
    // Ctrl+C reaches the child directly (same terminal); a stop signal sent here is passed on.
    const pass = (sig) => () => child.kill(sig);
    process.on("SIGINT", () => undefined);
    process.on("SIGTERM", pass("SIGTERM"));
    process.on("SIGHUP", pass("SIGHUP"));
    child.on("exit", (code) => done(code ?? 1));
  });
}

async function status() {
  const running = await findRunning(home, port, root);
  const r = readRecord(home);
  console.log(versionLine());
  console.log(`  code:  ${root}`);
  console.log(`  data:  ${home}`);
  if (!running) {
    console.log(`\nNot running. Start it with \`${me} start\`.`);
    return 0;
  }
  if (running.foreign) {
    console.log(`\nPort ${port} is in use by something else${running.command ? `: ${running.command}` : ""}.`);
    return 1;
  }
  const up = await healthy(port);
  const since = r?.startedAt ? ` since ${new Date(r.startedAt).toLocaleString()}` : "";
  const where = running.mode === "background" ? "in the background" : "in a terminal";
  console.log(`\n${up ? "Running" : "Starting"} at ${r?.url ?? appUrl()}, ${where}${since}.`);
  if (running.mode === "background") console.log(`Log: ${logFile}`);
  return 0;
}

function openUrl(url) {
  const os = platform();
  const opener = os === "darwin" ? "open" : os === "win32" ? "explorer.exe" : which("wslview") ? "wslview" : which("xdg-open") ? "xdg-open" : null;
  if (opener && spawnSync(opener, [url], { stdio: "ignore" }).status === 0) {
    console.log(`Opened ${url}`);
    return 0;
  }
  console.log(`Open ${url} in your browser.`);
  return 0;
}

async function openCommand() {
  const running = await findRunning(home, port, root);
  if (running?.foreign) {
    console.error(`Port ${port} is in use by something else${running.command ? `: ${running.command}` : ""}.`);
    return 1;
  }
  if (!running) {
    const code = await startBackground();
    if (code !== 0) return code;
  }
  // Signed in for you: a one-time link from this terminal (whoever runs it here is the owner). If
  // Control Rod is not set up yet or the link cannot be had, the plain address opens instead.
  const link = await terminalLink("/auth/cli/sign-in-link");
  return link ? openSecretUrl(link.url, "Signed you in and opened Control Rod in your browser.") : openUrl(readRecord(home)?.url ?? appUrl());
}

/**
 * Bare `controlrod` in a terminal, as with other agent tools: Control Rod is started in the background
 * if it is not running, then the session opens in this terminal (the control room, `controlrod tui`):
 * your cards, a line for a new task, your shell one key away. Help is `controlrod help`.
 */
async function sessionCommand() {
  // A shell or agent opened from the control room carries CONTROLROD_SESSION: going back is one
  // exit away, so a second control room is not stacked inside the first.
  if (process.env.CONTROLROD_SESSION) {
    console.log("You're already inside Control Rod. Type exit (or quit your agent) to go back to the control room.");
    return 0;
  }
  const running = await findRunning(home, port, root);
  if (running?.foreign) {
    console.error(`Port ${port} is in use by something else${running.command ? `: ${running.command}` : ""}.`);
    return 1;
  }
  if (!running) {
    const code = await startBackground({ open: false });
    if (code !== 0) return code;
  }
  // Not set up yet (the setup code waits for the first sign-in): the app opens for that first,
  // signed in from this terminal, and the session says so until it is done.
  if (existsSync(join(home, "setup-code"))) await openCommand();
  const url = readRecord(home)?.url ?? appUrl();
  process.env.CONTROLROD_APP_URL ??= url;
  // The session talks to the API on this machine; the recorded address is the browser's, which
  // in a Codespace is a forwarded address behind GitHub's own sign-in.
  return daemonCommand(["tui", "--api", `http://127.0.0.1:${port}`]);
}

/** Asks the running app for a one-time link; null when there is none to be had. */
async function terminalLink(path) {
  try {
    const { client } = await import("./lib/cards.mjs");
    return await client({ home, port, me })("POST", path);
  } catch {
    return null;
  }
}

/** Opens a link that carries a one-time code without printing the code. */
function openSecretUrl(url, done) {
  const os = platform();
  const opener = os === "darwin" ? "open" : os === "win32" ? "explorer.exe" : which("wslview") ? "wslview" : which("xdg-open") ? "xdg-open" : null;
  if (opener && spawnSync(opener, [url], { stdio: "ignore" }).status === 0) {
    console.log(done);
    return 0;
  }
  console.log(`Could not open a browser here. Open this once, within a few minutes: ${url}`);
  return 0;
}

async function passkeyAddCommand() {
  const running = await findRunning(home, port, root);
  if (!running || running.foreign) {
    console.error(`Control Rod is not running. Run \`${me} start\` first.`);
    return 1;
  }
  const link = await terminalLink("/auth/cli/passkey-code");
  if (!link) {
    console.error(`Could not get a passkey link. Set up Control Rod in the browser first, or run \`${me} doctor\`.`);
    return 1;
  }
  return openSecretUrl(link.url, "Opened your browser to add a passkey. The link works for 10 minutes; your other passkeys keep working.");
}

function logsCommand(follow) {
  if (!existsSync(logFile)) {
    console.log(`No log yet. A start in the background (\`${cli ? "controlrod start" : "pnpm cr start --background"}\`) writes one to ${logFile}; a start in a terminal prints there instead.`);
    return 0;
  }
  if (follow) {
    const r = spawnSync("tail", ["-n", "100", "-f", logFile], { stdio: "inherit" });
    return r.status ?? 0;
  }
  console.log(tail(logFile, 200));
  return 0;
}

// Long steps of an update run without blocking, so the update lock keeps being refreshed while they do.
const runAsync = (cmd, args, opts) =>
  new Promise((done) => {
    const child = spawn(cmd, args, { stdio: "inherit", ...opts });
    child.on("error", () => done(false));
    child.on("exit", (code) => done(code === 0));
  });
// The same, for a step whose output is read: resolves like spawnSync ({ status, stdout }).
const spawnAsync = (cmd, args, opts = {}) =>
  new Promise((done) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "inherit"], ...opts });
    let stdout = "";
    child.stdout?.on("data", (d) => (stdout += d));
    child.on("error", () => done({ status: 1, stdout }));
    child.on("close", (code) => done({ status: code ?? 1, stdout }));
  });

async function cardsCommand(run) {
  const m = await import("./lib/cards.mjs");
  try {
    await run(m.client({ home, port, me }), m);
    return 0;
  } catch (e) {
    if (e instanceof m.CardError) {
      console.error(e.message);
      return 1;
    }
    throw e;
  }
}

async function foldersCommand(run) {
  const m = await import("./lib/folders.mjs");
  try {
    await run(m);
    return 0;
  } catch (e) {
    if (e instanceof m.FolderError) {
      console.error(e.message);
      return 1;
    }
    throw e;
  }
}

/**
 * Asks once, in a terminal, to add the folder that holds the repository the person is standing in.
 * Anywhere else (a script, an agent) it adds nothing, and the caller prints the command instead.
 */
async function offerFolder(folder) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let answer;
  try {
    answer = await rl.question(`Control Rod does not use the folder ${folder} yet. Add it, so agents can work on the repositories in it? [y/N] `);
  } catch {
    return false; // Ctrl+C or Ctrl+D: nothing is added
  } finally {
    rl.close();
  }
  if (!/^y(es)?$/i.test(answer.trim())) return false;
  const m = await import("./lib/folders.mjs");
  try {
    m.addFolder(home, folder);
    return true;
  } catch (e) {
    if (!(e instanceof m.FolderError)) throw e;
    console.error(e.message);
    return false;
  }
}

async function promptCommand(text) {
  const m = await import("./lib/cards.mjs");
  return cardsCommand(async (call) => {
    const top = m.gitTop(process.cwd());
    if (!top) throw new m.CardError("This folder isn't in a git repository.");
    console.log(await m.sendPrompt(call, top, text, { me, offerFolder }));
  });
}

/** The one-line installer (scripts/install.sh, served by the website). */
const INSTALL_URL = process.env.CONTROLROD_INSTALL_URL || "https://flyfission.github.io/Control-Rod/install.sh";

/**
 * An installed app (the .deb, or the Mac app with the installer's command) is not a git clone: it
 * updates by running the installer again, which fetches the newest release for this machine.
 */
async function packagedUpdate(flags) {
  const env = { ...process.env };
  for (const k of ["ELECTRON_RUN_AS_NODE", "CONTROLROD_PACKAGED", "CONTROLROD_DAEMON_BIN", "CONTROLROD_CLI"]) delete env[k];
  const get = which("curl") ? ["curl", ["-fsSL", INSTALL_URL]] : which("wget") ? ["wget", ["-qO-", INSTALL_URL]] : null;
  if (!get) {
    console.error("Updating needs curl. On Ubuntu: sudo apt install curl");
    return 1;
  }
  const got = spawnSync(get[0], get[1], { encoding: "utf8", env });
  if (got.status !== 0 || !got.stdout.startsWith("#!/bin/sh")) {
    console.error(`Could not download the installer from ${INSTALL_URL}. Check your connection and try again.`);
    return 1;
  }
  // Run from a file, so the installer's password prompt and output use this terminal.
  const dir = mkdtempSync(join(tmpdir(), "controlrod-update-"));
  const script = join(dir, "install.sh");
  writeFileSync(script, got.stdout);
  const install = (extra = {}) => spawnSync("sh", [script], { stdio: "inherit", env: { ...env, ...extra } }).status ?? 1;
  try {
    if (flags.check) return install({ CONTROLROD_CHECK: "1" });
    // The running copy holds the old files open; stop it, install, then start the new one.
    // Find the release for this machine before anything stops, and leave a current install running.
    const look = spawnSync("sh", [script], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], env: { ...env, CONTROLROD_CHECK: "1" } });
    const seen = /Installed: (.*)\. Newest: (.*)\./.exec(look.stdout ?? "");
    if (look.status !== 0 || !seen) {
      console.error("Could not find the newest release. Nothing was changed.");
      return 1;
    }
    if (seen[1] === seen[2]) {
      console.log(`Control Rod ${seen[2]} is installed and up to date.`);
      return 0;
    }
    const stopped = await stopCommand({ quiet: true });
    if (stopped.code !== 0) return stopped.code;
    const code = install();
    if (stopped.wasRunning && flags.restart !== false) {
      // After a failed install the old version is still in place: start it again rather than leave it stopped.
      if (code !== 0) console.error("\nThe update did not install. Starting the version you had again.");
      const started = spawnSync("controlrod", ["start", "--background", "--no-open"], { stdio: "inherit", env }).status ?? 1;
      if (code === 0 && started !== 0) {
        console.error(`\nThe new version is installed but did not start. See \`${me} logs\` and \`${me} doctor\`.`);
        return started;
      }
    }
    return code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function updateCommand(flags) {
  if (process.env.CONTROLROD_PACKAGED === "1") return packagedUpdate(flags);
  // The Node and PATH the new version installs, builds and starts with (scripts/lib/toolchain.mjs).
  let tool = { node: process.execPath, env: cleanEnv() };
  try {
    return await update(
      root,
      { check: Boolean(flags.check), restart: flags.restart !== false },
      {
        git: gitRunner(root),
        me,
        log: (m) => console.log(m),
        holdInterrupts: () => {
          process.on("SIGINT", () => console.log("\nFinishing the update safely first; please wait."));
        },
        stop: async () => {
          const s = await stopCommand({ quiet: true });
          if (s.stuck) return null;
          if (s.code !== 0) throw new UpdateError("Could not stop what is using Control Rod's port; nothing was changed.");
          return { wasRunning: s.wasRunning, mode: s.mode };
        },
        prepare: async (read) => {
          const chosen = await chooseNode({
            read,
            have: process.versions.node,
            node: process.execPath,
            env: cleanEnv(),
            mise: findMise(),
            run: spawnAsync,
            log: (m) => console.log(m),
            me,
          });
          if (!chosen.ok) return chosen;
          tool = chosen;
          // Everything the install and build need, found before anything stops.
          for (const [cmd, how] of [["pnpm", "https://pnpm.io/installation"], ["go", "https://go.dev/dl/"], ["python3", "https://www.python.org/downloads/"]]) {
            if (!whichIn(cmd, tool.env.PATH)) return { ok: false, message: `${cmd} was not found. Install it (${how}) and run \`${me} update\` again.` };
          }
          return { ok: true };
        },
        install: () => {
          const pnpm = checkoutPnpm(root, tool.env);
          return runAsync(pnpm.cmd, ["install", "--frozen-lockfile"], pnpm.opts);
        },
        // The updated checkout's own setup builds it, so a new version's build steps are the ones used.
        build: () =>
          runAsync(tool.node, [join(root, "scripts", "cr.mjs"), "setup"], {
            cwd: root,
            env: { ...tool.env, CONTROLROD_FORCE_BUILD: "1" },
          }),
        restart: async ({ mode }) => {
          if (mode === "background") {
            return spawnSync(tool.node, [join(root, "scripts", "cr.mjs"), "start", "--background", "--no-open"], { cwd: root, stdio: "inherit", env: tool.env }).status ?? 1;
          }
          console.log("\nControl Rod was running, so it starts again here (Ctrl+C stops it).\n");
          return startHere(tool);
        },
      },
    );
  } catch (e) {
    if (e instanceof UpdateError) {
      console.error(e.message);
      return e.code;
    }
    throw e;
  }
}

function linkCommand() {
  const r = link(root);
  if (r.status === "unsupported") {
    console.error("The controlrod command needs macOS, Linux or WSL2. On Windows, run Control Rod inside WSL2.");
    return 1;
  }
  if (r.status === "foreign") {
    console.error(`${r.path} already exists and was not written by Control Rod. Not replacing it.\nSet CONTROLROD_BIN_DIR to another folder on your PATH and run \`pnpm cr link\` again.`);
    return 1;
  }
  console.log(`${r.status === "written" ? "Installed" : "Already installed:"} ${r.path} -> ${root}`);
  if (r.profile) {
    if (r.profile.added) console.log(`Added ${dirname(r.path)} to your PATH in ${r.profile.file}.`);
    console.log(`\nOpen a new terminal (or run: ${r.profile.line}), then:`);
  } else console.log("\nFrom any folder:");
  console.log("  controlrod start      start Control Rod in the background and open it (--foreground keeps it here)");
  console.log("  controlrod update     update to the latest version");
  console.log("  controlrod help       every command");
  return 0;
}

/** Hands a command Control Rod's launcher does not own to the run daemon's CLI. */
function daemonCommand(args) {
  // The desktop app and the .deb's `controlrod` command carry their own built daemon.
  const built = daemonBinary();
  if (process.env.CONTROLROD_PACKAGED === "1" && !existsSync(built)) {
    console.error(`The run daemon is missing from the desktop app (${built}). Reinstall Control Rod.`);
    return 1;
  }
  if (!existsSync(built)) {
    mkdirSync(bin, { recursive: true });
    buildDaemon(built);
  }
  // The governance commands read Control Rod's own ontology from any folder.
  const ontology = join(root, "governance", "ontology.json");
  const r = spawnSync(built, args, { stdio: "inherit", env: { CONTROLROD_ONTOLOGY: ontology, ...process.env, CONTROLROD_HOME: home } });
  return r.status ?? 1;
}

function bench(rest) {
  // Control Rod's own benchmark (bench/cross-check/README.md). Started by hand only.
  const py = which("python3") ?? which("python");
  if (!py) {
    console.error(`${me} bench needs Python 3.`);
    return 1;
  }
  const r = spawnSync(py, [join(root, "bench", "cross-check", "bench.py"), ...rest], {
    stdio: "inherit",
    cwd: process.env.INIT_CWD ?? process.cwd(),
  });
  return r.status ?? 1;
}

/** `controlrod team`: show, save or clear the team address. A running Control Rod picks it up on its next start. */
async function teamCommand(address, { off } = {}) {
  const found = await findRunning(home, port, root);
  const running = Boolean(found && !found.foreign);
  const restart = running ? ` Restart Control Rod for it to take effect: ${me} restart.` : "";
  if (off) {
    clearTeamAddress(home);
    console.log(`Control Rod serves this machine only again, at http://localhost:${port}.${restart}`);
    return 0;
  }
  if (address === undefined) {
    const saved = readTeamAddress(home);
    console.log(saved ? `Your team reaches Control Rod at ${saved}. Passkeys are on for everyone.` : `No team address is set. Control Rod serves this machine only, at http://localhost:${port}.`);
    return 0;
  }
  const parsed = parseTeamAddress(address);
  if (parsed.error) {
    console.error(parsed.error);
    return 1;
  }
  saveTeamAddress(home, parsed.origin);
  console.log(`Saved. Everyone, you included, now uses ${parsed.origin}, and passkeys are on for everyone.`);
  console.log(`Add a passkey for this address with ${me} passkey add.${restart}`);
  return 0;
}

/**
 * Commander (MIT) parses the commands and writes the help. A fresh clone that skipped
 * `pnpm install` has no node_modules yet: install once, then load it.
 */
const { Command } = await import("commander");
const exit = (code) => process.exit(typeof code === "number" ? code : 0);
const program = new Command()
  .name(me)
  .description("Control Rod: your coding agents at one table, checked by a different one, on your own machine.\nIn a terminal, `controlrod` on its own starts Control Rod if needed and opens your session there: your cards, a line for a new task, and your shell one key away.\nInside a git repository, `controlrod \"fix the login typo\"` adds that task as a card. A task needs more than one word, so a mistyped command never adds a card.")
  .version(versionLine(), "-v, --version", "show which version this is")
  .helpCommand("help [command]", "show help for a command")
  .showSuggestionAfterError(true)
  .addHelpText(
    "after",
    `\nAgent CLIs & daemon checks:\n  agents [check]        which agent CLIs are installed and signed in\n  agents update         update Claude Code, Codex and the others, asking before each\n  check                 run a cross-vendor check against a diff and criteria\n  aibom                 generate an AI bill of materials for a repository range\n  audit                 inspect or export the local audit log\n  readiness             check whether a workspace is ready for agent runs\n  runtimes              check which agent runtimes and sandboxes are ready\n  tui                   open the terminal view of cards and runs\n\nYour records live in ${home}.`,
  );

// `controlrod start` is the one step: it checks the machine, builds when needed, frees database
// memory left behind on macOS, runs in the background and opens the app. `pnpm cr start`, the
// developer's form inside the checkout, keeps running in that terminal as before.
program.command("start").description(cli ? "start Control Rod in the background and open it in your browser" : "start Control Rod in this terminal (Ctrl+C stops it)")
  .option("-f, --foreground", "keep it in this terminal (Ctrl+C stops it)")
  .option("-b, --background", "run in the background and give this terminal back")
  .option("--no-open", "do not open the browser")
  .action(async (o) => {
    const background = o.background || (cli && !o.foreground);
    if (background) exit(await startBackground({ open: o.open }));
    // A failed start reports its reason in one line, not as an unhandled rejection with a stack.
    else
      await start().catch((e) => {
        console.error(e instanceof Error ? e.message : String(e));
        process.exit(1);
      });
  });
program.command("stop").description("stop Control Rod; running work finishes and is saved first")
  .option("--now", "stop without waiting for running work")
  .action(async (o) => exit((await stopCommand({ now: o.now })).code));
program.command("restart").description("stop, then start again the same way")
  .option("-b, --background", "start again in the background")
  .option("--now", "stop without waiting for running work")
  .action(async (o) => {
    const s = await stopCommand({ now: o.now, quiet: true });
    if (s.code !== 0) exit(s.code);
    // A terminal start comes back in this terminal; otherwise `controlrod restart` runs it in the background.
    if (s.mode === "background" || o.background || (cli && s.mode !== "foreground")) exit(await startBackground({ open: false }));
    else exit(await startHere());
  });
program.command("status").description("is it running, where, and which version").action(async () => exit(await status()));
program.command("open").description("open the app in your browser, signed in (starts it in the background if needed)").action(async () => exit(await openCommand()));
program.command("team").argument("[address]", "the HTTPS address your team reaches this machine by")
  .option("--off", "go back to this machine only")
  .description("serve your team at one HTTPS address; every start, the desktop app's too, uses it (docs/team.md)")
  .action(async (address, o) => exit(await teamCommand(address, o)));
program.command("answer").description("answer the question a card's agent stopped on")
  .argument("<card>", "the card's id, as `controlrod cards` shows it")
  .argument("[option]", "the option's number, from 1")
  .option("--text <words>", "an answer in your own words (with or without an option)")
  .action(async (card, option, o) => exit(await cardsCommand(async (call, m) => console.log(await m.answerCard(call, card, { option, text: o.text })))));
program.command("note").description("tell a card's working agent something: it starts again with your note")
  .argument("<card>", "the card's id, as `controlrod cards` shows it")
  .argument("<words...>", "what the agent should know")
  .action(async (card, words) => exit(await cardsCommand(async (call, m) => console.log(await m.noteCard(call, card, words.join(" "))))));
program.command("send-back").description("send a card back for another revision, with a note that says what to change")
  .argument("<card>", "the card's id, as `controlrod cards` shows it")
  .argument("<words...>", "what to change")
  .action(async (card, words) => exit(await cardsCommand(async (call) => {
    const sk = await import("./lib/security-key.mjs");
    console.log(await sk.sendBack(call, card, words.join(" "), { home, me }));
  })));
const passkey = program.command("passkey").description("your passkeys");
passkey.command("add").description("add a passkey from this computer, for example when the old one is lost").action(async () => exit(await passkeyAddCommand()));
// A FIDO2 security key signs from the terminal wherever a passkey signs (scripts/lib/security-key.mjs).
const key = program.command("key").description("your security keys, for signing from the terminal (no Touch ID needed)");
key.command("add").description("add a security key made with ssh-keygen -t ed25519-sk -O verify-required")
  .argument("[public-key]", "the key's .pub file (found in ~/.ssh when there is one)")
  .action(async (named) => exit(await cardsCommand(async (call) => {
    const sk = await import("./lib/security-key.mjs");
    const added = await sk.addKey(call, { home, named });
    console.log(`Added your security key (${added.fingerprint}). When a step needs your signature, run \`${me} sign\`.`);
  })));
key.command("list").description("list your security keys").action(async () => exit(await cardsCommand(async (call) => {
  const sk = await import("./lib/security-key.mjs");
  const keys = await sk.listKeys(call);
  if (!keys.length) console.log(`No security keys yet. Add one with \`${me} key add\`.`);
  for (const k of keys) console.log(`${k.fingerprint}  ${k.type}${k.revoked ? "  (revoked)" : ""}`);
})));
program.command("sign").description("sign the step the page is waiting on, with your security key")
  .argument("[number]", "which step, when several are waiting")
  .action(async (pick) => exit(await cardsCommand(async (call) => {
    const sk = await import("./lib/security-key.mjs");
    await sk.signWaiting(call, { home, pick });
  })));
program.command("logs").description("show the log of a background start")
  .option("-f, --follow", "keep printing new lines")
  .action((o) => exit(logsCommand(o.follow)));
program.command("update").alias("upgrade").description("update to the latest version, rebuild, and restart it if it was running")
  .option("--check", "only say what is new")
  .option("--no-restart", "do not start it again afterwards")
  .action(async (o) => exit(await updateCommand(o)));
const card = program.command("card").description("add a card from this terminal, no browser or passkey needed");
card.command("add").description("add a card, as the board's quick add does; inside a git repository it goes to that repository")
  .argument("<text...>", "what needs doing")
  .option("-p, --project <name>", "the project's name or id (needed when there is more than one)")
  .action(async (words, o) => exit(await cardsCommand(async (call, m) => {
    console.log(await m.addCardHere(call, words.join(" "), { project: o.project, repoTop: m.gitTop(process.cwd()), me, offerFolder }));
  })));
program.command("cards").description("list cards and where each one is")
  .option("-p, --project <name>", "only this project (name or id)")
  .action(async (o) => exit(await cardsCommand(async (call, m) => {
    const lines = await m.listCards(call, { project: o.project });
    console.log(lines.length ? lines.join("\n") : "No cards yet.");
  })));
const listFolders = async () => exit(await foldersCommand(async (m) => {
  const list = m.listFolders(home);
  if (!list.length) return console.log(`No Repo folders saved yet, so Control Rod uses ${process.env.CONTROLROD_WORKSPACE_ROOT || "~/projects"}. Add one with: ${me} folders add <path>`);
  for (const f of list) console.log(`${f.typed}${f.typed === f.real ? "" : ` -> ${f.real}`}  ${f.available ? "available" : "not available (is the drive connected?)"}`);
}));
const folders = program.command("folders").description("the folders your git repositories live in (Repo folders); lists them")
  .action(listFolders);
folders.command("list").description("list the folders (the same as bare `folders`)").action(listFolders);
folders.command("add").description("add a folder that holds your repositories").argument("<path>")
  .action(async (path) => exit(await foldersCommand(async (m) => {
    const f = m.addFolder(home, path);
    console.log(`Added ${f.typed}${f.typed === f.real ? "" : ` (${f.real})`}. A running Control Rod picks it up on its own.`);
  })));
folders.command("remove").description("stop using a folder (by the path you typed or its real path)").argument("<path>")
  .action(async (path) => exit(await foldersCommand(async (m) => {
    for (const f of m.removeFolder(home, path)) console.log(`Removed ${f.typed}.`);
  })));
program.command("version").description("show which version this is").action(() => console.log(versionLine()));
program.command("doctor").description("check this machine and say what to fix")
  .option("--fix", "free shared memory left behind by stopped databases (macOS)")
  .option("--strict", "also exit 1 when agent runs can't start on this machine")
  .action(async (o) => {
    const r = doctor({ agents: true, fix: o.fix });
    await projectRepoWarnings();
    exit(r.ok && !r.blocking && (!o.strict || r.agentsOk) ? 0 : 1);
  });
program.command("setup").description("build without starting").action(() => setup());
program.command("verify").description("check a downloaded inclusion proof or audit export offline").argument("<files...>");
program.command("receipt").description("write a PR receipt from an inclusion proof").argument("[file]")
  .option("-o, --out <file>", "write the receipt to this file (only the receipt is ever written there)");
program.command("link").description("install the controlrod command so it works in any folder").action(() => exit(linkCommand()));
program.command("unlink").description("remove the controlrod command").action(() => {
  const r = unlink();
  console.log(r.status === "removed" ? `Removed ${r.path}.` : r.status === "none" ? "The controlrod command is not installed." : `${r.path} was not written by Control Rod; left alone.`);
});
program.command("bench").description(`Control Rod's own cross-vendor checking benchmark (\`${me} bench --help\` lists its steps)`)
  .argument("[args...]")
  .helpOption(false)
  .allowUnknownOption()
  .action(() => undefined);

// tui, audit, aibom, firewall-check and overlay are the governance commands (governance/README.md).
const DAEMON_COMMANDS = new Set(["agents", "check", "readiness", "runtimes", "sandbox-args", "attestation-public", "daemon", "tui", "audit", "aibom", "firewall-check", "overlay"]);
const args = process.argv.slice(2);
const { taskFromArgs } = await import("./lib/cards.mjs");
const known = new Set(program.commands.flatMap((c) => [c.name(), ...c.aliases()]));
// These pass their own flags through untouched, so they skip the parser.
const raw = { bench: (rest) => exit(bench(rest)), verify: (rest) => verify(resolveCliArgs(rest)), receipt: (rest) => receipt(resolveCliArgs(rest)) };
if (args.length === 0 && cli && process.stdin.isTTY && process.stdout.isTTY && !process.env.CI) {
  exit(await sessionCommand());
} else if (args.length === 0 && cli) {
  // Not a terminal (a script, a pipe): the help, as before.
  program.outputHelp();
} else if (raw[args[0]] && (args[0] === "bench" || !args.slice(1).some((a) => a === "--help" || a === "-h"))) {
  // bench has its own help (bench.py), so its --help goes there.
  raw[args[0]](args.slice(1));
} else if (args.length === 0 && !cli) {
  await program.parseAsync(["start"], { from: "user" });
} else if (DAEMON_COMMANDS.has(args[0]) && !known.has(args[0])) {
  // The run daemon's own commands (daemon/cmd/controlrod/main.go).
  exit(daemonCommand(args));
} else if (taskFromArgs(args, known)) {
  // A quoted sentence that is not a command: a task for the repository this folder is in.
  exit(await promptCommand(taskFromArgs(args, known)));
} else {
  if (args[0] === "help" && args[1] && !args[1].startsWith("-") && !known.has(args[1])) console.error(`${args[1]} is not a command.`);
  else if (args.length === 1 && args[0] !== "help" && !args[0].startsWith("-") && !known.has(args[0])) {
    console.error(`A task needs more than one word, like ${me} "${args[0]} the login typo". ${args[0]} is not a command.`);
  }
  await program.parseAsync(args, { from: "user" });
}
