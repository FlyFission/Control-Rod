import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startStack } from "../lib/stack.mjs";

test("a failed restart cannot reuse the previous daemon's readiness message", async () => {
  const base = mkdtempSync(join(tmpdir(), "cr-restart-"));
  const repoRoot = join(base, "fixture");
  const daemonBin = join(base, "daemon");
  mkdirSync(join(repoRoot, "tests/e2e/fake"), { recursive: true });
  mkdirSync(join(repoRoot, "services/api/dist"), { recursive: true });
  writeFileSync(join(repoRoot, "services/api/dist/server.js"),
    'require("node:http").createServer((_, res) => res.end("ok")).listen(Number(process.env.CONTROLROD_PORT), "127.0.0.1");');
  writeFileSync(daemonBin, '#!/bin/sh\necho "daemon started"\nexec sleep 60\n', { mode: 0o755 });
  let stack;
  try {
    stack = await startStack({ base, repoRoot, daemonBin, path: process.env.PATH });
    await stack.startDaemon();
    await stack.killDaemon();
    writeFileSync(daemonBin, "#!/bin/sh\nexit 1\n");
    await assert.rejects(stack.startDaemon(), /daemon did not start/);
    assert.equal(stack.daemonRunning(), false);
    await assert.rejects(stack.killDaemon(), /was not running/);
    rmSync(daemonBin);
    await assert.rejects(stack.startDaemon(), /ENOENT/);
  } finally {
    await stack?.stop();
    rmSync(base, { recursive: true, force: true });
  }
});
