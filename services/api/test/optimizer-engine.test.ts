import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createOptimizer, OptimizerError } from "../src/optimizer/engine.js";
import type { Request } from "../src/optimizer/types.js";
import { connection, local, endpoint, type Target } from "../src/optimizer/rig/endpoint.mjs";

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), "optimizer-")); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); });

const hardware = { platform: "darwin", arch: "arm64", memoryMiB: 98304, accelerators: [{ name: "Apple M5" }] };
const model = "org/Instruct";
const peer = { name: "studio", id: "n567", ip: "100.64.0.5", dns: "studio.home.ts.net", online: true };
type Payload = { model: string; messages: { role: string; content: string }[] };
const question = "Test text";
const event = (body: object) => "data: " + JSON.stringify(body) + "\n\n";
const done = "data: [DONE]\n\n";
function reply(body: Payload) {
  const answer = body.messages[0]!.content.split("Reply exactly:\n")[1] ?? "Here is the answer";
  return event({ model: body.model, choices: [{ index: 0, delta: { content: answer }, finish_reason: "stop" }],
    usage: { prompt_tokens: 530, completion_tokens: 36 } }) + done;
}
const stream = (text: string) => new Response(text, { headers: { "Content-Type": "text/event-stream" } });

function fixture() {
  const status = { models: [model], peers: [peer], time: 1, respond: reply };
  const listPeers = vi.fn(async () => status.peers);
  const posts: { target: Target; body: Payload }[] = [];
  const ports: number[] = [];
  const call = vi.fn(async (target: Target) => {
    await connection(target, listPeers);
    if (target.kind === "local") {
      ports.push(target.port);
      if (target.port !== 8000) throw Error("Private diagnostics");
    }
    return status.models;
  });
  const deps = {
    inventory: async () => ({ ...hardware, cpu: "Private CPU", runtimes: { test: true } }),
    listPeers,
    now: () => status.time,
    endpoint: (target: Target) => ({
      models: () => call(target),
      async post(body: object) {
        await connection(target, listPeers);
        posts.push({ target, body: body as Payload });
        return stream(status.respond(body as Payload));
      },
    }),
  };
  let invoke = createOptimizer(home, deps);
  const run = (req: Request, owner = "ben", reauthorize?: () => Promise<void>) =>
    invoke(owner, req, new AbortController().signal, reauthorize);
  const restart = () => { invoke = createOptimizer(home, deps); };
  const scan = async () => (await run({ action: "scan" })).services![0]!.id;
  const verify = async (id: string, choice = model) =>
    (await run({ action: "test", id, model: choice })).test!.ticket;
  const save = async () => (await run({ action: "save", ticket: await verify(await scan()) })).saved![0]!.id;
  return { status, listPeers, ports, call, posts, run, restart, scan, verify, save };
}

test("scan probes only known loopback ports and returns no private diagnostics or remote devices", async () => {
  const f = fixture();
  const result = await f.run({ action: "scan" });
  expect(f.ports.sort()).toEqual([1234, 8000, 8080]);
  expect(result.hardware).toEqual(hardware);
  expect(result.services).toEqual([{ id: expect.any(String), name: "This computer · port 8000", remote: false, models: [model] }]);
  expect(f.listPeers).not.toHaveBeenCalled();
  expect(f.posts).toHaveLength(0);
  await expect(f.run({ action: "models", id: "127.0.0.1:5555" })).rejects.toThrow(OptimizerError);
  await expect(f.run({ action: "test", id: result.services![0]!.id, model: "elsewhere" })).rejects.toThrow(OptimizerError);
  expect(f.call).toHaveBeenCalledTimes(3);
  expect(readdirSync(home)).toEqual([]);
});

test("a passed check gives a single-use ticket for that owner. Saved IDs survive restart without modifying Chat", async () => {
  writeFileSync(join(home, "chat.json"), "keep");
  const f = fixture();
  const id = await f.scan();
  await expect(f.run({ action: "test", id, model }, "other")).rejects.toThrow(OptimizerError);
  await expect(f.run({ action: "ask", id, text: question })).rejects.toThrow(OptimizerError);
  const { test: result } = await f.run({ action: "test", id, model });
  expect(result).toMatchObject({ firstMs: expect.any(Number), tokensPerSecond: null, promptTokens: 530 });
  expect(f.posts).toHaveLength(2);
  expect(readdirSync(home)).toEqual(["chat.json"]);
  const ticket = result!.ticket;
  await expect(f.run({ action: "save", ticket }, "other")).rejects.toThrow(OptimizerError);
  const { saved } = await f.run({ action: "save", ticket });
  await expect(f.run({ action: "save", ticket })).rejects.toThrow(OptimizerError);
  expect(saved).toEqual([{ id: expect.any(String), model, remote: false, name: "This computer · port 8000" }]);
  const chosen = saved![0]!.id;
  expect([ticket, id]).not.toContain(chosen);
  f.restart();
  expect(await f.run({ action: "saved" })).toEqual({ saved });
  expect(await f.run({ action: "saved" }, "other")).toEqual({ saved: [] });
  await expect(f.run({ action: "ask", id: chosen, text: question }, "other")).rejects.toThrow(OptimizerError);
  await expect(f.run({ action: "forget", id: chosen }, "other")).rejects.toThrow(OptimizerError);
  expect(await f.run({ action: "ask", id: chosen, text: question })).toEqual({ answer: "Here is the answer" });
  expect(f.posts[2]!.body.messages).toEqual([{ role: "user", content: question }]);
  expect(f.posts[2]!.body).not.toHaveProperty("tools");
  const path = join(home, readdirSync(home).find(name => name.startsWith("optimizer-"))!);
  const bytes = readFileSync(path, "utf8");
  for (const value of [ticket, question, "Here is the answer", "ben", "Reply exactly"]) expect(bytes).not.toContain(value);
  if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(readFileSync(join(home, "chat.json"), "utf8")).toBe("keep");
  expect(await f.run({ action: "forget", id: chosen })).toEqual({ saved: [] });
  f.restart();
  await expect(f.run({ action: "ask", id: chosen, text: question })).rejects.toThrow(OptimizerError);
  expect(f.posts).toHaveLength(3);
});

test("peer discovery stays local. A changed, offline or renamed device cannot inherit the saved destination", async () => {
  const f = fixture();
  const { peers } = await f.run({ action: "peers" });
  expect(peers).toEqual([{ id: expect.any(String), name: "studio", remote: true }]);
  expect(f.call).not.toHaveBeenCalled();
  const id = peers![0]!.id;
  await expect(f.verify(id)).rejects.toThrow(OptimizerError);
  expect(f.posts).toHaveLength(0);
  await f.run({ action: "models", id });
  const { saved } = await f.run({ action: "save", ticket: await f.verify(id) });
  f.restart();
  const ask = { action: "ask", id: saved![0]!.id, text: question } as const;
  for (const change of [{ id: "n777" }, { dns: "studio.another.ts.net" }, { online: false }, { ip: "100.64.0.4" }, { name: "mac" }]) {
    f.status.peers = [{ ...peer, ...change }];
    await expect(f.run(ask)).rejects.toThrow(OptimizerError);
  }
  f.status.peers = [peer];
  f.listPeers.mockResolvedValueOnce([peer]).mockResolvedValueOnce([]);
  await expect(f.run(ask)).rejects.toThrow(OptimizerError);
  expect(f.posts).toHaveLength(2);
  expect(await f.run(ask)).toEqual({ answer: "Here is the answer" });
  expect(f.posts[2]!.target).toMatchObject({ kind: "peer", dns: peer.dns });
  expect(f.ports).toEqual([]);
});

test("test, save and ask each check the exact current model. Discovery and test handles expire", async () => {
  const f = fixture();
  const id = await f.scan();
  f.status.models = ["other"];
  await expect(f.verify(id)).rejects.toThrow(OptimizerError);
  expect(f.posts).toHaveLength(0);
  f.status.models = [model];
  const ticket = await f.verify(id);
  f.status.models = ["other"];
  await expect(f.run({ action: "save", ticket })).rejects.toThrow(OptimizerError);
  f.status.models = [model];
  const second = await f.verify(id);
  f.status.time += 300_000;
  await expect(f.run({ action: "save", ticket: second })).rejects.toThrow(OptimizerError);
  f.status.time += 600_000;
  await expect(f.verify(id)).rejects.toThrow(OptimizerError);
  const saved = await f.save();
  f.posts.length = 0;
  for (const text of [" ", "a".repeat(4001)])
    await expect(f.run({ action: "ask", id: saved, text })).rejects.toThrow(OptimizerError);
  f.status.models = ["other"];
  await expect(f.run({ action: "ask", id: saved, text: question })).rejects.toThrow(OptimizerError);
  expect(f.posts).toHaveLength(0);
});

test("never save a failed test or surface untrusted diagnostic text, incomplete answers, tools or model substitution", async () => {
  const f = fixture();
  f.status.respond = () => event({ error: "Private diagnostic" });
  await expect(f.save()).rejects.toThrow(/did not pass/);
  expect((await f.run({ action: "saved" })).saved).toEqual([]);
  f.status.respond = reply;
  const id = await f.save();
  const valid = reply(f.posts[0]!.body);
  for (const text of [
    event({ error: "Private diagnostic" }),
    valid.replace(model, "other"),
    valid.replace('"model":"' + model + '",', ""),
    valid.replace(done, ""),
    valid.replace("stop", "length"),
    valid.replace('"delta":{', '"delta":{"tool_calls":[{}],'),
    valid.replace('"content":"', '"content":"' + "x".repeat(32769)),
  ]) {
    f.status.respond = () => text;
    await expect(f.run({ action: "ask", id, text: question })).rejects.toThrow(/^Could not reach that model/);
  }
});

test("forget during the model check cancels the question and invalidates outstanding tickets", async () => {
  const f = fixture();
  const id = await f.save();
  const ticket = await f.verify(await f.scan());
  f.posts.length = 0;
  let resume!: () => void;
  f.call.mockImplementationOnce(() => new Promise<string[]>(resolve => { resume = () => resolve([model]); }));
  const pending = f.run({ action: "ask", id, text: question });
  await expect(f.run({ action: "ask", id, text: question })).rejects.toThrow(/Finish or stop/);
  await f.run({ action: "forget", id });
  resume();
  await expect(pending).rejects.toThrow(/stopped/);
  await expect(f.run({ action: "save", ticket })).rejects.toThrow(OptimizerError);
  expect(f.posts).toHaveLength(0);
});

test("a settings file cannot supply a new port or a redirected path", async () => {
  const f = fixture();
  const id = await f.save();
  const path = join(home, readdirSync(home)[0]!);
  const body = JSON.parse(readFileSync(path, "utf8"));
  body.connections[0].target.port = 53333;
  writeFileSync(path, JSON.stringify(body));
  await expect(f.run({ action: "ask", id, text: question })).rejects.toThrow(/access saved/);
  if (process.platform !== "win32") {
    rmSync(path);
    symlinkSync("/dev/null", path);
    await expect(f.run({ action: "saved" })).rejects.toThrow(/access saved/);
  }
  expect(f.ports).not.toContain(53333);
  expect(f.posts).toHaveLength(2);
});

test("real loopback HTTP discovery, benchmark and private answer honor the same alias", async () => {
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    requests.push(req.method + " " + req.url);
    if (req.method === "GET") return res.end(JSON.stringify({ data: [{ id: model }] }));
    let payload = "";
    for await (const chunk of req) payload += chunk;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(reply(JSON.parse(payload)));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const client = endpoint(local((server.address() as AddressInfo).port));
    const run = createOptimizer(home, {
      inventory: async () => hardware,
      endpoint: target => target.kind === "local" && target.port === 8080
        ? client : { ...client, models: async () => [] },
    });
    const ask = (req: Request) => run("ben", req, new AbortController().signal);
    const id = (await ask({ action: "scan" })).services![0]!.id;
    const ticket = (await ask({ action: "test", id, model })).test!.ticket;
    const chosen = (await ask({ action: "save", ticket })).saved![0]!.id;
    expect(await ask({ action: "ask", id: chosen, text: question })).toEqual({ answer: "Here is the answer" });
    expect(requests).toEqual(["GET /v1/models", "GET /v1/models", "POST /v1/chat/completions", "POST /v1/chat/completions",
      "GET /v1/models", "GET /v1/models", "POST /v1/chat/completions"]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("a correct synthetic answer with the requested ID only on the stop frame cannot qualify", async () => {
  const f = fixture();
  f.status.respond = body => {
    const answer = body.messages[0]!.content.split("Reply exactly:\n")[1];
    return event({ choices: [{ delta: { content: answer } }] }) +
      event({ model: body.model, choices: [{ delta: {}, finish_reason: "stop" }] }) + done;
  };
  await expect(f.save()).rejects.toThrow(/did not pass/);
  expect(readdirSync(home)).toEqual([]);
});

test("a peer name reassigned after the test cannot be saved", async () => {
  const f = fixture();
  const id = (await f.run({ action: "peers" })).peers![0]!.id;
  await f.run({ action: "models", id });
  const ticket = await f.verify(id);
  f.status.peers = [{ ...peer, id: "changed" }];
  await expect(f.run({ action: "save", ticket })).rejects.toThrow(/same Tailscale device/);
  expect(f.posts).toHaveLength(2);
  expect(readdirSync(home)).toEqual([]);
});

test("revocation while waiting for models blocks benchmark, save and private questions", async () => {
  const f = fixture();
  const id = await f.scan();
  const ticket = await f.verify(id);
  const revoked = async (request: Request) => {
    let allowed = true;
    f.call.mockImplementationOnce(async () => {
      allowed = false;
      return [model];
    });
    await expect(f.run(request, "ben", async () => {
      if (!allowed) throw Error("Session expired");
    })).rejects.toThrow(OptimizerError);
  };
  f.posts.length = 0;
  await revoked({ action: "test", id, model });
  await revoked({ action: "save", ticket });
  expect(f.posts).toHaveLength(0);
  expect(readdirSync(home)).toEqual([]);
  const saved = await f.save();
  f.posts.length = 0;
  await revoked({ action: "ask", id: saved, text: question });
  expect(f.posts).toHaveLength(0);
});

test("full lists never evict a saved destination, and replacing a forgotten device cannot revive its old ID", async () => {
  const f = fixture();
  f.status.models = Array.from({ length: 7 }, (_, index) => "model-" + index);
  const id = await f.scan();
  const save = async (choice: string) =>
    (await f.run({ action: "save", ticket: await f.verify(id, choice) })).saved!;
  const old = (await save("model-0"))[0]!.id;
  expect((await save("model-0")).map(item => item.id)).toEqual([old]);
  for (const choice of f.status.models.slice(1, 6)) await save(choice);
  await expect(save("model-6")).rejects.toThrow(/Forget/);
  expect((await f.run({ action: "saved" })).saved).toHaveLength(6);
  await f.run({ action: "forget", id: old });
  const replaced = await save("model-0");
  expect(replaced.map(item => item.id)).not.toContain(old);
  await expect(f.run({ action: "ask", id: old, text: question })).rejects.toThrow(OptimizerError);
});
