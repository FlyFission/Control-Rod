import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createSettings, setup } from "./setup.mjs";
import { local } from "./endpoint.mjs";

const peer = {name:"studio",ip:"100.64.0.2",dns:"studio.private.ts.net",id:"abc",online:true};
const hardware = {platform:"darwin",arch:"arm64",memoryMiB:98304,accelerators:[],runtimes:{}};
async function temp(t) {
  const home = await mkdtemp(join(tmpdir(),"test-rod-"));
  t.after(()=>rm(home,{recursive:true,force:true}));
  return home;
}
const api = { models:async()=>["demo"] };
function walk(home,answers,overrides={}) {
  return setup({hardware,home,ask:async()=>answers.shift(),say:()=>{},
    discover:()=>assert.fail("no tailnet"),connect:()=>api,...overrides});
}

test("local walkthrough defaults to no contact or writes, then asks explicitly and preserves existing settings",async t=>{
  const home = await temp(t);
  await walk(home,["",""],{connect:()=>assert.fail()});
  await walk(home,["f","l","","1","",""]);
  assert.deepEqual(await readdir(home),[]);
  await walk(home,["c","l","","1","","LOCAL"]);
  const file = join(home,"chat.json");
  assert.deepEqual(JSON.parse(await readFile(file)),{server:"http://127.0.0.1:8000",model:"demo"});
  await writeFile(file,"owner");
  await walk(home,["b","l","8080","1","","LOCAL"]);
  assert.equal(await readFile(file,"utf8"),"owner");
  assert.deepEqual(await readdir(home),["chat.json"]);
});

test("no clobber on concurrent writes or symlink, no write on stale model",async t=>{
  const home = await temp(t);
  const dest = local(8080);
  await assert.rejects(createSettings(home,dest,"gone",api));
  const race = await Promise.allSettled([1,2].map(()=>createSettings(home,dest,"demo",api)));
  assert.equal(race.filter(r=>r.status==="fulfilled").length,1);
  if (process.platform !== "win32") {
    const other = await temp(t);
    await symlink(join(home,"chat.json"),join(other,"chat.json"));
    await assert.rejects(createSettings(other,dest,"demo",api),{code:"EEXIST"});
  }
});

test("private selection only reads models, never saves or posts",async t=>{
  const home = await temp(t);
  let calls = 0;
  const discover = async()=>[peer];
  await walk(home,["","t",""],{discover,connect:()=>assert.fail()});
  await walk(home,["","t","studio"],{discover,connect:dest=>{
    assert.equal(dest.id,peer.id);
    return { models:async()=>{calls++; return ["demo"];}, post:()=>assert.fail() };
  }});
  assert.equal(calls,1);
  await assert.rejects(createSettings(home,{kind:"peer",...peer},"demo",api));
  assert.deepEqual(await readdir(home),[]);
});

test("synthetic test never creates settings after a broken stream",async t=>{
  const home = await temp(t);
  const out = [];
  await walk(home,["","l","","1","y","LOCAL"],{say:s=>out.push(s),
    connect:()=>({...api,post:async()=>new Response("fail",{status:500})})});
  assert.match(out.at(-1),/Test failed/);
  assert.deepEqual(await readdir(home),[]);
});

test("inventory saves UTF-8 at home exclusively. Invalid permission and non-interactive setup fail closed",async t=>{
  const home = await temp(t);
  const cli = (...args)=>spawnSync(process.execPath,[fileURLToPath(new URL("run.mjs",import.meta.url)),...args],
    {cwd:home,encoding:"utf8",env:{...process.env, HOME:home,USERPROFILE:home}});
  assert.match(cli("models","--peer","studio").stderr,/allow-test/);
  assert.match(cli("models","--peer","studio","--allow-test","other").stderr,/allow-test/);
  assert.match(cli("setup").stderr,/terminal/);
  assert.equal(cli("inventory","--save").status,0);
  assert.ok(JSON.parse(await readFile(join(home,"controlrod-hardware.json"),"utf8")).hardware.memoryMiB>0);
  assert.match(cli("inventory","--save").stderr,/existing/);
});
