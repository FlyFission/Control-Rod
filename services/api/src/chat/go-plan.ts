import { createHmac, randomUUID } from "node:crypto";
import type { Provider } from "./local.js";

// Deliberately narrow intersection of the Go catalog and native Chat
// Completions IDs. No aliases or requests to the pay-as-you-go endpoint.
// https://opencode.ai/docs/console/go/ and /docs/console/harnesses/
const endpoint = "https://opencode.ai/inference/go/openai/v1/chat/completions";
const models = new Set(
  [
    "kimi-k3",
    "kimi-k3.1-pro",
    "glm-5.3",
    "glm-5.3-flash",
    "minimax-m3",
    "minimax-m3.1-flash",
    "qwen3.8-max",
    "hy4",
    "deepseek-v4-pro",
    "deepseek-v4.1-flash",
  ].map((id) => "opencode-go/" + id),
);

export function isGoModel(id: string) {
  return models.has(id);
}

function unavailable(): never {
  throw new Error("OpenCode Go unavailable");
}

// The OpenCode Go API requests a stable session per conversation. Never
// transmit a raw thread identifier, and do not share a session across keys.
export function goPlan(key: string): Provider {
  return async function* (model, messages, signal, threadId) {
    if (!isGoModel(model) || !key || key.length > 4096 || /[^!-~]/.test(key) || signal.aborted) unavailable();
    const name = model.slice("opencode-go/".length);
    const session = createHmac("sha256", key)
      .update("control-rod/chat/" + (threadId || randomUUID()))
      .digest("hex");
    try {
      const body = JSON.stringify({
        model: name,
        stream: true,
        max_tokens: 4096,
        messages: messages.map(({ role, content }) => {
          if (
            !["user", "assistant", "system"].includes(role) ||
            typeof content !== "string" ||
            !content.trim() ||
            /[\p{Cs}\u0000]/u.test(content)
          )
            unavailable();
          return { role, content };
        }),
      });
      if (!messages.length || messages.length > 14 || Buffer.byteLength(body) > 524288) unavailable();
      const response = await fetch(endpoint, {
        method: "POST",
        redirect: "error",
        signal,
        body,
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          authorization: "Bearer " + key,
          "user-agent": "Control-Rod/1.0",
          "x-opencode-session": session,
        },
      });
      if (
        response.status !== 200 ||
        response.redirected ||
        !response.body ||
        response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "text/event-stream"
      ) {
        await response.body?.cancel();
        unavailable();
      }
      let stopped = false,
        done = false,
        nonempty = false,
        length = 0;
      for await (const data of events(response.body, signal)) {
        signal.throwIfAborted();
        if (done) unavailable();
        if (data === "[DONE]") {
          if (!stopped || !nonempty) unavailable();
          done = true;
          continue;
        }
        const chunk = JSON.parse(data);
        if (chunk.error != null || (chunk.model != null && chunk.model !== name) || !Array.isArray(chunk.choices))
          unavailable();
        // Some compatible streams send usage as a final empty choices array.
        if (stopped && chunk.choices.length === 0 && chunk.usage) continue;
        if (stopped || chunk.choices.length !== 1) unavailable();
        const { index, delta, finish_reason } = chunk.choices[0];
        if (
          index !== 0 ||
          !delta ||
          typeof delta !== "object" ||
          Array.isArray(delta) ||
          (delta.role != null && delta.role !== "assistant") ||
          delta.tool_calls != null ||
          delta.function_call != null ||
          delta.refusal != null ||
          (finish_reason != null && finish_reason !== "stop")
        )
          unavailable();
        stopped = finish_reason === "stop";
        const text = delta.content;
        if (text == null || text === "") continue;
        if (typeof text !== "string" || /[\p{Cs}\u0000]/u.test(text) || (length += text.length) > 65536)
          unavailable();
        nonempty ||= !!text.trim();
        yield text;
      }
      if (signal.aborted || !done) unavailable();
    } catch {
      // Fetch, parse, and provider errors may include the key or private text.
      unavailable();
    }
  };
}

// Chat Completions uses one data field per event. Require complete frames,
// including the final blank line, and bound even comments and reasoning.
async function* events(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let total = 0,
    pending = "",
    data: string | undefined;
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      if ((total += value.byteLength) > 4194304) unavailable();
      pending += decoder.decode(value, { stream: true });
      let end;
      while ((end = pending.indexOf("\n")) !== -1) {
        if (end > 262144) unavailable();
        const line = pending.slice(0, end).replace(/\r$/, "");
        pending = pending.slice(end + 1);
        if (line.startsWith(":")) continue;
        if (!line) {
          if (data !== undefined) yield data;
          data = undefined;
        } else {
          if (data !== undefined || !line.startsWith("data:")) unavailable();
          data = line.slice(5).trim();
        }
      }
      if (pending.length > 262144) unavailable();
    }
    if (decoder.decode() || pending || data !== undefined) unavailable();
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}
