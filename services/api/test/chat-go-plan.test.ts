import { afterEach, expect, it, vi } from "vitest";
import { goPlan, isGoModel } from "../src/chat/go-plan.js";
import type { Message } from "../src/chat/local.js";

const id = "opencode-go/kimi-k3";
const key = "synthetic-operator-key";
const messages: Message[] = [{ role: "user", content: "Explain this test" }];
const signal = new AbortController().signal;

afterEach(() => {
  vi.unstubAllGlobals();
});

async function collect(parts: AsyncIterable<string>) {
  let text = "";
  for await (const part of parts) text += part;
  return text;
}

it("only sends operator-configured Go traffic to approved models", async () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  expect(isGoModel(id)).toBe(true);
  for (const other of [
    "kimi-k3",
    "opencode/kimi-k3",
    "opencode-go/../kimi-k3",
    "opencode-go/kimi-k3\n",
    "opencode-go/https://untrusted.invalid",
  ]) {
    expect(isGoModel(other)).toBe(false);
    await expect(collect(goPlan(key)(other, messages, signal))).rejects.toThrow();
  }
  for (const bad of ["", " \r\n", "not\na-key"]) {
    await expect(collect(goPlan(bad)(id, messages, signal))).rejects.toThrow();
  }
  await expect(collect(goPlan(key)(id, messages, AbortSignal.abort()))).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});

const frame = (delta: object, finish_reason: string | null = null) =>
  "data: " +
  JSON.stringify({
    model: "kimi-k3",
    choices: [{ index: 0, delta, finish_reason }],
  }) +
  "\r\n\r\n";
const text = frame({
  role: "assistant",
  content: "Hi 🌍",
  reasoning_content: "private",
});
const end = frame({}, "stop");
const done = "data: [DONE]\n\n";
const headers = { "Content-Type": "text/event-stream; charset=UTF-8" };

it("streams split UTF-8, identifies Control Rod and scopes opaque session IDs by thread", async () => {
  const bytes = new TextEncoder().encode(": keepalive\r\n\r\n" + text + end + done);
  const send = vi.fn(
    async (_url: string, _opts: RequestInit) =>
      new Response(
        new ReadableStream({
          start(c) {
            for (const b of bytes) c.enqueue(Uint8Array.of(b));
            c.close();
          },
        }),
        { headers },
      ),
  );
  vi.stubGlobal("fetch", send);
  const provider = goPlan(key);
  const sessions = [];
  for (const thread of ["private-thread", "private-thread", "other-thread"]) {
    expect(await collect(provider(id, messages, signal, thread))).toBe("Hi 🌍");
    const [url, opts] = send.mock.lastCall!;
    expect(url).toBe("https://opencode.ai/inference/go/openai/v1/chat/completions");
    expect(opts).toMatchObject({ method: "POST", redirect: "error" });
    expect(opts.signal).toBe(signal);
    const sent = new Headers(opts.headers);
    expect(sent.get("authorization")).toBe("Bearer " + key);
    expect(sent.get("user-agent")).toMatch(/^control-rod/i);
    const session = sent.get("x-opencode-session");
    expect(session).toBeTruthy();
    expect(session).not.toContain(thread);
    sessions.push(session);
    expect(JSON.parse(String(opts.body))).toEqual({
      model: "kimi-k3",
      stream: true,
      max_tokens: 4096,
      messages,
    });
  }
  expect(sessions[0]).toBe(sessions[1]);
  expect(sessions[2]).not.toBe(sessions[1]);
  expect(send).toHaveBeenCalledTimes(3);
});

it("does not retry, expose diagnostics, or accept redirected, malformed, truncated, or tool responses", async () => {
  const invalid = [
    new Response("private", {
      status: 307,
      headers: { location: "https://untrusted.invalid" },
    }),
    new Response("private", { status: 429 }),
    new Response(text + end + done),
    ...[
      end + done,
      text + done,
      text + end,
      text + end + done + text,
      text + frame({}, "length") + done,
      text + frame({ tool_calls: [{}] }) + end + done,
      text + frame({ function_call: { name: "bad" } }) + end + done,
      text + frame({ role: "tool" }) + end + done,
      text.replace("kimi-k3", "other") + end + done,
      'data: {"error":{"message":"private"}}\n\n' + text + end + done,
      "data: private\n\n" + text + end + done,
      "data: " + " ".repeat(262145) + text + end + done,
      new Uint8Array([255]),
    ].map((body) => new Response(body, { headers })),
  ];
  for (const response of invalid) {
    const send = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", send);
    await expect(collect(goPlan(key)(id, messages, signal))).rejects.toThrow(/^OpenCode Go unavailable$/);
    expect(send).toHaveBeenCalledTimes(1);
  }
});

it("returns partial text immediately and cancels the body when stopped", async () => {
  const cancel = vi.fn();
  const request = new AbortController();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(new TextEncoder().encode(text));
          },
          cancel,
        }),
        { headers },
      ),
    ),
  );
  const iterator = goPlan(key)(id, messages, request.signal)[Symbol.asyncIterator]();
  expect(await iterator.next()).toEqual({ done: false, value: "Hi 🌍" });
  request.abort();
  await expect(iterator.next()).rejects.toThrow();
  expect(cancel).toHaveBeenCalledTimes(1);
});

it("does not drain buffered deltas after cancellation", async () => {
  const request = new AbortController();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(text + text + end + done, { headers })));
  const iterator = goPlan(key)(id, messages, request.signal)[Symbol.asyncIterator]();
  expect((await iterator.next()).value).toBe("Hi 🌍");
  request.abort();
  await expect(iterator.next()).rejects.toThrow();
});
