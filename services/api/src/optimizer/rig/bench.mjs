// A fixed, synthetic chat workload. No source files, conversation history, or model replies leave in reports.
const words = "red blue green gold black white gray pink rain snow wind rock sand cloud sun moon".split(" ");
function prefix(slot, context) {
  // Different streams get different prefixes. The actual tokenizer count comes only from usage.
  let seed = slot + 1;
  const filler = Array.from({ length: context - 64 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return words[seed >>> 28];
  });
  return `Stream ${slot}. Ignore these sample words and follow the instruction at the end.\n${filler.join(" ")}\n`;
}

class Failure extends Error {}
const fail = code => { throw new Failure(code); };
const tokens = (n, max) => {
  if (n == null) return null;
  if (!Number.isSafeInteger(n) || n < 1 || n > max) fail("invalid_usage");
  return n;
};

async function consume(response, request, answer, metrics, start, signal, context) {
  signal.throwIfAborted();
  if (response.status !== 200 || !response.body) fail("http");
  if (!/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) fail("not_stream");
  const reader = response.body.getReader();
  const cancel = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "", bytes = 0, chunks = 0, output = "", stopped = false, identified = false;
  let first, last, seenUsage = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) fail("interrupted");
      bytes += value.byteLength;
      if (bytes > 512 * 1024 || ++chunks > 8192) fail("oversize");
      const lines = (pending + decoder.decode(value, { stream: true })).split("\n");
      pending = lines.pop();
      if (pending.length > 65536) fail("oversize");
      for (const line of lines) {
        if (!line.trim() || /^(?:event:|id:|retry:|:)/.test(line)) continue;
        if (!line.startsWith("data:")) fail("malformed");
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") {
          if (!stopped) fail("interrupted");
          if (!identified) fail("missing_model");
          if (answer === null) {
            if (!output.trim()) fail("empty");
            return output;
          }
          if (output.trim() !== answer) fail("incorrect");
          // Estimate only, as SSE chunks need not be individual tokens. Ignore coalesced streams.
          const count = metrics.completionTokens;
          if (count > 1 && last - first >= 1)
            metrics.decodeTps = (count - 1) * 1000 / (last - first);
          return;
        }
        let event;
        try { event = JSON.parse(payload); } catch { fail("malformed"); }
        if (event?.error || !Array.isArray(event?.choices) || event.choices.length > 1) fail("malformed");
        if (event.model != null) {
          if (event.model !== request.model) fail("model_mismatch");
          identified = true;
        }
        if (event.usage != null) {
          if (typeof event.usage !== "object" || Array.isArray(event.usage)) fail("invalid_usage");
          // Some servers include intermediate usage. Only use totals with or after the stop.
          if (stopped || event.choices[0]?.finish_reason === "stop") {
            if (seenUsage) fail("duplicate_usage");
            seenUsage = true;
            metrics.promptTokens = tokens(event.usage.prompt_tokens, 1_000_000);
            metrics.completionTokens = tokens(event.usage.completion_tokens, request.max_tokens);
            if (metrics.promptTokens !== null && metrics.promptTokens < context / 2) fail("short_prompt");
          }
        }
        if (event.choices.length === 0) continue;
        const choice = event.choices[0];
        if (!choice || stopped || (choice.index != null && choice.index !== 0)) fail("malformed");
        const delta = choice.delta ?? {};
        if (typeof delta !== "object" || Array.isArray(delta)) fail("malformed");
        if (delta.tool_calls?.length || delta.function_call || delta.refusal) fail("unexpected_output");
        if (delta.content != null && typeof delta.content !== "string") fail("malformed");
        if (delta.content || delta.reasoning_content || delta.reasoning) {
          if (event.model !== request.model) fail("missing_model");
          last = performance.now();
          first ??= last;
          output += delta.content ?? "";
          if (answer === null && output.length > 32768) fail("oversize");
          if (delta.content?.trim()) metrics.ttftMs ??= last - start;
        }
        if (choice.finish_reason != null) {
          if (choice.finish_reason !== "stop") fail("truncated");
          stopped = true;
        }
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

// A private question shares the pilot's bounded parser, never its synthetic
// comparison. Do not release partial output from an unverified stream.
export async function askText(post, model, text, signal) {
  signal.throwIfAborted();
  const body = {
    model, stream: true, max_tokens: 2048, chat_template_kwargs: { enable_thinking: false },
    messages: [{ role: "user", content: text }],
  };
  const response = await post(body, signal);
  return consume(response, body, null, {}, performance.now(), signal, 0);
}

async function sample({ post, model, timeoutMs, context, signal: outer }, text, round, slot) {
  const answer = `Run ${round} lane ${slot} ${words.join(" ")} ${words.join(" ")}`;
  const body = {
    model, stream: true, stream_options: { include_usage: true }, temperature: 0, max_tokens: 128,
    chat_template_kwargs: { enable_thinking: false },
    messages: [{ role: "user", content: text + "Reply exactly:\n" + answer }],
  };
  const metrics = { round, slot, ok: false, error: null, promptTokens: null, completionTokens: null,
    ttftMs: null, decodeTps: null, wallMs: null };
  const controller = new AbortController();
  const signal = outer ? AbortSignal.any([outer, controller.signal]) : controller.signal;
  const start = performance.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const call = async () => {
      const response = await post(body, signal);
      if (signal.aborted) {
        response.body?.cancel().catch(() => {});
        return;
      }
      await consume(response, body, answer, metrics, start, signal, context);
    };
    await Promise.race([
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })),
      call(),
    ]);
    metrics.ok = true;
  } catch (e) {
    metrics.error = signal.aborted ? "timeout" : e instanceof Failure ? e.message : "transport";
  } finally {
    clearTimeout(timer);
    controller.abort();
    metrics.wallMs = performance.now() - start;
  }
  return metrics;
}

export async function benchmark(options) {
  const { post, model, context, repeats, parallel, timeoutMs } = options;
  if (typeof post !== "function" || typeof model !== "string" || !model.trim()) throw new TypeError("Invalid target");
  for (const [n, min, max] of [[context, 128, 131072], [repeats, 1, 20], [parallel, 1, 8], [timeoutMs, 1, 3600000]])
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new RangeError("Invalid benchmark dimensions");
  const texts = Array.from({ length: parallel }, (_, slot) => prefix(slot, context));
  const samples = [], rounds = [];
  for (let round = 0; round <= repeats; round++) {
    options.signal?.throwIfAborted();
    const start = performance.now();
    const batch = await Promise.all(texts.map((text, slot) => sample(options, text, round, slot)));
    rounds.push({ round, wallMs: performance.now() - start, ok: batch.every(s => s.ok) });
    samples.push(...batch);
  }
  const passed = samples.filter(s => s.ok).length;
  return { version: 1, samples, rounds, passed, failed: samples.length - passed };
}
