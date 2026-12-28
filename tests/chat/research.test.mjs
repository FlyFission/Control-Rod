// Disconnected consent experiment. No transport, DNS, provider or route registered.
import { test } from "node:test";
import assert from "node:assert/strict";

const publicIndex = new Map([
  ["build", "Ubuntu release build matrix"],
  ["policy", "Published inspection policy"],
  ["history", "Archived releases"],
  ["changes", "Release notes"],
]);

function preview(actor, ids, now) {
  if (
    !actor ||
    !Number.isSafeInteger(now) ||
    !Array.isArray(ids) ||
    !ids.length ||
    ids.length > 3 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !publicIndex.has(id))
  )
    throw Error("scope");
  const terms = Object.freeze(ids.map((id) => publicIndex.get(id)));
  let used = false;
  return Object.freeze({
    terms,
    async start(caller, approved, controls, fixture) {
      if (caller !== actor || JSON.stringify(terms) !== JSON.stringify(approved) || used) throw Error("approval");
      used = true;
      function check() {
        const time = controls.clock();
        if (
          !Number.isSafeInteger(time) ||
          time < now ||
          time >= now + 300000 ||
          controls.allow() !== true ||
          controls.signal.aborted
        )
          throw Error("denied");
      }
      const excerpts = [];
      const seen = new Set();
      for (const query of terms) {
        if (seen.size === 8) break;
        check();
        const results = await fixture.search(query);
        check();
        for (const id of results.slice(0, 8)) {
          if (seen.size === 8) return excerpts;
          if (seen.has(id) || typeof id !== "string" || !/^public-[0-9]{1,4}$/.test(id)) continue;
          seen.add(id);
          check();
          const record = await fixture.read(id);
          check();
          if (
            record.status === 200 &&
            record.id === id &&
            typeof record.text === "string" &&
            record.text.trim() &&
            Buffer.byteLength(record.text) <= 32768
          )
            excerpts.push(record);
        }
      }
      return excerpts;
    },
  });
}
function lab() {
  const calls = [];
  const gate = { clock: () => 1, allow: () => true, signal: new AbortController().signal };
  const fixture = {
    search: async (query) => {
      calls.push(query);
      return ["public-1", "public-2"];
    },
    read: async (id) => {
      calls.push(id);
      return { status: 200, id, text: "Historical record" };
    },
  };
  return { calls, gate, fixture };
}

test("only catalog terms can leave a private context, one approval per attempt", async () => {
  const { calls, gate, fixture } = lab();
  const p = preview("a", ["build"], 0);
  assert.throws(() => preview("a", ["private-canary"], 0));
  await assert.rejects(p.start("b", p.terms, gate, fixture));
  await assert.rejects(p.start("a", ["private-canary"], gate, fixture));
  assert.equal(calls.length, 0);
  const r = await Promise.allSettled([p.start("a", p.terms, gate, fixture), p.start("a", p.terms, gate, fixture)]);
  assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
  assert.deepEqual(calls, ["Ubuntu release build matrix", "public-1", "public-2"]);
});
test("expiry, denial and stopped runs make no requests", async () => {
  for (const change of [{ clock: () => 300000 }, { allow: () => false }, { signal: AbortSignal.abort() }]) {
    const { calls, gate, fixture } = lab();
    const p = preview("a", ["policy"], 0);
    await assert.rejects(p.start("a", p.terms, { ...gate, ...change }, fixture));
    assert.equal(calls.length, 0);
  }
});
test("reject redirect references and omit inaccessible documents", async () => {
  const { gate, fixture } = lab();
  const p = preview("a", ["history"], 0);
  fixture.search = async () => ["redirect", "public-1", "public-2"];
  fixture.read = async (id) => ({ id, status: id === "public-1" ? 302 : 403, text: "snippet" });
  assert.deepEqual(await p.start("a", p.terms, gate, fixture), []);
});
test("enforce search and read ceilings, including unsuccessful reads", async () => {
  assert.throws(() => preview("a", [...publicIndex.keys()], 0));
  const { gate, fixture } = lab();
  const p = preview("a", ["history", "policy", "changes"], 0);
  let reads = 0;
  fixture.search = async () => Array.from({ length: 15 }, (_, i) => "public-" + (reads + i));
  fixture.read = async (id) => {
    reads++;
    return { id, status: 404 };
  };
  assert.deepEqual(await p.start("a", p.terms, gate, fixture), []);
  assert.equal(reads, 8);
});
test("stop on upstream failure or loss of consent", async () => {
  for (const revoke of [false, true]) {
    const { calls, gate, fixture } = lab();
    const p = preview("a", ["build"], 0);
    fixture.search = async () => {
      if (!revoke) throw Error("offline");
      gate.allow = () => false;
      return ["public-1"];
    };
    await assert.rejects(p.start("a", p.terms, gate, fixture));
    assert.equal(calls.length, 0);
  }
});
