import { parseArgs } from "node:util";
import { createInterface } from "node:readline/promises";
import { readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { compare } from "./compare.mjs";
import { helperCheck } from "./helper.mjs";
import { benchmark } from "./bench.mjs";
import { inventory, listPeers } from "./inventory.mjs";
import { local, selectPeer, endpoint } from "./endpoint.mjs";
import { setup } from "./setup.mjs";
import { recommend } from "./recommend.mjs";

const help = `Control Rod · local model pilot
node tools/rig-lab/run.mjs setup [--catalog FILE]
  inventory [--goal fast|balanced|context] [--catalog FILE] [--save]
  helper-check
  compare REPORT.json [OTHER.json ...]
  models --port PORT
  bench --port PORT --model ID --label BUILD [--contexts 512,4096] [--parallel 1] [--repeats 3]
  For a private test instead of --port, use --peer NAME --allow-test NAME
  Only synthetic benchmark traffic. No user messages, repository files or API keys.`;

async function main() {
  const args = process.argv.slice(2);
  const action = args.shift();
  if (!action || action === "--help") return console.log(help);
  const print = obj => console.log(JSON.stringify(obj,null,2));
  if (action === "compare") {
    if (!args.length || args.length > 8) throw Error(help);
    const runs = await Promise.all(args.map(async path => {
      const file = await stat(path);
      if (!file.isFile() || file.size > 1048576) throw Error("Expected benchmark reports up to 1 MiB each.");
      return JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
    }));
    return print(compare(runs));
  }
  if (action === "helper-check" && !args.length) return print(helperCheck(await inventory()));
  const options = { setup:["catalog"],inventory:["goal","catalog","save"],models:["port","peer","allow-test"],
    bench:["port","peer","allow-test","model","label","contexts","parallel","repeats"] };
  if (!Object.hasOwn(options,action)) throw Error(help);
  const {values:v} = parseArgs({args,options:Object.fromEntries(options[action].map(k=>[k,{type:k==="save" ? "boolean" : "string"}]))});
  if (action === "inventory" || action === "setup") {
    let catalog;
    if (v.catalog !== undefined) {
      const file = await stat(v.catalog);
      if (!file.isFile() || file.size > 524288) throw Error("Use a small local model catalog.");
      catalog = JSON.parse(await readFile(v.catalog,"utf8"));
    }
    const hardware = await inventory();
    if (action === "inventory") {
      const candidates = recommend(hardware,v.goal,catalog);
      if (!v.save) return print({version:1, hardware, candidates});
      const file = join(homedir(), "controlrod-hardware.json");
      try {
        await writeFile(file, JSON.stringify({version:1,hardware}) + "\n", {flag:"wx",mode:0o600});
      } catch (err) {
        if (err.code === "EEXIST") throw Error("Move the existing controlrod-hardware.json in your home folder first.");
        throw err;
      }
      return console.log("Saved controlrod-hardware.json in your home folder. Import it in Setup.");
    }
    if (process.env.CONTROLROD_HOME === "") throw Error("Unset the empty CONTROLROD_HOME variable first.");
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error("Run setup interactively in a terminal.");
    const rl = createInterface({input:process.stdin,output:process.stdout});
    try {
      await setup({hardware,catalog,home:process.env.CONTROLROD_HOME || join(homedir(),".controlrod"),
        ask:s=>rl.question(s),say:s=>console.log(s)});
    } finally { rl.close(); }
    return;
  }
  const isPeer = v.peer !== undefined || v["allow-test"] !== undefined;
  if (isPeer && (!v.peer || v["allow-test"] !== v.peer || v.port !== undefined))
    throw Error("Choose one device with --peer NAME --allow-test NAME.");
  const dest = isPeer ? selectPeer(await listPeers(),v.peer) : local(Number(v.port));
  const api = endpoint(dest);
  if (action === "models") return print(await api.models());
  const contexts = (v.contexts ?? "512").split(",").map(Number);
  const parallel = Number(v.parallel ?? 1), repeats = Number(v.repeats ?? 3);
  if (!/^[a-z0-9][a-z0-9._+-]{0,79}$/i.test(v.label ?? "") || contexts.length > 6 ||
      new Set(contexts).size !== contexts.length || contexts.some(n=>!Number.isSafeInteger(n)||n<128||n>131072))
    throw Error(help);
  if (!(await api.models()).includes(v.model)) throw Error("Choose an exact ID from models.");
  const reports = [];
  const started = new Date().toISOString();
  for (const context of contexts) {
    const result = await benchmark({post:api.post,model:v.model,context,repeats,parallel,timeoutMs:120000});
    reports.push({context,...result});
    // Don't increase load after a timeout or failed correctness check.
    if (result.failed) break;
  }
  const ok = reports.every(r=>!r.failed);
  const benchSha256 = createHash("sha256").update(await readFile(new URL("../../services/api/src/optimizer/rig/bench.mjs",import.meta.url))).digest("hex");
  print({version:1,started,benchSha256,destination:dest.kind,label:v.label,model:v.model,contexts,parallel,repeats,ok,reports});
  if (!ok) process.exitCode = 1;
}

main().catch(err=>{
  console.error(err instanceof SyntaxError || err.code || !(err instanceof Error) ?
    "Check arguments and local files. Run with --help." : err.message);
  process.exitCode = 1;
});
