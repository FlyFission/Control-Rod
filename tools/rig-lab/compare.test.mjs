import { test } from "node:test";
import assert from "node:assert/strict";
import { compare } from "./compare.mjs";
function report(label, delay, speed) {
  const samples = [0,1,2,3].map(round=>({round,slot:0,ok:true,error:null,promptTokens:524,completionTokens:38,
    ttftMs:round===0?1200:delay,wallMs:2000,decodeTps:speed}));
  return {label,version:1,benchSha256:"b".repeat(64),parallel:1,repeats:3,contexts:[512],ok:true,
    reports:[{version:1,context:512,samples,passed:4,failed:0,rounds:samples.map(({round})=>({round,wallMs:2100,ok:true}))}]};
}
test("first prefill and repeated prompts stay separate. Speed and latency can favor different rigs",()=>{
  const a=report("one",40,20), b=report("two",100,30);
  a.reports[0].samples[1].ttftMs=400;
  const result=compare([a,b]);
  assert.equal(result.results[0].rows[0].firstTTFTms,1200);
  assert.equal(result.results[0].rows[0].repeatTTFTms,40);
  assert.deepEqual(result.comparisons,[{target:512,lowestRepeatLatency:"one",fastestRepeatDecode:"two"}]);
});
test("failed, truncated, incomplete or unverifiable runs cannot win",()=>{
  for(const change of [{ok:false},{promptTokens:1},{round:3},{promptTokens:null},{ttftMs:Infinity}]) {
    const bad=report("invalid",2,80);
    Object.assign(bad.reports[0].samples[0],change);
    assert.deepEqual(compare([bad,report("other",20,30)]).comparisons,[]);
  }
  const run=report("a",50,20);
  assert.throws(()=>compare([run,run]));
  for(const change of [{repeats:1},{contexts:[256]},{parallel:2},{benchSha256:"a".repeat(64)}])
    assert.throws(()=>compare([run,{...report("b",50,30),...change}]));
});
test("withhold winners for unequal actual work, contradictory totals or a failed round",()=>{
  const bad=report("short",30,40), other=report("long",60,20);
  bad.reports[0].samples.forEach(s=>s.promptTokens=256);
  assert.match(compare([bad,other]).comparisons[0].withheld,/lengths/);
  bad.reports[0].samples.forEach(s=>s.promptTokens=524);
  bad.reports[0].passed=0;
  assert.deepEqual(compare([bad,other]).comparisons,[]);
  bad.reports[0].passed=4;
  bad.reports[0].rounds[2].ok=false;
  assert.deepEqual(compare([bad,other]).comparisons,[]);
});
