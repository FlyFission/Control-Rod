import { afterEach, expect, test, vi } from "vitest";
import { chatGPTPlan, planModels } from "../src/chat/chatgpt-plan.js";
import type { Message } from "../src/chat/local.js";
import { claudePlan } from "../src/chat/claude-plan.js";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const grant = async () => "test-grant";
const messages: Message[] = [
  { role: "system", content: "Policy" },
  { role: "user", content: "Hello" },
];
const response = (body: string) => new Response(body, { headers: { "content-type": "text/event-stream" } });
const delta = 'data: {"type":"response.output_text.delta","delta":"A"}\n\n';
const terminal =
  'data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"A"}]}]}}\n\n';
const signal = new AbortController().signal;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
test("ChatGPT lists visible models and streams with the grant, no store, tools, key, or redirects", async () => {
  vi.stubEnv("OPENAI_API_KEY", "ambient");
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        models: [
          { slug: "first", display_name: "First", visibility: "list" },
          { slug: "private", visibility: "hidden" },
        ],
      }),
    )
    .mockResolvedValueOnce(response(delta + terminal));
  vi.stubGlobal("fetch", fetcher);
  expect(await planModels(grant)).toEqual([{ slug: "first", display_name: "First" }]);
  expect(await collect(chatGPTPlan(grant, "first")("codex", messages, signal))).toEqual(["A"]);
  const [url, opts] = fetcher.mock.calls[1]!;
  expect(url).toBe("https://api.openai.com/v1/responses");
  expect(opts.redirect).toBe("error");
  expect(opts.headers.Authorization).toBe("Bearer test-grant");
  expect(JSON.parse(opts.body)).toEqual({
    instructions: "Policy",
    model: "first",
    input: messages.slice(1),
    stream: true,
    store: false,
  });
});
test.each([
  delta,
  delta + 'data: {"type":"error","message":"private"}\n\n',
  delta + 'data: {"type":"response.output_item.added","item":{"type":"function_call"}}\n\n' + terminal,
  delta + terminal.replace('"text":"A"', '"text":"B"'),
])("invalid ChatGPT stream fails without retry %#", async (body) => {
  const fetcher = vi.fn().mockResolvedValue(response(body));
  vi.stubGlobal("fetch", fetcher);
  await expect(collect(chatGPTPlan(grant, "first")("codex", messages, signal))).rejects.toThrow("ChatGPT");
  expect(fetcher).toHaveBeenCalledTimes(1);
});
test("Claude bridge isolates secrets, keeps prompts out of argv and demands successful termination", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "ambient");
  const dir = mkdtempSync(join(tmpdir(), "chat-fixture-"));
  try {
    const file = join(dir, "chat-provider");
    for (const exit of [0, 1]) {
      writeFileSync(
        file,
        `#!/bin/sh
[ "$#" = 1 ] && [ "$1" = claude ] && [ -z "$ANTHROPIC_API_KEY" ] || exit 1
read -r line
case "$line" in *Hello*) ;; *) exit 1 ;; esac
echo '{"text":"A"}'
echo '{"done":true}'
exit ${exit}
`,
        { mode: 0o700 },
      );
      const run = collect(claudePlan(dir)("claude", messages, signal));
      if (exit) await expect(run).rejects.toThrow();
      else expect(await run).toEqual(["A"]);
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
async function collect(it: AsyncIterable<string>) {
  const items = [];
  for await (const s of it) items.push(s);
  return items;
}

import { selections, isEmbeddedProfile } from "../src/chat/subscriptions.js";
test("configuration refuses non-plan models, duplicate runtimes, unknown tools and absent owner", () => {
  for (const ids of [
    "",
    "agy",
    "codex,claude,claude",
    "ollama",
    "codex,opencode-go/kimi-k3,opencode-go/glm-5.3",
    "opencode-go/nonexistent",
    "opencode/kimi-k3",
  ])
    expect(() => selections(ids, "ben")).toThrow();
  expect(() => selections("codex", undefined)).toThrow();
  expect(selections("claude,codex,opencode-go/kimi-k3", "ben").providers).toEqual([
    "claude",
    "codex",
    "opencode-go/kimi-k3",
  ]);
});
test.each([
  "CONTROLROD_EXTERNAL_DATABASE",
  "CONTROLROD_DATABASE_URL",
  "CONTROLROD_DB_READER_URL",
  "CONTROLROD_DB_WRITER_URL",
])("subscription setup refuses external databases (%s)", (key) => {
  vi.stubEnv(key, "1");
  expect(isEmbeddedProfile()).toBe(false);
});
