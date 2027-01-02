import assert from "node:assert/strict";
import { test } from "node:test";
import { benchmark } from "./bench.mjs";

const options = { model: "test-model", context: 512, repeats: 1, parallel: 1, timeoutMs: 1500 };
const done = "data: [DONE]\r\n\r\n";
const frame = (obj) => "data: " + JSON.stringify(obj) + "\r\n\r\n";
const part = (delta, finish_reason = null) => frame({ model: options.model, choices: [{ index: 0, delta, finish_reason }] });
const usage = frame({ choices: [], usage: { prompt_tokens: 505, completion_tokens: 35 } });
const reply = (body) => body.messages[0].content.split("Reply exactly:\n").at(-1);
function good(body) {
  const answer = reply(body);
  return ": 🌲\r\n\r\n" + part({ role: "assistant" }) + part({ content: answer.slice(0, 10) }) +
    part({ content: answer.slice(10) }) + part({}, "stop") + usage + done;
}
function sse(body) {
  return new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
}

test("distinct concurrent slots, changing questions, and reusable per-slot prefixes", async () => {
  const inputs = [];
  let active = 0, peak = 0;
  const result = await benchmark({ ...options, parallel: 2, repeats: 2, post: async body => {
    inputs.push(body.messages[0].content);
    assert.ok(body.stream && body.stream_options.include_usage);
    assert.equal(body.chat_template_kwargs.enable_thinking, false);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    const bytes = Buffer.from(good(body));
    return sse(new ReadableStream({start(c) {
      for (let i = 0; i < bytes.length; i += 3) c.enqueue(bytes.subarray(i, i + 3));
      c.close();
    }}));
  }});
  assert.equal(result.passed, 6);
  assert.equal(result.failed, 0);
  assert.equal(result.rounds.length, 3);
  assert.equal(peak, 2);
  assert.equal(new Set(inputs).size, 6);
  assert.equal(inputs[0].slice(0, 1000), inputs[2].slice(0, 1000));
  assert.notEqual(inputs[0].slice(0, 1000), inputs[1].slice(0, 1000));
  for (const s of result.samples) {
    assert.equal(s.promptTokens, 505);
    assert.equal(s.completionTokens, 35);
    assert.ok(s.ttftMs > 0 && s.wallMs >= s.ttftMs);
  }
  assert.ok(!JSON.stringify(result).includes("Reply exactly"));
});

test("reject reported prompts shorter than half the requested context", async () => {
  for (const count of [255, 256]) {
    const result = await benchmark({ ...options, post: async body =>
      sse(good(body).replace(usage, usage.replace("505", String(count)))) });
    assert.ok(result.samples.every(s => s.promptTokens === count && (count === 255
      ? !s.ok && s.error === "short_prompt" && s.decodeTps === null
      : s.ok)));
  }
});

test("usage absent or a single chunk never yields invented throughput", async () => {
  const result = await benchmark({ ...options, post: async body => sse(part({content:reply(body)}, "stop") + done) });
  assert.equal(result.passed, 2);
  assert.equal(result.samples[0].promptTokens, null);
  assert.equal(result.samples[0].completionTokens, null);
  assert.equal(result.samples[0].decodeTps, null);
});

test("time out even if the transport ignores cancellation, and cancel a stuck stream", async () => {
  let cancelled = false, calls = 0;
  const result = await benchmark({ ...options, timeoutMs: 20, post: async () =>
    calls++ ? sse(new ReadableStream({cancel(){cancelled = true;}})) : new Promise(() => {}) });
  assert.equal(result.failed, 2);
  assert.ok(result.samples.every(s => s.error === "timeout"));
  assert.ok(cancelled);
});

test("never emit provider data on local, protocol, and grading errors", async () => {
  const bad = [
    () => { throw Error("sensitive"); },
    () => new Response("sensitive", {status: 403}),
    () => new Response("sensitive"),
    body => sse(good(body).replaceAll("test-model", "sensitive")),
    body => sse(good(body).replaceAll('"model"', '"sensitive"')),
    body => sse(good(body).replace("stop", "length")),
    body => sse(good(body).replace(done, "")),
    body => sse(good(body).replace(part({}, "stop"), "")),
    body => sse(good(body).replace(usage, usage.replace("35", "-3"))),
    () => sse(part({content:"sensitive"}, "stop") + done),
    () => sse("data: sensitive\n\n"),
    () => sse(frame({error:"sensitive"}) + done),
    body => sse(good(body).replace(usage, part({content:"sensitive"}) + usage)),
    body => sse(part({tool_calls:[{}]}) + good(body)),
    () => sse("sensitive".repeat(70000))
  ];
  for (const [i, post] of bad.entries()) {
    const result = await benchmark({ ...options, post });
    assert.equal(result.failed, 2, "case " + i);
    assert.ok(result.samples.every(s => !s.ok && s.error && s.decodeTps === null));
    assert.ok(!JSON.stringify(result).includes("sensitive"));
  }
});

test("bad probe dimensions rejected before requests", async () => {
  for (const arg of [{ context: Infinity }, { context: 131073 }, { repeats: 0 }, { parallel: 9 }, { timeoutMs: 0 }]) {
    await assert.rejects(benchmark({ ...options, ...arg, post: () => assert.fail() }));
  }
});

test("measure a paced stream without counting hidden reasoning as visible or storing it", async () => {
  const result = await benchmark({ ...options, post: async body => sse(new ReadableStream({
    start(c) {
      c.enqueue(Buffer.from(part({reasoning_content:"sensitive"})));
    },
    async pull(c) {
      await new Promise(resolve => setTimeout(resolve, 8));
      c.enqueue(Buffer.from(part({content:reply(body)}, "stop") + usage + done));
      c.close();
    }
  })) });
  assert.equal(result.passed, 2);
  assert.ok(!JSON.stringify(result).includes("sensitive"));
  for (const s of result.samples) {
    assert.ok(s.ttftMs >= 1);
    assert.ok(Number.isFinite(s.decodeTps) && s.decodeTps > 0);
  }
});
