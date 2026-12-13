import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { leftoverDatabase, stopLeftoverDatabase } from "../lib/leftover-db.mjs";

// What PostgreSQL writes to postmaster.pid: pid, data folder, start time, port, socket dir, ...
function pgDirWith(pid, dataDir) {
  const home = mkdtempSync(join(tmpdir(), "cr-leftover-"));
  const pgDir = join(home, "pg");
  mkdirSync(pgDir);
  writeFileSync(join(pgDir, "postmaster.pid"), `${pid}\n${dataDir ?? pgDir}\n1765420000\n7302\n/tmp\n`);
  return pgDir;
}

const deps = (over = {}) => ({ isAlive: () => true, command: () => "/x/native/bin/postgres -D /h/pg -p 7302", os: "linux", ...over });

test("finds the database a killed control plane left running for this data folder", () => {
  const pgDir = pgDirWith(4321);
  assert.deepEqual(leftoverDatabase(pgDir, deps()), { pid: 4321 });
});

test("leaves alone anything that is not certainly this folder's leftover database", () => {
  assert.equal(leftoverDatabase(join(tmpdir(), "no-such-folder", "pg"), deps()), null, "no postmaster.pid");
  assert.equal(leftoverDatabase(pgDirWith(4321), deps({ isAlive: () => false })), null, "stale pid file");
  assert.equal(leftoverDatabase(pgDirWith(4321), deps({ command: () => "/usr/bin/vim notes" })), null, "pid reused by another program");
  assert.equal(leftoverDatabase(pgDirWith(4321, "/some/other/pg"), deps()), null, "another data folder");
  assert.equal(leftoverDatabase(pgDirWith("garbage"), deps()), null, "unreadable pid");
  assert.equal(leftoverDatabase(pgDirWith(4321), deps({ os: "win32" })), null, "not on Windows");
});

test("stops it with a fast shutdown, and only escalates if it will not go", async () => {
  const pgDir = pgDirWith(4321);
  const sent = [];
  let up = true;
  const stopped = await stopLeftoverDatabase(pgDir, {
    ...deps({ isAlive: () => up }),
    kill: (pid, sig) => {
      sent.push([pid, sig]);
      up = false;
    },
    stepMs: 5,
  });
  assert.equal(stopped, 4321);
  assert.deepEqual(sent, [[4321, "SIGINT"]]);

  const stubborn = [];
  const r = await stopLeftoverDatabase(pgDirWith(4321), {
    ...deps({ isAlive: () => !stubborn.includes("SIGQUIT") }),
    kill: (_pid, sig) => stubborn.push(sig),
    waitMs: 20,
    stepMs: 5,
  });
  assert.equal(r, 4321);
  assert.deepEqual(stubborn, ["SIGINT", "SIGQUIT"]);
});

test("stops a real orphaned process named postgres (the kill -9 case from QA, 2026-12-11)", { skip: process.platform === "win32" }, async (t) => {
  // A stand-in for the orphan: a live process whose command line names postgres.
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "postgres", "-D", "pg"], { stdio: "ignore" });
  // If the stop fails, the stand-in must not outlive the test (it kept node --test from exiting).
  t.after(() => child.exitCode === null && child.signalCode === null && child.kill("SIGKILL"));
  await new Promise((r) => setTimeout(r, 200));
  const pgDir = pgDirWith(child.pid);
  const exited = new Promise((r) => child.once("exit", (_code, signal) => r(signal)));
  assert.equal(await stopLeftoverDatabase(pgDir, { stepMs: 20 }), child.pid);
  assert.equal(await exited, "SIGINT");
  assert.equal(leftoverDatabase(pgDir), null, "nothing left after the stop");
});
