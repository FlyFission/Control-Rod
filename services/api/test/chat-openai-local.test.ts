import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test } from "vitest";
import { localServer, openAiLocal } from "../src/chat/openai-local.js";

let server: Server | undefined;
afterEach(() => server?.close());

/** A stand-in for a local OpenAI-style server: lists one model, then writes the given raw chunks. */
async function serve(chunks: (string | Buffer)[], seen: unknown[] = []) {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.url === "/v1/models") return void res.end(JSON.stringify({ data: [{ id: "Qwen-27B" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ url: req.url, ...JSON.parse(body) });
      for (const c of chunks) res.write(c);
      res.end();
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
}
const event = (delta: object, finish_reason: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`;
async function answer(address: string, model = "Qwen-27B") {
  const parts: string[] = [];
  let failed: string | undefined;
  try {
    for await (const part of openAiLocal(address)(model, [{ role: "user", content: "hi" }], AbortSignal.timeout(5000))) parts.push(part);
  } catch (e) {
    failed = (e as Error).message;
  }
  return { parts, failed };
}

test("streams the answer, leaving out thinking, across split chunks and characters", async () => {
  const seen: Record<string, unknown>[] = [];
  const second = Buffer.from(event({ content: "ça va" }));
  const cut = second.indexOf(0xc3) + 1; // inside the two bytes of ç
  const address = await serve(
    [": keep-alive\n\n", event({ role: "assistant" }), event({ reasoning_content: "hmm" }), event({ content: "Hello " }), second.subarray(0, cut), second.subarray(cut), event({}, "stop"), "data: [DONE]\n\n"],
    seen,
  );
  expect(await answer(address)).toEqual({ parts: ["Hello ", "ça va"], failed: undefined });
  expect(seen).toMatchObject([{ url: "/v1/chat/completions", model: "Qwen-27B", stream: true, chat_template_kwargs: { enable_thinking: false } }]);
});

test("an answer that was cut short, broken off or tries to use a tool fails instead of looking complete", async () => {
  const address = async (...tail: string[]) => {
    server?.close();
    return serve([event({ content: "Part" }), ...tail]);
  };
  expect(await answer(await address(event({}, "length")))).toEqual({ parts: ["Part"], failed: "The answer reached its length limit. Ask it to continue." });
  expect(await answer(await address())).toEqual({ parts: ["Part"], failed: "interrupted stream" });
  expect(await answer(await address("data: [DONE]\n\n"))).toEqual({ parts: ["Part"], failed: "interrupted stream" });
  expect(await answer(await address(event({ tool_calls: [{}] })))).toEqual({ parts: ["Part"], failed: "invalid provider response" });
});

test("a model the server does not list is never asked", async () => {
  const seen: unknown[] = [];
  expect(await answer(await serve([event({ content: "x" }, "stop")], seen), "Other")).toEqual({ parts: [], failed: '"Other" is not on the model server. Choose an installed model.' });
  expect(seen).toEqual([]);
});

test("only an address on this computer is accepted", () => {
  expect(localServer("http://127.0.0.1:8002")).toEqual({ port: 8002, path: "" });
  expect(localServer("http://localhost:1234/v1/")).toEqual({ port: 1234, path: "" });
  for (const bad of ["https://127.0.0.1:8002", "http://192.168.1.5:8002", "http://127.0.0.1.evil.example:8002", "http://me:pw@127.0.0.1:8002", "http://127.0.0.1:8002?x=1", "8002"])
    expect(() => localServer(bad), bad).toThrow("CONTROLROD_CHAT_LOCAL_URL");
});

test("a picture is sent in front of the words it belongs to", async () => {
  const seen: any[] = [];
  const ask = openAiLocal(await serve([event({ content: "Red" }, "stop")], seen));
  const images = [{ title: "a.png", type: "image/png", data: "aGk=" }];
  for await (const _ of ask("Qwen-27B", [{ role: "user", content: "What is it?", images }], AbortSignal.timeout(5000)));
  expect(seen[0].messages).toEqual([{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,aGk=" } }, { type: "text", text: "What is it?" }] }]);
});
