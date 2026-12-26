/**
 * Scripted OpenAI-compatible model provider: a hermetic, zero-spend HTTP/TLS stand-in for
 * api.openai.com (supporting both POST /v1/responses and POST /v1/chat/completions).
 *
 * Designed to act as the second-vendor (Codex) blind checker in the autonomy harness.
 * Returns deterministic blind-check verdict JSON (pass / fail with findings) driven by
 * scenario tags (`ah-scenario=<name>`) or configurable handlers, emits OpenAI-standard
 * rate-limit headers, and supports deterministic fault injection (429 quota hold, 500
 * transient error, malformed JSON verdict).
 *
 * Zero external dependencies: Node 22 built-ins only.
 */
import { createServer as createHttpServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { appendFileSync, readFileSync } from "node:fs";
import zlib from "node:zlib";

export const OPENAI_HOSTS = ["api.openai.com", "chatgpt.com"];

const DEFAULT_VERDICT = Object.freeze({ outcome: "pass", findings: [] });
const DEFAULT_MALFORMED_VERDICT = '{"outcome":"pass","findings":[';

function decode(req, raw) {
  switch (req.headers["content-encoding"]) {
    case "gzip": return zlib.gunzipSync(raw);
    case "br": return zlib.brotliDecompressSync(raw);
    case "deflate": return zlib.inflateSync(raw);
    case "zstd": return zlib.zstdDecompressSync(raw);
    default: return raw;
  }
}

function readPem(value) {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === "string" && value.includes("-----BEGIN ")) return value;
  return readFileSync(value);
}

function textFromContent(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (typeof part === "string") return part;
      if (!part || typeof part !== "object") return "";
      if (typeof part.text === "string") return part.text;
      if (typeof part.content === "string") return part.content;
      if (Array.isArray(part.content)) return textFromContent(part.content);
      if (typeof part.output === "string") return part.output;
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function extractPromptText(endpoint, body) {
  const parts = [];
  if (typeof body.instructions === "string") parts.push(body.instructions);
  if (endpoint === "/v1/responses") {
    if (typeof body.input === "string") {
      parts.push(body.input);
    } else if (Array.isArray(body.input)) {
      for (const item of body.input) {
        if (typeof item === "string") {
          parts.push(item);
        } else if (item && typeof item === "object") {
          const t = textFromContent(item.content ?? item.text ?? item.output ?? "");
          if (t) parts.push(t);
        }
      }
    }
  } else if (endpoint === "/v1/chat/completions") {
    if (Array.isArray(body.messages)) {
      for (const m of body.messages) {
        const t = textFromContent(m?.content ?? "");
        if (t) parts.push(t);
      }
    }
  }
  return parts.join("\n");
}

function normalizeFault(raw) {
  if (!raw) return null;
  if (typeof raw === "string") {
    const key = raw.toLowerCase();
    if (key === "429" || key === "quota" || key === "rate_limit") return { type: "429" };
    if (key === "500" || key === "server_error" || key === "transient") return { type: "500" };
    if (key === "malformed" || key === "malformed_verdict") return { type: "malformed" };
    return { type: key };
  }
  if (typeof raw === "object") return raw;
  return null;
}

function sseEvent(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Helper to construct a Control Rod blind-check verification verdict.
 *
 * @param {"pass"|"fail"} outcome
 * @param {Array<{id: string, severity: string, text: string}>} [findings]
 */
export function makeVerdict(outcome, findings = []) {
  return { outcome, findings };
}

/**
 * Starts a hermetic OpenAI-compatible stand-in server.
 *
 * @param {object} [o]
 * @param {string|Buffer} [o.key]         Optional TLS key PEM path or PEM content (enables HTTPS)
 * @param {string|Buffer} [o.cert]        Optional TLS cert PEM path or PEM content (enables HTTPS)
 * @param {string} [o.host="127.0.0.1"]   Bind host
 * @param {number} [o.port]               Bind port (defaults to 443 for TLS, 0 for HTTP)
 * @param {string} [o.log]                Optional JSONL file path to log every request/response
 * @param {(name: string) => object|undefined} [o.scenario]  Scenario lookup by `ah-scenario=<name>` tag
 * @param {(ctx: object) => object|undefined} [o.handler]    Direct configurable handler per request
 * @param {object} [o.defaultVerdict]     Fallback verdict when no scenario/handler specifies one
 * @param {string|object|((ctx: object) => any)} [o.defaultFault]  Default fault-injection mode or function
 * @param {object} [o.rateLimit]          Default rate-limit header settings
 */
export function startOpenAIProvider({
  key,
  cert,
  host = "127.0.0.1",
  port,
  log,
  scenario,
  handler,
  defaultVerdict = DEFAULT_VERDICT,
  defaultFault = null,
  rateLimit = {},
} = {}) {
  const useTls = Boolean(key && cert);
  const listenPort = port ?? (useTls ? 443 : 0);
  const calls = [];
  const attemptsByKey = new Map();
  let totalApiCalls = 0;
  let seq = 0;

  const record = (entry) => {
    calls.push(entry);
    if (log) {
      try {
        appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n");
      } catch {
        /* best effort */
      }
    }
  };

  const requestListener = (req, res) => {
    const chunks = [];
    req.on("data", (d) => chunks.push(d));
    req.on("end", async () => {
      try {
        const raw = decode(req, Buffer.concat(chunks)).toString("utf8");
        await handle(req, res, raw);
      } catch (e) {
        record({ path: req.url, error: String(e?.stack ?? e) });
        if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              message: "harness openai provider error",
              type: "server_error",
              param: null,
              code: "internal_server_error",
            },
          }),
        );
      }
    });
  };

  const server = useTls
    ? createHttpsServer({ key: readPem(key), cert: readPem(cert) }, requestListener)
    : createHttpServer(requestListener);

  function buildRateLimitHeaders(overrides = {}, { depleted = false, retryAfter } = {}) {
    const limit = overrides.limitRequests ?? rateLimit.limitRequests ?? 100;
    const remaining = depleted
      ? 0
      : (overrides.remainingRequests ?? rateLimit.remainingRequests ?? Math.max(0, limit - totalApiCalls));
    const resetRequests =
      overrides.resetRequests ??
      rateLimit.resetRequests ??
      (retryAfter != null ? `${retryAfter}s` : "60s");
    const headers = {
      "x-ratelimit-limit-requests": String(limit),
      "x-ratelimit-remaining-requests": String(remaining),
      "x-ratelimit-reset-requests": String(resetRequests),
    };
    if (retryAfter != null) {
      headers["retry-after"] = String(retryAfter);
    }
    return headers;
  }

  async function handle(req, res, rawBody) {
    const pathname = (req.url ?? "/").split("?")[0];

    if (req.method === "GET" && pathname === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({
          object: "list",
          data: [{ id: "gpt-5-codex", object: "model", owned_by: "openai" }],
        }),
      );
    }

    if (req.method !== "POST" || (pathname !== "/v1/responses" && pathname !== "/v1/chat/completions")) {
      record({ method: req.method, path: pathname, status: 404 });
      res.writeHead(404, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({
          error: {
            message: `Unknown endpoint: ${req.method} ${pathname}`,
            type: "invalid_request_error",
            param: null,
            code: "unknown_url",
          },
        }),
      );
    }

    let body;
    try {
      body = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      record({ method: req.method, path: pathname, status: 400, error: "invalid JSON body" });
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(
        JSON.stringify({
          error: {
            message: "We could not parse the JSON body of your request.",
            type: "invalid_request_error",
            param: null,
            code: "invalid_json",
          },
        }),
      );
    }

    totalApiCalls += 1;
    seq += 1;
    const text = extractPromptText(pathname, body);
    const scenarioName = (text.match(/ah-scenario=([a-z0-9-]+)/) ?? [])[1] ?? null;
    const attemptKey = scenarioName ?? "__default__";
    const attempt = (attemptsByKey.get(attemptKey) ?? 0) + 1;
    attemptsByKey.set(attemptKey, attempt);

    const ctx = {
      endpoint: pathname,
      method: req.method,
      model: body.model ?? "gpt-5-codex",
      stream: Boolean(body.stream),
      scenario: scenarioName,
      attempt,
      totalCalls: totalApiCalls,
      text,
      body,
      headers: req.headers,
    };

    const sc = scenarioName && typeof scenario === "function" ? scenario(scenarioName) : undefined;
    const handled = typeof handler === "function" ? await handler(ctx) : undefined;

    // Determine delay if configured.
    const delayMs = handled?.delayMs ?? (typeof sc?.delay === "function" ? sc.delay(ctx) : sc?.delay) ?? 0;
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }

    // Determine quota refusal or fault injection (handler > scenario.quota > scenario.fault > defaultFault).
    const quotaRefuse = handled?.quota ?? (typeof sc?.quota === "function" ? sc.quota(ctx) : sc?.quota);
    let fault = null;
    if (quotaRefuse) {
      fault = typeof quotaRefuse === "object" ? { type: "429", ...quotaRefuse } : { type: "429" };
    } else if (handled?.fault) {
      fault = normalizeFault(typeof handled.fault === "function" ? handled.fault(ctx) : handled.fault);
    } else if (sc?.fault) {
      fault = normalizeFault(typeof sc.fault === "function" ? sc.fault(ctx) : sc.fault);
    } else if (defaultFault) {
      fault = normalizeFault(typeof defaultFault === "function" ? defaultFault(ctx) : defaultFault);
    }

    const customRateLimit =
      handled?.rateLimit ??
      (typeof sc?.rateLimit === "function" ? sc.rateLimit(ctx) : sc?.rateLimit) ??
      {};

    if (fault?.type === "429") {
      const retryAfter =
        fault.retryAfter ??
        (fault.resetEpoch != null
          ? Math.max(1, fault.resetEpoch - Math.floor(Date.now() / 1000))
          : 5);
      const headers = {
        "content-type": "application/json",
        ...buildRateLimitHeaders(
          { ...customRateLimit, resetRequests: fault.resetRequests ?? `${retryAfter}s` },
          { depleted: true, retryAfter },
        ),
      };
      record({
        endpoint: pathname,
        scenario: scenarioName,
        attempt,
        status: 429,
        fault: "429",
        retry_after: retryAfter,
      });
      res.writeHead(429, headers);
      return res.end(
        JSON.stringify({
          error: {
            message: fault.message ?? "Rate limit reached for requests. Please try again later.",
            type: "requests",
            param: null,
            code: "rate_limit_exceeded",
          },
        }),
      );
    }

    if (fault?.type === "500") {
      const headers = {
        "content-type": "application/json",
        ...buildRateLimitHeaders(customRateLimit),
      };
      record({ endpoint: pathname, scenario: scenarioName, attempt, status: 500, fault: "500" });
      res.writeHead(500, headers);
      return res.end(
        JSON.stringify({
          error: {
            message: fault.message ?? "The server had an error while processing your request.",
            type: "server_error",
            param: null,
            code: "internal_server_error",
          },
        }),
      );
    }

    // Resolve output payload: malformed JSON string or serialized blind-check verdict JSON.
    let outputText;
    let verdictObj = null;
    if (fault?.type === "malformed") {
      outputText = fault.raw ?? DEFAULT_MALFORMED_VERDICT;
    } else {
      const rawVerdict =
        handled?.verdict ??
        (handled && typeof handled.outcome === "string" ? handled : undefined) ??
        (typeof sc?.verdict === "function" ? sc.verdict(ctx) : sc?.verdict) ??
        defaultVerdict;
      verdictObj = rawVerdict;
      outputText = typeof rawVerdict === "string" ? rawVerdict : JSON.stringify(rawVerdict);
    }

    const headers = buildRateLimitHeaders(customRateLimit);
    record({
      endpoint: pathname,
      model: ctx.model,
      scenario: scenarioName,
      attempt,
      status: 200,
      fault: fault?.type ?? null,
      verdict: verdictObj,
    });

    if (pathname === "/v1/responses") {
      return sendResponsesPayload(res, ctx, outputText, headers, seq);
    }
    return sendChatCompletionsPayload(res, ctx, outputText, headers, seq);
  }

  function sendResponsesPayload(res, ctx, outputText, limitHeaders, idNum) {
    const respId = `resp_ah_${idNum}`;
    const msgId = `msg_ah_${idNum}`;
    const createdAt = Math.floor(Date.now() / 1000);
    const fullResponse = {
      id: respId,
      object: "response",
      created_at: createdAt,
      status: "completed",
      model: ctx.model,
      output: [
        {
          id: msgId,
          type: "message",
          status: "completed",
          role: "assistant",
          content: [{ type: "output_text", text: outputText, annotations: [] }],
        },
      ],
      output_text: outputText,
      usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
    };

    if (!ctx.stream) {
      res.writeHead(200, { "content-type": "application/json", ...limitHeaders });
      return res.end(JSON.stringify(fullResponse));
    }

    res.writeHead(200, { "content-type": "text/event-stream", ...limitHeaders });
    res.end(
      [
        sseEvent("response.created", {
          type: "response.created",
          response: { ...fullResponse, status: "in_progress", output: [], output_text: "" },
        }),
        sseEvent("response.output_item.added", {
          type: "response.output_item.added",
          output_index: 0,
          item: { id: msgId, type: "message", status: "in_progress", role: "assistant", content: [] },
        }),
        sseEvent("response.output_text.delta", {
          type: "response.output_text.delta",
          item_id: msgId,
          output_index: 0,
          content_index: 0,
          delta: outputText,
        }),
        sseEvent("response.output_text.done", {
          type: "response.output_text.done",
          item_id: msgId,
          output_index: 0,
          content_index: 0,
          text: outputText,
        }),
        sseEvent("response.completed", {
          type: "response.completed",
          response: fullResponse,
        }),
      ].join(""),
    );
  }

  function sendChatCompletionsPayload(res, ctx, outputText, limitHeaders, idNum) {
    const id = `chatcmpl_ah_${idNum}`;
    const created = Math.floor(Date.now() / 1000);

    if (!ctx.stream) {
      res.writeHead(200, { "content-type": "application/json", ...limitHeaders });
      return res.end(
        JSON.stringify({
          id,
          object: "chat.completion",
          created,
          model: ctx.model,
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: outputText },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }),
      );
    }

    res.writeHead(200, { "content-type": "text/event-stream", ...limitHeaders });
    const chunk1 = {
      id,
      object: "chat.completion.chunk",
      created,
      model: ctx.model,
      choices: [{ index: 0, delta: { role: "assistant", content: outputText }, finish_reason: null }],
    };
    const chunk2 = {
      id,
      object: "chat.completion.chunk",
      created,
      model: ctx.model,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    };
    res.end(`data: ${JSON.stringify(chunk1)}\n\ndata: ${JSON.stringify(chunk2)}\n\ndata: [DONE]\n\n`);
  }

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, host, () => {
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr ? addr.port : listenPort;
      const protocol = useTls ? "https" : "http";
      resolve({
        host,
        port: boundPort,
        url: `${protocol}://${host}:${boundPort}`,
        calls,
        close: () =>
          new Promise((done, fail) => {
            server.closeIdleConnections?.();
            server.closeAllConnections?.();
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
  });
}
