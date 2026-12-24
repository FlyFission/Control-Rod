// The Node a source checkout runs with (scripts/lib/toolchain.mjs), and the rule that keeps
// package.json's floor honest: at or above every dependency's own engines.node, so pnpm's
// engine-strict install never refuses a Node that passed Control Rod's check.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { atLeast, chooseNode, misePins, nodeFloor } from "../lib/toolchain.mjs";

const repoRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const read = (p) => readFileSync(join(repoRoot, p), "utf8");

// One comparator of a dependency's engines.node: >=X, <X, ^X, or a bare major (14 means 14.x).
function satisfies(v, spec) {
  return spec.split("||").some((alt) =>
    alt
      .trim()
      .replace(/(>=|<=|<|>|\^)\s+/g, "$1")
      .split(/\s+/)
      .every((c) => {
        const m = /^(>=|<|\^)?v?(\d+)(?:\.(\d+|x))?(?:\.(\d+|x))?$/.exec(c);
        if (!m) throw new Error(`unknown engines.node form "${c}" in "${spec}": teach this test to read it`);
        const want = [m[2], m[3], m[4]].map((n) => (n === undefined || n === "x" ? 0 : Number(n))).join(".");
        if (m[1] === ">=") return atLeast(v, want);
        if (m[1] === "<") return !atLeast(v, want);
        const major = Number(v.split(".")[0]) === Number(m[2]);
        return m[1] === "^" ? major && atLeast(v, want) : major;
      }),
  );
}

test("package.json's Node floor meets every dependency's engines.node in the lockfile", () => {
  const floor = nodeFloor(read("package.json"));
  const specs = new Set([...read("pnpm-lock.yaml").matchAll(/engines: \{[^}]*node: '([^']+)'/g)].map((m) => m[1]));
  assert.ok(specs.size > 10, "the lockfile's engines were read");
  const unmet = [...specs].filter((s) => !satisfies(floor, s));
  assert.deepEqual(unmet, [], `raise "engines.node" in package.json above ${floor}`);
});

test("mise.toml's pinned Node meets the floor", () => {
  assert.ok(atLeast(misePins(read("mise.toml")).node, nodeFloor(read("package.json"))));
});

test("atLeast compares major, minor and patch", () => {
  assert.ok(atLeast("22.24.0", "22.23.4"));
  assert.ok(atLeast("v22.23.4", "22.23.4"));
  assert.ok(!atLeast("22.22.2", "22.23.4"));
  assert.ok(atLeast("24.0.0", "22.23.4"));
  assert.ok(!atLeast("9.9.9", "22.0.0"));
});

const files = { "package.json": '{"engines":{"node":">=22.23.4"}}', "mise.toml": '[tools]\nnode = "22.24.0"\npnpm = "10.28.0"\n' };
const reader = (f) => (p) => f[p] ?? "";

test("a Node that meets the floor is used as it is, and mise is never run", async () => {
  const r = await chooseNode({ read: reader(files), have: "22.24.0", node: "/n", env: { PATH: "/p" }, mise: "/m", run: () => assert.fail("ran") });
  assert.deepEqual(r, { ok: true, node: "/n", env: { PATH: "/p" } });
});

test("too old without mise: says what to install, naming the pinned version", async () => {
  const r = await chooseNode({ read: reader(files), have: "22.22.2", node: "/n", env: {}, mise: null, run: () => assert.fail("ran") });
  assert.equal(r.ok, false);
  assert.match(r.message, /needs Node\.js 22\.23\.4 or later; this terminal has 22\.22\.2/);
  assert.match(r.message, /Install Node\.js 22\.24\.0/);
});

test("too old with mise: installs the pinned Node and pnpm and runs with mise's PATH", async () => {
  const ran = [];
  const run = (cmd, args) => {
    ran.push([cmd, ...args]);
    if (args[0] === "install") return { status: 0 };
    if (args[0] === "exec") return { status: 0, stdout: "/mise/node/bin/node\n/mise/node/bin:/mise/pnpm:/usr/bin" };
    return { status: 0, stdout: "22.24.0\n" };
  };
  const r = await chooseNode({ read: reader(files), have: "22.22.2", node: "/n", env: { HOME: "/h", PATH: "/old" }, mise: "/m", run });
  assert.deepEqual(r, { ok: true, node: "/mise/node/bin/node", env: { HOME: "/h", PATH: "/mise/node/bin:/mise/pnpm:/usr/bin" } });
  assert.deepEqual(ran[0], ["/m", "install", "node@22.24.0", "pnpm@10.28.0"]);
});

test("too old and mise cannot install it: says so, and nothing else runs", async () => {
  const ran = [];
  const r = await chooseNode({ read: reader(files), have: "22.22.2", node: "/n", env: {}, mise: "/m", run: (c, a) => (ran.push(a[0]), { status: 1 }) });
  assert.equal(r.ok, false);
  assert.match(r.message, /mise could not install node@22\.24\.0/);
  assert.deepEqual(ran, ["install"]);
});

test("the mise steps are awaited, so a slow download does not block the update lock's refresh", async () => {
  let ticks = 0;
  const timer = setInterval(() => ticks++, 5);
  const slow = (value) => new Promise((done) => setTimeout(() => done(value), 60));
  const run = (cmd, args) =>
    args[0] === "install" ? slow({ status: 0 }) : args[0] === "exec" ? slow({ status: 0, stdout: "/m/bin/node\n/m/bin" }) : slow({ status: 0, stdout: "22.24.0" });
  const r = await chooseNode({ read: reader(files), have: "22.22.2", node: "/n", env: {}, mise: "/m", run });
  clearInterval(timer);
  assert.equal(r.ok, true);
  assert.ok(ticks > 10, `timers kept running during the install (${ticks} ticks)`);
});
