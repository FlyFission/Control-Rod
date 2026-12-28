import type { Provider } from "./local.js";

// https://developers.openai.com/siwc/ — use only a plan-authorized OAuth
// grant from the interactive owner. Never inspect Codex's credential store.
type Grant = () => Promise<string>;
const api = "https://api.openai.com/v1";
function unavailable(): never {
  throw new Error("ChatGPT plan unavailable");
}
export async function planModels(grant: Grant) {
  const res = await fetch(api + "/models", {
    headers: { Authorization: "Bearer " + (await grant()) },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) unavailable();
  const { models } = (await res.json()) as { models: { visibility: string; slug: string; display_name: string }[] };
  return models
    .filter(
      (m) =>
        m.visibility === "list" &&
        typeof m.slug === "string" &&
        /^[a-zA-Z0-9._-]{1,96}$/.test(m.slug) &&
        typeof m.display_name === "string" &&
        /^[^\p{C}]{1,128}$/u.test(m.display_name),
    )
    .map(({ slug, display_name }) => ({ slug, display_name }));
}

export function chatGPTPlan(grant: Grant, model: string): Provider {
  return async function* (id, messages, signal) {
    if (id !== "codex" || messages[0]?.role !== "system") unavailable();
    signal.throwIfAborted();
    const token = await grant();
    signal.throwIfAborted();
    const res = await fetch(api + "/responses", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        instructions: messages[0].content,
        input: messages.slice(1),
        store: false,
        stream: true,
      }),
      signal,
      redirect: "error",
    });
    if (!res.ok || !res.body || !/^text\/event-stream(?:;|$)/i.test(res.headers.get("content-type") ?? "")) {
      await res.body?.cancel();
      unavailable();
    }
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let buf = "",
      text = "",
      size = 0;
    for await (const chunk of res.body) {
      signal.throwIfAborted();
      size += chunk.length;
      if (size > 4194304) unavailable();
      buf += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = buf.indexOf("\n")) !== -1) {
        signal.throwIfAborted();
        const line = buf.slice(0, end).trimEnd();
        buf = buf.slice(end + 1);
        if (!line || line.startsWith(":") || line.startsWith("event:")) continue;
        if (!line.startsWith("data:")) unavailable();
        let e;
        try {
          e = JSON.parse(line.slice(5));
        } catch {
          unavailable();
        }
        if (
          typeof e?.type !== "string" ||
          !e.type.startsWith("response.") ||
          /failed|incomplete|refusal|error|_call/.test(e.type)
        )
          unavailable();
        if (e.type.startsWith("response.output_item.") && !["message", "reasoning"].includes(e.item?.type))
          unavailable();
        if (e.type === "response.output_text.delta") {
          if (typeof e.delta !== "string" || text.length + e.delta.length > 65536) unavailable();
          text += e.delta;
          yield e.delta;
        }
        if (e.type === "response.completed") {
          if (e.response?.status !== "completed" || !Array.isArray(e.response.output)) unavailable();
          let final = "";
          for (const item of e.response.output) {
            if (item.type === "reasoning") continue;
            if (item.type !== "message" || item.role !== "assistant" || !Array.isArray(item.content)) unavailable();
            for (const part of item.content) {
              if (part.type !== "output_text" || typeof part.text !== "string") unavailable();
              final += part.text;
            }
          }
          if (!text.trim() || final !== text) unavailable();
          return;
        }
      }
    }
    unavailable();
  };
}
