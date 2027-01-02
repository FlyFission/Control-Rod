import { test } from "node:test";
import assert from "node:assert/strict";
import { helperCheck } from "./helper.mjs";
test("helper screening checks one GPU, reports link uncertainty and never claims participation",()=>{
  const card={name:"NVIDIA GeForce RTX 3080",driver:"580.1",freeMiB:8192};
  const host={platform:"win32",arch:"x64",runtimes:{docker:true},activeEthernetMbps:[2500],accelerators:[card]};
  const result=helperCheck(host);
  assert.equal(result.issues.length,0);
  assert.match(result.next,/manual/);
  assert.match(result.notes.join(" "),/5 Gb.*Auto/);
  for (const change of [{driver:"570.1"},{freeMiB:4096},{freeMiB:null},{name:"NVIDIA GeForce RTX 2060"},{name:"NVIDIA Quadro RTX 4000"}]) {
    const gpu={...card,...change};
    assert.ok(helperCheck({...host,accelerators:[gpu,gpu]}).issues.length);
  }
  assert.ok(helperCheck({...host,runtimes:{docker:false}}).issues.length);
});
