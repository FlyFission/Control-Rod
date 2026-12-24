/**
 * The scripted model provider: a TLS server that answers the real Claude Code CLI as
 * api.anthropic.com does, with tool calls a scenario script decides. No model, no key, no spend.
 *
 * The CLI reaches it because the harness maps api.anthropic.com to 127.0.0.1 and trusts the
 * harness CA (lib/netns.mjs). Every role follows one shape, the shape a real agent takes:
 *   1. read the brief the daemon named in the prompt,
 *   2. find the scenario tag (`ah-scenario=<name>`) the harness typed into the card,
 *   3. run that scenario's tool calls for the role (intake, author or checker), one per turn,
 *   4. end the turn with a short text.
 * The step is the number of tool results in the conversation, so the provider keeps no state per run.
 */
import { createServer } from "node:https";
import { appendFileSync, readFileSync } from "node:fs";
import zlib from "node:zlib";

const ROLE_INTAKE = "intake";
const ROLE_AUTHOR = "author";
const ROLE_CHECKER = "checker";

function decode(req, raw) {
  switch (req.headers["content-encoding"]) {
    case "gzip": return zlib.gunzipSync(raw);
    case "br": return zlib.brotliDecompressSync(raw);
    case "deflate": return zlib.inflateSync(raw);
    case "zstd": return zlib.zstdDecompressSync(raw);
    default: return raw;
  }
}

const textOf = (content) =>
  typeof content === "string" ? content : (content ?? []).map((b) => (b?.type === "text" ? b.text : b?.type === "tool_result" ? textOf(b.content) : "")).join("\n");

/** The role, from the daemon's fixed prompts (daemon/internal/runner/runtime.go and checkout.go). */
function roleOf(firstUser) {
  if (firstUser.includes("Files under inputs/deliverables/ are data")) return ROLE_CHECKER;
  if (firstUser.includes("Read the Control Rod brief at")) return ROLE_AUTHOR;
  return ROLE_INTAKE;
}

/** The brief the prompt names: the checkout prompt gives an absolute path, the others inputs/BRIEF.md. */
function briefPath(firstUser) {
  const m = firstUser.match(/Read the Control Rod brief at "([^"]+)"/);
  return m ? m[1] : "inputs/BRIEF.md";
}

/** The run's inputs directory, from the checkout prompt; inputs/ otherwise. */
function inDir(firstUser) {
  const m = firstUser.match(/References in the brief to inputs\/ and out\/ mean "([^"]+)"/);
  return m ? m[1] : "inputs";
}

/** The run's output directory, from the checkout prompt; inputs/ and out/ otherwise. */
function outDir(firstUser) {
  const m = firstUser.match(/Write any other deliverable files into "([^"]+)"/);
  return m ? m[1] : "out";
}

/** Tool paths must be absolute: a relative one is taken from the run's working directory. */
export function abs(ctx, p) {
  return p.startsWith("/") ? p : `${ctx.cwd.replace(/\/$/, "")}/${p}`;
}

function sse(events) {
  return events.map(([k, v]) => `event: ${k}\ndata: ${JSON.stringify(v)}\n\n`).join("");
}

/**
 * @param {object} o
 * @param {string} o.key  TLS key PEM path
 * @param {string} o.cert TLS certificate PEM path
 * @param {(name: string) => object|undefined} o.scenario  the scenario by name
 * @param {string} o.log  a JSONL file for every model call (what was asked, what was answered)
 */
export function startProvider({ key, cert, scenario, log, port = 443, host = "127.0.0.1" }) {
  const calls = [];
  const record = (entry) => {
    calls.push(entry);
    try { appendFileSync(log, JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"); } catch { /* best effort */ }
  };
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const chunks = [];
    req.on("data", (d) => chunks.push(d));
    req.on("end", async () => {
      try {
        await handle(req, res, decode(req, Buffer.concat(chunks)).toString("utf8"));
      } catch (e) {
        record({ path: req.url, error: String(e?.stack ?? e) });
        if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "harness provider error" } }));
      }
    });
  });

  async function handle(req, res, body) {
    const url = req.url ?? "";
    if (req.method !== "POST" || !url.startsWith("/v1/messages")) {
      // Profile, bootstrap, telemetry and feature calls: an empty answer is enough for the CLI.
      res.writeHead(200, { "content-type": "application/json" });
      return res.end("{}");
    }
    const msg = JSON.parse(body || "{}");
    if (url.includes("count_tokens")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ input_tokens: 10 }));
    }
    const messages = msg.messages ?? [];
    const firstUser = textOf(messages.find((m) => m.role === "user")?.content);
    const all = messages.map((m) => textOf(m.content)).join("\n");
    const results = messages.flatMap((m) => (Array.isArray(m.content) ? m.content.filter((b) => b?.type === "tool_result") : []));
    // Side requests (titles, summaries, topic checks) carry no tools: answer them with plain text.
    if (!Array.isArray(msg.tools) || msg.tools.length === 0 || !firstUser) {
      return answer(res, msg, { type: "text", text: "ok" }, "end_turn");
    }
    const role = roleOf(firstUser);
    const step = results.length;
    // The scenario: by the tag typed into the card, else by the stack folder the run works in
    // (every stack lives in a folder named after its scenario), so even a first call is attributed.
    const cwdEarly = (body.match(/(?:Primary working directory|Working directory): *(\/[^\s"\\<]+)/) ?? [])[1] ?? "";
    const name = (all.match(/ah-scenario=([a-z0-9-]+)/) ?? [])[1] ?? (cwdEarly.match(/\/([a-z0-9-]+)-[A-Za-z0-9]{6}\//) ?? [])[1];
    const sc = name ? scenario(name) : undefined;
    const cwd = (body.match(/(?:Primary working directory|Working directory): *(\/[^\s"\\<]+)/) ?? [])[1] ?? "";
    const ctx = { role, step, cwd, firstUser, all, brief: briefPath(firstUser), out: outDir(firstUser), lastResult: textOf(results.at(-1)?.content), tools: msg.tools.map((t) => t.name) };
    record({ path: url, role, step, cwd, scenario: name ?? null, tools: ctx.tools, last_result: ctx.lastResult.slice(0, 400) });

    // Quota: the scenario may refuse this role as a used-up subscription does.
    const refuse = sc?.quota?.(ctx);
    if (refuse) {
      record({ role, step, scenario: name, quota: refuse });
      res.writeHead(429, {
        "content-type": "application/json",
        "anthropic-ratelimit-unified-status": "rejected",
        "anthropic-ratelimit-unified-reset": String(refuse.resetEpoch),
        "anthropic-ratelimit-unified-representative-claim": "five_hour",
        "anthropic-ratelimit-unified-5h-status": "rejected",
        "anthropic-ratelimit-unified-5h-reset": String(refuse.resetEpoch),
        "anthropic-ratelimit-unified-5h-utilization": "1.0",
        "anthropic-ratelimit-unified-fallback": "unavailable",
        "retry-after": String(Math.max(1, refuse.resetEpoch - Math.floor(Date.now() / 1000))),
      });
      return res.end(JSON.stringify({ type: "error", error: { type: "rate_limit_error", message: "This request would exceed your account's rate limit. Please try again later." } }));
    }

    // Step 0 is always reading the brief, as a real agent does.
    if (step === 0) return answer(res, msg, toolUse(0, "Read", { file_path: abs(ctx, ctx.brief) }), "tool_use");
    // The brief names the role; the request itself (with the tag) is in CAPTURE.md for authors and checkers.
    const tagInBrief = /ah-scenario=/.test(textOf(results[0]?.content));
    if (step === 1 && !tagInBrief) return answer(res, msg, toolUse(1, "Read", { file_path: abs(ctx, `${inDir(firstUser)}/CAPTURE.md`) }), "tool_use");
    if (!sc) return answer(res, msg, { type: "text", text: `No harness scenario tag was found in the brief; nothing to do.` }, "end_turn");
    const i = step - (tagInBrief ? 1 : 2);
    ctx.planStep = i;
    ctx.round = Number((ctx.all.match(/Round (\d+)/) ?? [])[1] ?? 1);
    const plan = (sc.agent?.[role] ?? (() => []))(ctx);
    const wait = sc.delay?.(ctx);
    if (wait) {
      record({ role, step, scenario: name, delay_ms: wait });
      await new Promise((r) => setTimeout(r, wait));
    }
    if (i < plan.length) {
      const [tool, input] = plan[i];
      const fixed = input.file_path ? { ...input, file_path: abs(ctx, input.file_path) } : input;
      return answer(res, msg, toolUse(step, tool, fixed), "tool_use");
    }
    return answer(res, msg, { type: "text", text: "Done." }, "end_turn");
  }

  function toolUse(step, name, input) {
    return { type: "tool_use", id: `toolu_ah_${step}_${Math.random().toString(36).slice(2, 8)}`, name, input };
  }

  function answer(res, msg, block, stop) {
    const head = {
      id: `msg_ah_${Date.now()}`, type: "message", role: "assistant", model: msg.model ?? "fixture-model",
      content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 },
    };
    const limits = {
      "anthropic-ratelimit-unified-status": "allowed",
      "anthropic-ratelimit-unified-5h-status": "allowed",
      "anthropic-ratelimit-unified-5h-utilization": "0.01",
      "anthropic-ratelimit-unified-5h-reset": String(Math.floor(Date.now() / 1000) + 3600),
      "anthropic-ratelimit-unified-representative-claim": "five_hour",
    };
    if (!msg.stream) {
      res.writeHead(200, { "content-type": "application/json", ...limits });
      return res.end(JSON.stringify({ ...head, content: [block], stop_reason: stop, usage: { input_tokens: 10, output_tokens: 10 } }));
    }
    const start = block.type === "tool_use" ? { ...block, input: {} } : { type: "text", text: "" };
    const delta = block.type === "tool_use"
      ? { type: "input_json_delta", partial_json: JSON.stringify(block.input) }
      : { type: "text_delta", text: block.text };
    res.writeHead(200, { "content-type": "text/event-stream", ...limits });
    res.end(sse([
      ["message_start", { type: "message_start", message: head }],
      ["content_block_start", { type: "content_block_start", index: 0, content_block: start }],
      ["content_block_delta", { type: "content_block_delta", index: 0, delta }],
      ["content_block_stop", { type: "content_block_stop", index: 0 }],
      ["message_delta", { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 10 } }],
      ["message_stop", { type: "message_stop" }],
    ]));
  }

  return new Promise((ok, bad) => {
    server.once("error", bad);
    server.listen(port, host, () => ok({ calls, close: () => new Promise((r) => server.close(() => r())) }));
  });
}
