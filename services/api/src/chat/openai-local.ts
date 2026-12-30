import { request, type IncomingMessage } from "node:http";
import { ChatFailure, MAX_ANSWER_TOKENS, noModel, serverDown, TOO_LONG, type Provider } from "./local.js";

/**
 * A local model server that speaks the OpenAI chat format (oMLX, LM Studio, llama.cpp, vLLM and
 * others), for people who do not run Ollama. The address must name this computer itself, so a
 * question can never be sent to another machine by a wrong setting.
 */
export function localServer(address: string): { port: number; path: string } {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    throw new Error(`CONTROLROD_CHAT_LOCAL_URL is not an address: use one like http://127.0.0.1:8000`);
  }
  const path = url.pathname.replace(/\/+$/, "").replace(/\/v1$/, "");
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || url.username || url.password || url.search || url.hash)
    throw new Error("CONTROLROD_CHAT_LOCAL_URL must be an http address on this computer, like http://127.0.0.1:8000");
  return { port: Number(url.port || 80), path };
}

/** Longest single event, and longest answer to the model list. */
const MAX_FRAME = 262_144;

async function text(response: IncomingMessage): Promise<string> {
  let out = "";
  for await (const chunk of response.setEncoding("utf8")) {
    out += chunk;
    if (out.length > MAX_FRAME) throw new Error("oversized response");
  }
  return out;
}

export function openAiLocal(address: string): Provider {
  const { port, path } = localServer(address);
  return async function* (model, messages, signal) {
    // A direct socket to 127.0.0.1, so a proxy setting can never carry the question elsewhere.
    const call = (method: string, route: string, body?: object) =>
      new Promise<IncomingMessage>((resolve, reject) => {
        const req = request(
          { hostname: "127.0.0.1", port, path: `${path}/v1/${route}`, method, agent: false, signal, headers: { "Content-Type": "application/json" } },
          (response) => {
            if (response.statusCode === 200) return resolve(response);
            response.destroy();
            reject(new Error("Local model unavailable"));
          },
        );
        req.on("error", (error) => reject(serverDown(error)));
        req.end(body && JSON.stringify(body));
      });
    // Some servers answer an unknown name with whichever model is loaded. Require the one that was chosen.
    const listed = JSON.parse(await text(await call("GET", "models"))) as { data?: { id?: unknown }[] };
    if (!listed.data?.some((m) => m.id === model)) throw new ChatFailure(noModel(model));
    const response = await call("POST", "chat/completions", {
      model,
      messages: messages.map(({ role, content, images }) => ({
        role,
        content: images?.length
          ? [
              ...images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.type};base64,${i.data}` } })),
              { type: "text", text: content },
            ]
          : content,
      })),
      stream: true,
      max_tokens: MAX_ANSWER_TOKENS,
      // Answer at once, as the Ollama path does. Servers whose model has no thinking mode ignore it.
      chat_template_kwargs: { enable_thinking: false },
    });
    let pending = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for await (const chunk of response) {
      pending += decoder.decode(chunk as Buffer, { stream: true });
      if (pending.length > MAX_FRAME) throw new Error("oversized frame");
      let end;
      while ((end = pending.indexOf("\n")) >= 0) {
        const line = pending.slice(0, end).trim();
        pending = pending.slice(end + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") throw new Error("interrupted stream");
        const event = JSON.parse(data) as {
          error?: unknown;
          choices?: { delta?: { content?: unknown; tool_calls?: unknown[] }; finish_reason?: string | null }[];
        };
        const choice = event.choices?.[0];
        if (event.error || choice?.delta?.tool_calls?.length) throw new Error("invalid provider response");
        if (typeof choice?.delta?.content === "string" && choice.delta.content) yield choice.delta.content;
        if (choice?.finish_reason === "stop") return;
        if (choice?.finish_reason === "length") throw new ChatFailure(TOO_LONG);
        if (choice?.finish_reason) throw new Error("invalid provider response");
      }
    }
    throw new Error("interrupted stream");
  };
}
