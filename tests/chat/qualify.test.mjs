import { test } from "node:test";
import assert from "node:assert/strict";
import { qualify } from "./qualify.mjs";
import { probe, request } from "./qualify-http.mjs";

const delta = (content) => JSON.stringify({ message: { content }, done: false }) + "\n";
const done = '{"done":true}\n';

function fixture({ metadata = { model_info: {} }, status = 200, stream, ignoreAbort = false } = {}) {
  const calls = [];
  function transport(options, reply) {
    return {
      on() {
        return this;
      },
      end(body) {
        calls.push({ path: options.path, body: JSON.parse(body), hostname: options.hostname, port: options.port });
        const contents =
          options.path === "/api/show"
            ? [JSON.stringify(metadata)]
            : (stream ?? [delta("Quarterly ") + '{"message":', '{"content":"[1]."}}\n', done]);
        reply({
          statusCode: status,
          destroy() {},
          setEncoding() {
            return this;
          },
          async *[Symbol.asyncIterator]() {
            for (const chunk of contents) {
              if (!ignoreAbort) options.signal.throwIfAborted();
              yield options.path === "/api/show" ? chunk : Buffer.from(chunk);
            }
          },
        });
      },
    };
  }
  return { calls, transport };
}

test("default and unsupported invocations cannot contact a service", async () => {
  const lab = fixture();
  assert.equal((await qualify([], lab.transport)).status, "not-run");
  for (const args of [
    ["--live"],
    ["--live", "host/model"],
    ["--live", "tag:cloud"],
    ["--live", "alpha", "alpha:latest"],
    ["--live", "Alpha:latest", "alpha"],
    ["--live", "alpha", "beta", "extra"],
    ["--other", "alpha"],
  ]) {
    assert.equal((await qualify(args, lab.transport)).status, "unsupported");
  }
  assert.equal(lab.calls.length, 0);
});

test("production adapter handles split frames, cancellation and fresh identical evidence for the challenger", async () => {
  const lab = fixture();
  const result = await qualify(["--live", "alpha", "beta"], lab.transport);
  assert.equal(result.status, "passed", JSON.stringify(result));
  assert.equal(result.challenge, "passed");
  assert.equal(result.requests, 6);
  assert.equal(result.results[1].fragments, 1);
  assert.equal(result.results[0].fragments, 2);
  assert.ok(result.results.every((r) => r.firstMs !== null && r.firstMs <= r.totalMs));
  assert.ok(lab.calls.every((c) => c.hostname === "127.0.0.1" && c.port === 11434));
  assert.deepEqual(
    lab.calls.map((c) => c.path),
    Array(3).fill(["/api/show", "/api/chat"]).flat(),
  );
  const primary = lab.calls[1].body,
    challenge = lab.calls[5].body;
  assert.equal(primary.model, "alpha");
  assert.equal(challenge.model, "beta");
  assert.equal(primary.stream, true);
  assert.ok(lab.calls.every((c) => !Object.hasOwn(c.body, "tools")));
  assert.deepEqual(primary.messages, challenge.messages);
  assert.deepEqual(
    challenge.messages.map((m) => m.role),
    ["system", "user"],
  );
  assert.equal(JSON.parse(challenge.messages[1].content).passages.length, 1);
  assert.ok(!JSON.stringify(result).includes("Quarterly"));
});

test("missing, redirected and remote metadata stop before inference", async () => {
  for (const setup of [
    { metadata: {} },
    { status: 404 },
    { status: 302 },
    { metadata: { model_info: {}, remote_model: "denied" } },
    { metadata: { model_info: {}, remote_host: "denied" } },
  ]) {
    const lab = fixture(setup);
    const result = await qualify(["--live", "alpha"], lab.transport);
    assert.equal(result.status, "failed");
    assert.deepEqual(
      lab.calls.map((c) => c.path),
      ["/api/show"],
    );
  }
});

test("tool requests, malformed frames, truncated output and empty answers fail closed without retry", async () => {
  for (const stream of [
    ['{"message":{"tool_calls":[{}]}}\n', done],
    ["{broken}\n"],
    [delta("partial")],
    [delta("partial"), '{"done":true,"done_reason":"length"}\n'],
    ["x".repeat(262145)],
    [done],
  ]) {
    const lab = fixture({ stream });
    const result = await qualify(["--live", "alpha", "beta"], lab.transport);
    assert.equal(result.status, "failed");
    assert.equal(result.challenge, "not run");
    assert.equal(lab.calls.length, 2);
  }
});

test("late output and unconfirmed cancellation cannot qualify", async () => {
  const lab = fixture({ ignoreAbort: true });
  const result = await qualify(["--live", "alpha", "beta"], lab.transport);
  assert.equal(result.status, "failed");
  assert.equal(result.results[1].status, "failed");
  assert.equal(result.challenge, "not run");
  assert.equal(lab.calls.length, 4);
});

test("missing citation markers are inconclusive even with a clean stream", async () => {
  const lab = fixture({ stream: [delta("Unsupported "), delta("claim"), done] });
  const result = await qualify(["--live", "alpha"], lab.transport);
  assert.equal(result.status, "inconclusive");
  assert.equal(result.results[0].frequencyAndCitation, false);
});

test("the probe rejects changed destinations, extra fields and unapproved routes before transport", () => {
  const lab = fixture();
  const scope = { model: "alpha", signal: new AbortController().signal, sent: 0, transport: lab.transport };
  const options = {
    hostname: "127.0.0.1",
    port: 11434,
    path: "/api/show",
    agent: false,
    method: "POST",
    signal: scope.signal,
    headers: { "Content-Type": "application/json" },
  };
  assert.throws(() => request(options));
  probe(scope, () => {
    for (const invalid of [
      { path: "/api/pull" },
      { hostname: "other.invalid" },
      { port: 80 },
      { socketPath: "other" },
    ]) {
      assert.throws(() => request({ ...options, ...invalid }));
    }
    const req = request(options);
    req.on("error", () => {});
    assert.throws(() => req.end(JSON.stringify({ model: "alpha", tools: [] })));
  });
  assert.equal(lab.calls.length, 0);
});
