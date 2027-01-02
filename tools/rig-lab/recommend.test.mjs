import test from "node:test";
import assert from "node:assert/strict";
import { recommend } from "./recommend.mjs";
import catalog from "./catalog.json" with {type: "json"};

const apple = {platform:"darwin", arch:"arm64", memoryMiB:96*1024};
const gpu = {name:"NVIDIA GeForce RTX 3080", vramMiB:10240};
const desktop = {platform:"win32", arch:"x64", memoryMiB:128*1024, accelerators:[gpu]};
const phi = catalog.models[0];

test("unified memory in one session, with a smaller candidate for responsiveness", () => {
  const [a] = recommend(apple);
  assert.equal(a.engine, "oMLX");
  assert.match(a.name, /120B/);
  assert.equal(a.context, 16384);
  assert.equal(a.estimatedMiB, 63400 + 5072 + 1152);
  assert.equal(a.budgetMiB, 73728);
  assert.ok(recommend(apple, "fast")[0].weightGB < a.weightGB);
  const [long] = recommend(apple, "context");
  assert.equal(long.context, 131072);
  assert.match(long.name, /20B/);
});

test("a single NVIDIA device with no pooling, including WSL", () => {
  for (const platform of ["win32", "linux"]) {
    const picks = recommend({...desktop, platform, accelerators:[gpu,gpu]});
    assert.ok(picks.every(p => p.format === "GGUF"));
    assert.equal(picks[0].placement, "GPU");
    assert.equal(picks[0].budgetMiB, 8192);
    assert.equal(picks.find(p => p.name.includes("20B")).placement, "host RAM");
    const busy = recommend({...desktop, platform, accelerators:[{...gpu,freeMiB:0}]});
    assert.ok(busy.every(p => p.placement === "host RAM"));
  }
});

test("context can prefer RAM, while fast and balanced prioritize acceleration", () => {
  const picks = recommend(desktop, "context");
  assert.equal(picks[0].context, 131072);
  assert.equal(picks[0].placement, "host RAM");
  assert.equal(picks.filter(p => p.name === phi.name).length, 1);
  assert.equal(picks.find(p => p.name.startsWith("Qwen")).context, 32768);
});

test("unknown hardware and insufficient memory fail conservatively", () => {
  for (const memoryMiB of [1024, 4096, -1, undefined, Infinity, "98304"])
    assert.deepEqual(recommend({memoryMiB}), []);
  const amd = recommend({...desktop, accelerators:[{name:"AMD Radeon",vramMiB:16384}]});
  assert.ok(amd.length && amd.every(p => p.placement === "host RAM" && p.engine === "llama.cpp"));
});

test("validate the catalog as metadata, reject executable fields or unsafe links", () => {
  const custom = m => recommend(apple, "context", {version:1,models:[{...phi,...m}]});
  assert.equal(custom({name:"User entry",maxContext:8192})[0].context, 8192);
  for (const m of [{url:"http://localhost"},{name:"x\ncommand"},{name:"../foo"},{weightGB:0},
    {kvKiB:-1},{maxContext:Infinity},{source:"https://huggingface.co.evil/a/b"},{format:"EXE"},
    {architecture:"file:///tmp/model"},{weightGB:"1.01"}])
    assert.throws(() => custom(m), TypeError);
  for (const c of [null,{}, {version:2,models:[]},{version:1,models:[phi,phi]}])
    assert.throws(() => recommend(apple, "fast", c), TypeError);
  assert.throws(() => recommend(apple, "__proto__"), TypeError);
});
