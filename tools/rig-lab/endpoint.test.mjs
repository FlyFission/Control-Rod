import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { connection, endpoint, local, selectPeer } from "./endpoint.mjs";

async function fixture(t, handler) {
  const server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return endpoint(local(server.address().port));
}

test("local ignores destination overrides and accepts only unprivileged ports", async () => {
  for (const port of [0, 443, 1023, 65536, "8080", NaN, 1234.5]) assert.throws(() => local(port));
  for (const port of [1024, 65535]) {
    assert.deepEqual(await connection({ ...local(port), hostname: "example.org", servername: "example.org" }),
      { hostname: "127.0.0.1", port });
  }
  await assert.rejects(connection({ kind: "url" }), /Unknown destination/);
});

const peer = { name: "pc", ip: "100.64.0.2", id: "n123", dns: "pc.private.ts.net", online: true };
test("peer selection rejects duplicate identities even if one went offline", () => {
  const other = { name: "other", ip: "100.64.0.3", id: "n456", dns: "other.private.ts.net", online: false };
  for (const collision of [{ name: "PC" }, { id: peer.id }, { ip: peer.ip }, { dns: peer.dns }])
    assert.throws(() => selectPeer([peer, { ...other, ...collision }], peer.name), /Choose one/);
  assert.throws(() => selectPeer([{ ...peer, ip: "127.0.0.1" }], peer.name), /Choose one/);
});

test("pin HTTPS destination and verify membership and identity on every connection", async () => {
  const selected = selectPeer([peer], peer.name);
  const peers = [peer];
  const connect = () => connection(selected, async () => peers);
  assert.deepEqual(await connect(), {
    hostname: peer.ip, port: 443, servername: peer.dns, rejectUnauthorized: true,
  });
  for (const change of [{ ip: "100.65.1.1" }, { id: "n456" }, { dns: "pc.other.ts.net" },
    { name: "renamed" }, { online: false }, { dns: null }, { id: null }]) {
    peers[0] = { ...peer, ...change };
    await assert.rejects(connect(), /Choose one|Device changed/);
  }
  peers.pop();
  await assert.rejects(connect(), /Choose one/);
});

test("discovery filters sensitive or non-chat IDs and preserves ordinary model aliases", async t => {
  const ids = ["a/fixture", "qwen:8b", "org/my-model.Q4_K_M.gguf", "qwen:8b", null, "bad\n", "x".repeat(161),
    "nomic-embed-text", "bge-reranker", "whisper", "my-tts", "gpt:cloud", "https://a/b", "file:/private",
    "../private", "x/../foo", "x/..", "C:/Users/PC", "C:\\Users\\PC", "x//foo", "x/./foo", "sk-test",
    "zz/ghp_test", "gho_demo", "hf_placeholder", "test/tskey-api-test", "github_pat_test", "AKIAEXAMPLE"];
  const api = await fixture(t, (_, res) => res.end(JSON.stringify({
    data: [...ids.map(id => ({id})), {id: "other", type: "embedding"}, null],
  })));
  assert.deepEqual(await api.models(), ["a/fixture", "org/my-model.Q4_K_M.gguf", "qwen:8b"]);
});

test("a redirect on GET or POST cannot trigger a follow-up or pass credentials", async t => {
  const seen = [];
  const api = await fixture(t, (req, res) => {
    seen.push([req.method, req.url, req.headers.authorization, req.headers.cookie, req.headers["proxy-authorization"]]);
    res.writeHead(307, { Location: "/other", "Set-Cookie": "test=1" });
    res.end("untrusted diagnostic");
  });
  await assert.rejects(api.models(), /Could not list models/);
  await assert.rejects(api.post({model: "a"}), /refused/);
  assert.deepEqual(seen, [
    ["GET", "/v1/models", undefined, undefined, undefined],
    ["POST", "/v1/chat/completions", undefined, undefined, undefined],
  ]);
});

test("oversized and malformed model lists fail without exposing contents", async t => {
  const responses = ["invalid private", '{"data":"private"}', JSON.stringify({data: [], note: "x".repeat(262144)})];
  const api = await fixture(t, (_, res) => res.end(responses.shift()));
  for (let i = 0; i < 3; i++)
    await assert.rejects(api.models(), err => /Could not list models/.test(err.message) && !err.message.includes("private"));
});
