import test from "node:test";
import assert from "node:assert/strict";
import { makeVerdict, startOpenAIProvider } from "../lib/openai-provider.mjs";

async function postJson(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  return { status: res.status, headers: res.headers, body };
}

test("POST /v1/responses returns deterministic blind-check pass verdict and rate-limit headers", async () => {
  const provider = await startOpenAIProvider({
    scenario: (name) => {
      if (name === "codex-pass") {
        return {
          verdict: makeVerdict("pass", []),
          rateLimit: { limitRequests: 60, remainingRequests: 59, resetRequests: "30s" },
        };
      }
      return undefined;
    },
  });

  try {
    const { status, headers, body } = await postJson(`${provider.url}/v1/responses`, {
      model: "gpt-5-codex",
      input: [
        {
          role: "user",
          content: [{ type: "input_text", text: "Check deliverables for ah-scenario=codex-pass" }],
        },
      ],
    });

    assert.equal(status, 200);
    assert.equal(headers.get("x-ratelimit-remaining-requests"), "59");
    assert.equal(headers.get("x-ratelimit-reset-requests"), "30s");
    assert.equal(body.object, "response");
    assert.equal(body.status, "completed");
    assert.equal(body.model, "gpt-5-codex");

    const outputText = body.output?.[0]?.content?.[0]?.text;
    assert.equal(outputText, body.output_text);
    const verdict = JSON.parse(outputText);
    assert.deepEqual(verdict, { outcome: "pass", findings: [] });

    assert.equal(provider.calls.length, 1);
    assert.equal(provider.calls[0].endpoint, "/v1/responses");
    assert.equal(provider.calls[0].scenario, "codex-pass");
    assert.equal(provider.calls[0].status, 200);
  } finally {
    await provider.close();
  }
});

test("POST /v1/chat/completions returns deterministic blind-check fail verdict with findings", async () => {
  const expectedFindings = [
    { id: "F-001", severity: "major", text: "Missing unit test for error path." },
    { id: "F-002", severity: "minor", text: "Exported helper lacks JSDoc." },
  ];

  const provider = await startOpenAIProvider({
    scenario: (name) => {
      if (name === "codex-fail") {
        return { verdict: makeVerdict("fail", expectedFindings) };
      }
      return undefined;
    },
  });

  try {
    const { status, headers, body } = await postJson(`${provider.url}/v1/chat/completions`, {
      model: "gpt-5-codex",
      messages: [
        { role: "system", content: "You are a blind checker." },
        { role: "user", content: "Verify deliverables for ah-scenario=codex-fail" },
      ],
    });

    assert.equal(status, 200);
    assert.ok(headers.get("x-ratelimit-remaining-requests"));
    assert.ok(headers.get("x-ratelimit-reset-requests"));
    assert.equal(body.object, "chat.completion");
    assert.equal(body.choices.length, 1);
    assert.equal(body.choices[0].finish_reason, "stop");

    const verdict = JSON.parse(body.choices[0].message.content);
    assert.deepEqual(verdict, { outcome: "fail", findings: expectedFindings });
  } finally {
    await provider.close();
  }
});

test("429 quota fault injection emits retry-after/rate-limit headers and recovers on retry", async () => {
  const provider = await startOpenAIProvider({
    scenario: (name) => {
      if (name === "codex-quota-retry") {
        return {
          quota: (ctx) =>
            ctx.attempt === 1
              ? { retryAfter: 2, resetRequests: "2s", message: "Quota exhausted; retry shortly." }
              : false,
          verdict: makeVerdict("pass", []),
        };
      }
      return undefined;
    },
  });

  try {
    // Attempt 1: 429 quota hold
    const first = await postJson(`${provider.url}/v1/responses`, {
      model: "gpt-5-codex",
      input: "Blind check ah-scenario=codex-quota-retry",
    });

    assert.equal(first.status, 429);
    assert.equal(first.headers.get("retry-after"), "2");
    assert.equal(first.headers.get("x-ratelimit-remaining-requests"), "0");
    assert.equal(first.headers.get("x-ratelimit-reset-requests"), "2s");
    assert.equal(first.body.error.code, "rate_limit_exceeded");
    assert.match(first.body.error.message, /Quota exhausted/);

    // Attempt 2: recovers cleanly with deterministic pass verdict
    const second = await postJson(`${provider.url}/v1/responses`, {
      model: "gpt-5-codex",
      input: "Blind check ah-scenario=codex-quota-retry",
    });

    assert.equal(second.status, 200);
    assert.notEqual(second.headers.get("x-ratelimit-remaining-requests"), "0");
    assert.deepEqual(JSON.parse(second.body.output_text), { outcome: "pass", findings: [] });
    assert.equal(provider.calls.length, 2);
    assert.equal(provider.calls[0].status, 429);
    assert.equal(provider.calls[1].status, 200);
  } finally {
    await provider.close();
  }
});

test("malformed verdict fault injection returns 200 with unparseable JSON text", async () => {
  const provider = await startOpenAIProvider({
    handler: (ctx) => {
      if (ctx.scenario === "codex-malformed") {
        return { fault: "malformed" };
      }
      return undefined;
    },
  });

  try {
    const { status, body } = await postJson(`${provider.url}/v1/chat/completions`, {
      model: "gpt-5-codex",
      messages: [{ role: "user", content: "ah-scenario=codex-malformed" }],
    });

    assert.equal(status, 200);
    const rawContent = body.choices[0].message.content;
    assert.equal(typeof rawContent, "string");
    assert.throws(() => JSON.parse(rawContent), SyntaxError);
    assert.equal(provider.calls[0].fault, "malformed");
  } finally {
    await provider.close();
  }
});

test("500 transient error fault injection returns OpenAI server_error payload", async () => {
  const provider = await startOpenAIProvider({
    defaultFault: "500",
  });

  try {
    const { status, body } = await postJson(`${provider.url}/v1/responses`, {
      model: "gpt-5-codex",
      input: "Check deliverables",
    });

    assert.equal(status, 500);
    assert.equal(body.error.type, "server_error");
    assert.equal(body.error.code, "internal_server_error");
  } finally {
    await provider.close();
  }
});

test("clean server shutdown closes listener and rejects subsequent requests", async () => {
  const provider = await startOpenAIProvider();

  const alive = await postJson(`${provider.url}/v1/responses`, {
    model: "gpt-5-codex",
    input: "ping",
  });
  assert.equal(alive.status, 200);

  await provider.close();

  await assert.rejects(
    () =>
      fetch(`${provider.url}/v1/responses`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: "gpt-5-codex", input: "after close" }),
      }),
    (err) => err instanceof TypeError || err?.cause?.code === "ECONNREFUSED",
  );
});
