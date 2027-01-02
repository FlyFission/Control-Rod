// Optional integration exercise: real router, two disposable HTTP backends.
// Generate the whole configuration here. Never read the user's gateway config.
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import assert from "node:assert/strict";
import { endpoint, local } from "./endpoint.mjs";
import { benchmark } from "./bench.mjs";

const [kind, executable] = process.argv.slice(2);
if (!["llama-swap","litellm"].includes(kind) || !executable) throw Error("Supply llama-swap or litellm and executable path");
const dir = await mkdtemp(join(tmpdir(), "rod-test-"));
const servers = [];
let child;
async function serve(handle) {
  const server = createServer(handle);
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}
async function backend() {
  const log = [];
  const server = await serve(async (req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ object:"list", data:[{id:"fixture",object:"model",owned_by:"sample"}] }));
    if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
    let body = "";
    for await (const part of req) body += part;
    const { messages,model } = JSON.parse(body);
    log.push(model);
    const answer = messages[0].content.split("Reply exactly:\n").at(-1);
    res.writeHead(200, {"Content-Type":"text/event-stream"});
    for (const [content, finish_reason] of [[answer,null],["","stop"]]) {
      const event = {id:"chatcmpl-test",object:"chat.completion.chunk",created:1,model,
        choices:[{index:0,delta:{role:"assistant",content},finish_reason}]};
      res.write("data: " + JSON.stringify(event) + "\n\n");
    }
    res.end("data: [DONE]\n\n");
  });
  return { url:"http://127.0.0.1:" + server.address().port, log, server };
}

try {
  const a = await backend(), b = await backend();
  const reserve = await serve(() => {});
  const port = reserve.address().port;
  await new Promise(done => reserve.close(done));
  const swap = kind === "llama-swap";
  const key = "sk-" + randomBytes(32).toString("hex");
  const targets = { a, b };
  const config = swap ? {
    peers:Object.fromEntries(Object.entries(targets).map(([key,t]) => [key,{proxy:t.url,models:["fixture"]}])),
  } : {
    general_settings:{master_key:"os.environ/LITELLM_MASTER_KEY"},
    model_list:Object.entries(targets).map(([key,t]) => ({
      model_name:key+"/fixture",litellm_params:{model:"openai/fixture",api_base:t.url+"/v1",api_key:"fixture-only"},
    })), litellm_settings:{ telemetry:false, num_retries:0 },
  };
  const file = join(dir,"gateway.yaml");
  await writeFile(file, JSON.stringify(config));
  child = spawn(resolve(executable),swap ? ["-config",file,"-listen","127.0.0.1:"+port] :
    ["--config",file,"--host","127.0.0.1","--port",String(port)], {
    cwd:dir, env:{...(swap ? {} : {LITELLM_MASTER_KEY:key}),PATH:process.env.PATH,HOME:dir,LITELLM_LOCAL_MODEL_COST_MAP:"True",LITELLM_TELEMETRY:"False",PYTHONUNBUFFERED:"1",NO_PROXY:"127.0.0.1,localhost"},
    stdio:["ignore","inherit","inherit"],
  });
  await once(child, "spawn");
  // LiteLLM requires an admin key. Use an ephemeral credential for the
  // disposable process only, never the user's Chat configuration.
  async function fixture(path, body, signal) {
    return new Promise((resolve, reject) => {
      const req = request({
        hostname:"127.0.0.1", port, agent:false, path:"/v1/" + path, signal,
        method:body ? "POST" : "GET",
        headers:{Authorization:"Bearer " + key, "Content-Type":"application/json"},
      }, res => {
        if (res.statusCode !== 200) {
          res.destroy();
          return reject(Error("Fixture request failed."));
        }
        resolve(new Response(Readable.toWeb(res), { headers:{"Content-Type": res.headers["content-type"] ?? ""} }));
      });
      req.on("error",reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }
  const api = swap ? endpoint(local(port)) : {
    async models() {
      const res = await fixture("models", null, AbortSignal.timeout(2000));
      return (await res.json()).data.map(m => m.id).sort();
    },
    post:(body,signal) => fixture("chat/completions",body,signal),
  };
  let models;
  for (let i=0;i<550 && child.exitCode == null;i++) {
    await pause(200);
    try { models = await api.models(); if (models.length) break; } catch { /* starting */ }
  }
  assert.deepEqual(models,["a/fixture","b/fixture"]);
  const run = model => benchmark({post:api.post,model,parallel:1,context:256,repeats:1,timeoutMs:5000});
  const errors = [];
  async function check(model, expectedA, expectedB) {
    const { samples } = await run(model);
    console.log(model, samples.map(s=>s.error ?? "passed"));
    assert.deepEqual(a.log, Array(expectedA).fill("fixture"));
    assert.deepEqual(b.log, Array(expectedB).fill("fixture"));
    errors.push(...samples.filter(s=>!s.ok).map(s=>s.error));
  }
  await check("b/fixture",0,2);
  await check("a/fixture",2,2);
  await new Promise(done => a.server.close(done));
  const failed = await run("a/fixture");
  assert.equal(failed.failed,2);
  assert.equal(b.log.length,2);
  await check("b/fixture",2,4);
  if (errors.length) {
    console.error("Backend requests arrived separately but stream validation failed. Ineligible for Chat.");
    process.exitCode = 1;
  } else {
    console.log("Both routes passed. A failed closed and B remained available.");
  }
} finally {
  if (child && child.exitCode === null && child.pid) {
    const exit = once(child,"exit");
    child.kill();
    const killer = setTimeout(()=>child.kill("SIGKILL"),3000);
    await exit;
    clearTimeout(killer);
  }
  for (const server of servers) { server.closeAllConnections(); server.close(); }
  await rm(dir,{recursive:true,force:true});
}
