// `controlrod update`: bring this checkout to the latest main and rebuild, safely.
//
// Order: look (git, branch, what is new) before touching anything; stop a running Control Rod the
// way Ctrl+C does; set local edits aside; fast-forward; install and build with the NEW code's own
// setup; on any failure go back to the commit it started from and rebuild that, so the person is
// never left with a half-updated copy. Records in ~/.controlrod are never touched.
//
// Patterns taken, no code copied: fetch plus `git merge --ff-only` and the old..new change list
// from Oh My Zsh's tools/upgrade.sh (MIT); stashing uncommitted edits under a fixed identity, so it
// works where git has no user.name, and telling the person how to get them back rather than popping
// them, from Homebrew's `brew update` (BSD-2-Clause); ignoring Ctrl+C while the checkout is changing,
// also from `brew update`.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import lockfile from "proper-lockfile";
import { isAbsolute, join, resolve } from "node:path";

export const BRANCH = "main";

// Variables that make git act on another repository than the one in cwd. An update never honours
// them: it changes exactly the checkout it runs from.
const GIT_LOCATION_VARS = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR", "GIT_NAMESPACE", "GIT_PREFIX", "GIT_CEILING_DIRECTORIES", "GIT_DISCOVERY_ACROSS_FILESYSTEM",
];
export function cleanEnv(env = process.env) {
  const out = { ...env };
  for (const k of GIT_LOCATION_VARS) delete out[k];
  return out;
}

export function gitRunner(root, env = process.env) {
  const runGit = (args, opts = {}) => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8", ...opts, env: cleanEnv(opts.env ?? env) });
    return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim(), missing: r.error?.code === "ENOENT" };
  };
  // For a slow step (the fetch): it runs without blocking, so the update lock keeps being refreshed.
  runGit.async = (args) =>
    new Promise((done) => {
      const child = spawn("git", args, { cwd: root, env: cleanEnv(env), stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let err = "";
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("error", (e) => done({ ok: false, out: "", err: String(e?.message ?? e), missing: e?.code === "ENOENT" }));
      child.on("close", (code) => done({ ok: code === 0, out: out.trim(), err: err.trim(), missing: false }));
    });
  return runGit;
}

export async function writeUpdateNotice(root, home, runningCommit) {
  let result;
  try {
    await update(root, { check: true }, {
      git: gitRunner(root, { ...process.env, GIT_TERMINAL_PROMPT: "0" }),
      log: () => undefined,
      notice: { runningCommit, report: (latest, behind) => { result = { latest_commit: latest, behind }; } },
    });
  } catch {
    result = { error: "Could not check for updates." };
  }
  // The checkout can be newer than what is running (updated, not restarted): then a restart, not
  // an update, is what brings the new version in.
  const head = gitRunner(root)(["rev-parse", "--verify", "HEAD"]);
  if (head.ok && head.out !== runningCommit) result = { ...result, checkout_commit: head.out };
  const path = join(home, "update-notice.json");
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify({ ...result, running_commit: runningCommit, checked_at: new Date().toISOString() })}\n`, {
      flag: "wx", mode: 0o600,
    });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
};

/**
 * One update per checkout at a time: a proper-lockfile lock (MIT) in the git directory, refreshed
 * while the update runs and treated as stale only when its owner stopped refreshing it.
 */
async function takeLock(gitDir) {
  try {
    return await lockfile.lock(gitDir, {
      lockfilePath: join(gitDir, "controlrod-update.lock"),
      stale: 15000,
      update: 3000,
      retries: 0,
      realpath: false,
      onCompromised: () => undefined,
    });
  } catch (e) {
    if (e?.code === "ELOCKED") return null;
    throw e;
  }
}

export class UpdateError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

/**
 * deps: { git, install(): boolean | Promise<boolean>, build(): boolean | Promise<boolean>, stop(): Promise<{wasRunning, mode} | null>,
 *         restart({mode}): Promise<number|void>, log, me?, prepare?(read): {ok, message?} }. prepare gets the new
 *         version's files (read(path) -> text) and runs before anything stops. me is the command name messages use
 *         ("controlrod" when omitted, "pnpm cr" inside the checkout). stop resolves null when a running copy
 * could not be stopped (nothing has changed then). Returns an exit code.
 */
export async function update(root, opts, deps) {
  const { check = false, restart = true } = opts;
  const { git, log, notice } = deps;
  // The command the person typed: `controlrod` once linked, `pnpm cr` inside the checkout.
  const me = deps.me ?? "controlrod";
  const short = (sha) => sha.slice(0, 7);

  // 1. Look before touching anything.
  const inside = git(["rev-parse", "--is-inside-work-tree"]);
  if (inside.missing) throw new UpdateError(`git is not installed. Install git, then run \`${me} update\` again.`);
  const top = git(["rev-parse", "--show-toplevel"]);
  const notClone = () =>
    new UpdateError(`${root} is not a git clone, so it cannot be updated in place. Download it again with:\n  git clone https://github.com/FlyFission/Control-Rod.git`);
  if (!inside.ok || inside.out !== "true" || !top.ok) throw notClone();
  let same = false;
  try {
    same = realpathSync(top.out) === realpathSync(root);
  } catch {
    same = false;
  }
  if (!same) throw notClone();
  const gd = git(["rev-parse", "--absolute-git-dir"]).out;
  const gitDir = gd && isAbsolute(gd) ? gd : resolve(root, ".git");
  const statePath = join(gitDir, "controlrod-update.json");
  const readState = () => {
    try {
      return JSON.parse(readFileSync(statePath, "utf8"));
    } catch {
      return null;
    }
  };
  const writeState = (st) => {
    const tmp = `${statePath}.tmp.${process.pid}`;
    writeFileSync(tmp, `${JSON.stringify(st)}\n`);
    renameSync(tmp, statePath);
  };
  const branch = git(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (!branch.ok || branch.out !== BRANCH) {
    throw new UpdateError(
      `This copy is on ${branch.ok ? `branch "${branch.out}"` : "a detached commit"}, not ${BRANCH}. Updates follow ${BRANCH}.\n` +
        `Switch with \`git -C ${root} switch ${BRANCH}\`, then run \`${me} update\` again.`,
    );
  }
  const release = check ? async () => undefined : await takeLock(gitDir);
  if (!release) throw new UpdateError(`Another \`${me} update\` is running for this copy. Let it finish, then try again.`);
  // The restart happens after the lock is released: a restart in this terminal runs until the
  // person stops it, and must not hold up the next update.
  let after;
  try {
    after = await run();
  } finally {
    await release().catch(() => undefined);
  }
  if (typeof after === "number") return after;
  const code = await deps.restart({ mode: after.mode });
  if (after.updated && typeof code === "number" && code !== 0) {
    // The new version stays: once it has started, its database may already be upgraded.
    log(`\nThe new version is installed but did not start. See \`${me} logs\` and \`${me} doctor\`.`);
  }
  return after.failed ? 1 : typeof code === "number" ? code : 0;

  async function run() {
    log(`Checking for updates (${root})...`);
    // A private ref, so another git command's FETCH_HEAD cannot change what this update installs.
    const ref = check ? "refs/controlrod/check-target" : "refs/controlrod/update-target";
    const fetchArgs = ["fetch", "--quiet", "--no-tags", ...(check ? ["--no-write-fetch-head"] : []), "origin", `+refs/heads/${BRANCH}:${ref}`];
    const fetched = git.async ? await git.async(fetchArgs) : git(fetchArgs);
    const old = check && notice ? notice.runningCommit : git(["rev-parse", "HEAD"]).out;
    const state = readState();
    if (!fetched.ok && !(state?.pending === old && !check)) {
      throw new UpdateError(`Could not reach GitHub to check for updates. Check your connection and try again.\n  ${fetched.err.split("\n")[0]}`);
    }
    // Offline, an unfinished update of the checkout as it stands is still finished from local files.
    if (!fetched.ok) log("Could not reach GitHub; finishing the last update from what is here.");
    const target = fetched.ok ? git(["rev-parse", ref]).out : old;
    // The last version known to build: an unfinished earlier update keeps the one it started from.
    const good = state?.from && git(["merge-base", "--is-ancestor", state.from, old]).ok ? state.from : old;
    // A checkout left unbuilt by an interrupted or failed update is finished even when it is current.
    const resume = old === target && state?.pending === old;
    if (old === target && !resume) {
      if (check) notice?.report(target, 0);
      log(`Control Rod is up to date (${short(old)}).`);
      return 0;
    }
    if (!resume && !git(["merge-base", "--is-ancestor", old, target]).ok) {
      throw new UpdateError(
        `This copy has commits of its own that are not on ${BRANCH}, so it cannot simply move forward. Nothing was changed.\n` +
          `See them with \`git -C ${root} log origin/${BRANCH}..HEAD\`. To keep them on a branch and move ${BRANCH} on,\n` +
          `first commit or stash any uncommitted edits (\`git status\` shows them), then:\n` +
          `  cd ${root} && git branch my-work && git reset --keep origin/${BRANCH} && ${me} setup`,
      );
    }
    const listed = resume ? null : git(["log", "--oneline", "--no-decorate", `${old}..${target}`]);
    if (check && listed && !listed.ok) throw new UpdateError("Could not list the changes for this update.");
    const changes = listed?.out.split("\n").filter(Boolean) ?? [];
    if (check) {
      notice?.report(target, changes.length);
      log(resume ? `The last update did not finish; \`${me} update\` finishes it.` : `${changes.length} new change${changes.length === 1 ? "" : "s"} on ${BRANCH}:`);
      for (const c of changes.slice(0, 15)) log(`  ${c}`);
      if (changes.length > 15) log(`  ...and ${changes.length - 15} more`);
      if (changes.length) log(`Run \`${me} update\` to install them.`);
      return 0;
    }
    // The new version's own toolchain floor, met before anything stops: a Node too old for it
    // would fail the install and the rebuild of the old version alike, leaving Control Rod stopped.
    if (deps.prepare) {
      const ready = await deps.prepare((path) => {
        const r = git(["show", `${target}:${path}`]);
        return r.ok ? r.out : "";
      });
      if (!ready.ok) throw new UpdateError(`${ready.message}\nNothing was changed.`);
    }
    const dirty = git(["status", "--porcelain", "--untracked-files=no"]).out;
    let stashed = false;

    // The journal is written before anything stops, so an interruption from here on is finished
    // (or undone) by the next update.
    const hadState = state !== null;
    writeState({ pending: target, from: good });
    const abandon = () => {
      if (!hadState) rmSync(statePath, { force: true });
    };

    // 2. Stop the running copy, the same way Ctrl+C does.
    let running;
    try {
      running = await deps.stop();
    } catch (e) {
      abandon();
      throw e;
    }
    if (running === null) {
      abandon();
      throw new UpdateError("Control Rod is still finishing its running work. Nothing was changed; try again in a minute.");
    }
    // From here the checkout changes: a Ctrl+C now would stop pnpm or the build halfway, and the
    // rollback below needs to run to the end. Children still get the terminal's Ctrl+C and fail,
    // which leads to that rollback.
    deps.holdInterrupts?.();
    if (dirty) {
      const files = dirty.split("\n").map((l) => l.slice(3));
      const s = git([
        "-c", "user.name=controlrod update", "-c", "user.email=controlrod-update@localhost",
        "stash", "push", "--message", `controlrod update ${new Date().toISOString()}`,
      ]);
      if (!s.ok) {
        abandon();
        log(
          `Could not set your edits to ${files.length} file${files.length === 1 ? "" : "s"} aside (git said: ${s.err.split("\n")[0]}).\n` +
            `Nothing was changed. Save them yourself, or undo them with \`git -C ${root} restore .\`, then try again.`,
        );
        return running.wasRunning && restart ? { mode: running.mode, failed: true } : 1;
      }
      stashed = true;
      log(`Set your edits to ${files.length} file${files.length === 1 ? "" : "s"} aside (${files.slice(0, 3).join(", ")}${files.length > 3 ? ", ..." : ""}).`);
    }

    const backOnGood = async (step) => {
      log(`\nThe update failed while ${step}. Going back to the version you had (${short(good)})...`);
      const head = git(["rev-parse", "HEAD"]).out;
      // Going back must not write over anything the person keeps that git does not track: a file
      // at a path the old version writes, or a file where the old version needs a folder.
      if (head !== good) {
        const listed = git(["diff", "--name-only", "-z", head, good]);
        const tracked = git(["ls-files", "-z"]);
        if (!listed.ok || !tracked.ok) {
          writeState({ pending: head, from: good });
          log(`Not going back automatically: could not list what that would change. Run \`${me} update\` again.`);
          return 1;
        }
        const known = new Set();
        for (const f of tracked.out.split("\0").filter(Boolean)) {
          // A tracked file, and every folder that holds one, is git's own.
          const parts = f.split("/");
          for (let i = 1; i <= parts.length; i++) known.add(parts.slice(0, i).join("/"));
        }
        const kept = new Set();
        for (const p of listed.out.split("\0").filter(Boolean)) {
          const parts = p.split("/");
          for (let i = 1; i <= parts.length; i++) {
            const sub = parts.slice(0, i).join("/");
            let st = null;
            try {
              st = lstatSync(join(root, sub));
            } catch {
              break;
            }
            const last = i === parts.length;
            if (!known.has(sub) && (!st.isDirectory() || last)) kept.add(sub);
            if (!st.isDirectory()) break;
          }
        }
        // Anything git does not track (ignored files included) at or inside a changed path would be
        // replaced or removed when a folder there turns back into a file.
        const changed = listed.out.split("\0").filter(Boolean);
        for (let i = 0; i < changed.length; i += 200) {
          const others = git(["ls-files", "--others", "-z", "--", ...changed.slice(i, i + 200).map((c) => `:(literal)${c}`)]);
          if (!others.ok) {
            writeState({ pending: head, from: good });
            log(`Not going back automatically: could not list what that would change. Run \`${me} update\` again.`);
            return 1;
          }
          for (const o of others.out.split("\0").filter(Boolean)) kept.add(o);
        }
        if (kept.size) {
          writeState({ pending: head, from: good });
          log(
            `Not going back automatically: that would replace files you keep here that git does not track:\n` +
              [...kept].slice(0, 10).map((f) => `  ${f}`).join("\n") +
              `\nMove them somewhere safe, then run \`${me} update\` again.`,
          );
          return 1;
        }
      }
      const resetArgs = ["reset", "--keep", good];
      const reset = head === good ? { ok: true } : git.async ? await git.async(resetArgs) : git(resetArgs);
      if (!reset.ok) log(reset.err);
      const rebuilt = reset.ok && (await deps.install()) && (await deps.build());
      if (!rebuilt) {
        writeState({ pending: git(["rev-parse", "HEAD"]).out, from: good });
        log(
          `Could not rebuild the earlier version either. Your records in ~/.controlrod are untouched.\n` +
            `Run \`${me} update\` again once the problem above is fixed.`,
        );
        return 1;
      }
      rmSync(statePath, { force: true });
      log(`Back on ${short(good)}, as before.${stashed ? ` Your edits are set aside; to get them back: cd ${root} && git stash pop` : ""}`);
      return running.wasRunning && restart ? { mode: running.mode, failed: true } : 1;
    };

    // 3. Move forward, then install and build with the new code.
    if (!resume) {
      // --no-overwrite-ignore: a file the person keeps that git ignores is never replaced.
      // Without blocking: a merge can run the person's own git hooks, and the lock must stay fresh meanwhile.
      const mergeArgs = ["merge", "--ff-only", "--no-overwrite-ignore", "--quiet", target];
      const ff = git.async ? await git.async(mergeArgs) : git(mergeArgs);
      if (!ff.ok) {
        log(ff.err);
        return backOnGood(`moving to the new version (git said: ${ff.err.split("\n")[0]})`);
      }
    }
    log(`\nInstalling dependencies...`);
    if (!(await deps.install())) return backOnGood("installing dependencies");
    log(`\nBuilding...`);
    if (!(await deps.build())) return backOnGood("building");
    rmSync(statePath, { force: true });
    git(["config", "controlrod.lastVersion", good]);

    log(`\nUpdated Control Rod ${short(good)} -> ${short(target)}.`);
    for (const c of changes.slice(0, 15)) log(`  ${c}`);
    if (changes.length > 15) log(`  ...and ${changes.length - 15} more`);
    if (stashed) log(`Your edits are set aside. To get them back: cd ${root} && git stash pop`);
    if (running.wasRunning && restart) return { mode: running.mode, updated: true };
    log(running.wasRunning ? `Start it again with \`${me} start\`.` : `Start it with \`${me} start\`.`);
    return 0;
  }
}
