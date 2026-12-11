// The bundled PostgreSQL is a child of the control plane. When the control plane is killed outright
// (kill -9, a crash, the OOM killer), PostgreSQL lives on with nobody to stop it, still holding
// pg/postmaster.pid. The next start then fails on that lock, and `controlrod stop` cannot help
// because no Control Rod is running. This finds that leftover database and stops it cleanly.
//
// Only a process that is certainly the leftover is touched: the pid PostgreSQL itself wrote in
// postmaster.pid, still alive, whose command is a postgres, and whose data folder (line 2 of the
// file) is this Control Rod's. Callers ask only when no Control Rod is running on this data folder.
import { readFileSync } from "node:fs";
import { platform } from "node:os";
import { join, resolve } from "node:path";
import { commandOf } from "./instance.mjs";

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e?.code === "EPERM";
  }
};

/**
 * The leftover PostgreSQL for this data folder, or null.
 * @param {string} pgDir the embedded database folder (CONTROLROD_HOME/pg)
 */
export function leftoverDatabase(pgDir, { isAlive = alive, command = commandOf, os = platform() } = {}) {
  if (os === "win32") return null;
  let lines;
  try {
    lines = readFileSync(join(pgDir, "postmaster.pid"), "utf8").split("\n");
  } catch {
    return null;
  }
  const pid = Number(lines[0]);
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return null;
  if (!lines[1] || resolve(lines[1].trim()) !== resolve(pgDir)) return null;
  if (!isAlive(pid)) return null;
  const cmd = command(pid);
  if (!cmd || !/postgres/i.test(cmd)) return null;
  return { pid };
}

/**
 * Stops a leftover PostgreSQL for this data folder: a fast shutdown (SIGINT), which rolls back open
 * work and keeps every committed record; then an immediate one (SIGQUIT) if it has not gone within
 * `waitMs`. Returns the pid it stopped, or null when there was none or it would not stop.
 */
export async function stopLeftoverDatabase(pgDir, deps = {}) {
  const { isAlive = alive, kill = (pid, sig) => process.kill(pid, sig), waitMs = 15000, stepMs = 200 } = deps;
  const found = leftoverDatabase(pgDir, deps);
  if (!found) return null;
  const gone = async (ms) => {
    for (let waited = 0; waited < ms; waited += stepMs) {
      if (!isAlive(found.pid)) return true;
      await new Promise((r) => setTimeout(r, stepMs));
    }
    return !isAlive(found.pid);
  };
  try {
    kill(found.pid, "SIGINT");
  } catch {
    return isAlive(found.pid) ? null : found.pid;
  }
  if (await gone(waitMs)) return found.pid;
  try {
    kill(found.pid, "SIGQUIT");
  } catch {
    /* already gone */
  }
  return (await gone(5000)) ? found.pid : null;
}
