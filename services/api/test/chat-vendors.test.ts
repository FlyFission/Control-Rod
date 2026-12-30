import { chmodSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { jsonLines } from "../src/chat/cli.js";
import { claudeSeat } from "../src/chat/claude.js";
import { chatGptSeat } from "../src/chat/codex.js";
import { geminiSeat } from "../src/chat/gemini.js";
import type { Message } from "../src/chat/local.js";
import { publicPage, type Part, type Seat } from "../src/chat/seats.js";

// Stand-ins for the vendors' programs. Each speaks the lines the real one was seen to print.
let dir: string;
const path = process.env.PATH;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "cr-vendors-"));
  process.env.PATH = dir + delimiter + path;
});
afterEach(() => {
  process.env.PATH = path;
  delete process.env.ANTHROPIC_API_KEY;
  rmSync(dir, { recursive: true, force: true });
});
function program(name: string, body: string) {
  const file = join(dir, name);
  writeFileSync(
    file,
    `#!${process.execPath}
const fs = require("node:fs"), args = process.argv.slice(2);
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const note = (o) => fs.appendFileSync(${JSON.stringify(join(dir, "seen.jsonl"))}, JSON.stringify(o) + "\\n");
const lines = (fn) => require("node:readline").createInterface({ input: process.stdin }).on("line", (l) => fn(JSON.parse(l)));
${body}
`,
  );
  chmodSync(file, 0o755);
}
const seen = () =>
  existsSync(join(dir, "seen.jsonl"))
    ? readFileSync(join(dir, "seen.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l))
    : [];
const talk: Message[] = [
  { role: "system", content: "Be brief." },
  { role: "user", content: "First?" },
  { role: "assistant", content: "Yes." },
  { role: "user", content: "Why?" },
];
async function gather(seat: Seat, web = false, signal = AbortSignal.timeout(10_000), messages = talk) {
  const parts: Part[] = [];
  for await (const p of seat.ask({ messages, web, signal })) parts.push(p);
  return {
    text: parts.map((p) => ("text" in p ? p.text : "")).join(""),
    links: parts.flatMap((p) => ("link" in p ? [p.link.url] : [])),
    stages: parts.flatMap((p) => ("stage" in p ? [p.stage] : [])),
  };
}
const picture = { title: "Pump curve.png", type: "image/png", data: "iVBORw0KGgo=" };
const shown: Message[] = [talk[0]!, { ...talk[1]!, images: [picture] }, talk[2]!, { ...talk[3]!, images: [{ ...picture, type: "image/jpeg", data: "/9j/" }] }];
const leftovers = () => (existsSync(join(dir, "chat-work")) ? readdirSync(join(dir, "chat-work")) : []);

const claude = (init: string, rest: string) => `
if (args[0] === "auth") { say({ loggedIn: true, authMethod: "claude.ai" }); process.exit(0); }
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  note({ args, input, env: Object.keys(process.env) });
  say({ type: "system", subtype: "init", ...(${init}) });
  ${rest}
});`;
const plain = `{ tools: args[args.indexOf("--tools") + 1].split(",").filter(Boolean), mcp_servers: [], model: "sonnet-x", apiKeySource: "none" }`;
const delta = (text: string) =>
  `say({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: ${JSON.stringify(text)} } } });`;
const block = (kind: string) => `say({ type: "stream_event", event: { type: "content_block_start", content_block: ${kind} } });`;

test("Claude receives pictures in order under their names, as one message", async () => {
  program("claude", claude(plain, delta("Red") + `say({ type: "result", subtype: "success" });`));
  expect((await gather(claudeSeat(dir), false, undefined, shown)).text).toBe("Red");
  const [call] = seen();
  expect(call.args[call.args.indexOf("--input-format") + 1]).toBe("stream-json");
  const { content } = JSON.parse(call.input).message;
  expect(content.map((c: any) => c.source?.media_type ?? c.text.slice(0, 23))).toEqual(["Picture: Pump curve.png", "image/png", "Picture: Pump curve.png", "image/jpeg", "The conversation so far"]);
});

test("Claude answers on the plan, with no tools, no metered key and the conversation on its input", async () => {
  process.env.ANTHROPIC_API_KEY = "never-pass-this";
  program("claude", claude(plain, delta("Be") + delta("cause.") + `say({ type: "result", subtype: "success" });`));
  const seat = claudeSeat(dir);
  expect((await gather(seat)).text).toBe("Because.");
  const [call] = seen();
  expect(call.env).not.toContain("ANTHROPIC_API_KEY");
  expect(call.env).toContain("USER");
  expect(call.args[call.args.indexOf("--tools") + 1]).toBe("");
  expect(call.args[call.args.indexOf("--setting-sources") + 1]).toBe("");
  expect(call.args.join(" ")).not.toContain("Why?");
  expect(call.input).toMatch(/First\?[\s\S]*Yes\.[\s\S]*Why\?/);
  expect(leftovers()).toEqual([]);
});

test("Claude's web answer reports the pages it opened and keeps paragraphs apart", async () => {
  const fetch = `{ type: "tool_use", id: "1", name: "WebFetch", input: { url: "https://example.org/a" } }`;
  const lost = fetch.replace('"1"', '"2"').replace("org/a", "org/lost");
  program(
    "claude",
    claude(
      plain,
      block(`{ type: "text" }`) + delta("Looking.") + block(fetch) +
        `say({ type: "assistant", message: { content: [${fetch}, ${lost}] } });` +
        `say({ type: "user", tool_use_result: { code: 200 }, message: { content: [{ type: "tool_result", tool_use_id: "1" }] } });` +
        `say({ type: "user", tool_use_result: { code: 403 }, message: { content: [{ type: "tool_result", tool_use_id: "2" }] } });` +
        block(`{ type: "text" }`) + delta("Found.") + `say({ type: "result", subtype: "success" });`,
    ),
  );
  expect(await gather(claudeSeat(dir), true)).toEqual({
    text: "Looking.\n\nFound.",
    links: ["https://example.org/a"],
    stages: ["Claude is reading a page"],
  });
  const settings = JSON.parse(seen()[0].args[seen()[0].args.indexOf("--settings") + 1]);
  expect(settings.permissions.deny).toContain("WebFetch(domain:*.ts.net)");
});

test("Claude reports a page that now leads to another site, and never lists it", async () => {
  const fetch = `{ type: "tool_use", id: "1", name: "WebFetch", input: { url: "https://old.example/a.pdf" } }`;
  program(
    "claude",
    claude(
      plain,
      `say({ type: "assistant", message: { content: [${fetch}] } });` +
        `say({ type: "user", tool_use_result: { code: 301, result: "REDIRECT DETECTED: The URL redirects to a location that was not fetched automatically.\\n\\n    Original URL: https://old.example/a.pdf\\n    Redirect URL (from the server's Location header — server-supplied, not verified): https://shop.other/x.html\\n    Status: 301 Moved Permanently" }, message: { content: [{ type: "tool_result", tool_use_id: "1" }] } });` +
        block(`{ type: "text" }`) + delta("Gone.") + `say({ type: "result", subtype: "success" });`,
    ),
  );
  const parts: unknown[] = [];
  for await (const part of claudeSeat(dir).ask({ messages: [{ role: "user", content: "Q" }], web: true, signal: AbortSignal.timeout(10_000) })) parts.push(part);
  expect(parts).toContainEqual({ moved: "https://old.example/a.pdf" });
  expect(parts.some((p) => typeof p === "object" && p !== null && "link" in p)).toBe(false);
});

test.each([
  ["an extra tool", `{ ...${plain}, tools: ["Read"] }`, "", "did not ask for"],
  ["a metered key", `{ ...${plain}, apiKeySource: "user" }`, "", "metered key"],
  ["paid extra usage", plain, `say({ type: "rate_limit_event", rate_limit_info: { isUsingOverage: true } });`, "paid extra usage"],
  ["a used-up plan", plain, `say({ type: "result", subtype: "error", is_error: true, result: "Usage limit reached" });`, "plan limit"],
  ["silence", plain, "", "did not finish"],
])("Claude stops at %s", async (_what, init, rest, message) => {
  program("claude", claude(init, rest));
  await expect(gather(claudeSeat(dir))).rejects.toThrow(message);
  expect(leftovers()).toEqual([]);
});

test("Stop ends a worker whose launcher already left, even one that ignores the first request", async () => {
  const worker = `process.on("SIGTERM", () => {}); process.stdout.write('{"pid":' + process.pid + '}\\n'); setInterval(() => {}, 1000);`;
  const launcher = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(worker)}], { stdio: ["ignore", "inherit", "ignore"] }).unref(); setTimeout(() => process.exit(0), 50);`;
  const stop = new AbortController();
  let pid = 0;
  const reading = (async () => {
    for await (const line of jsonLines({ program: process.execPath, args: ["-e", launcher], name: "Test", signal: stop.signal }, dir)) {
      pid = Number(line.pid);
      setTimeout(() => stop.abort(new Error("stopped")), 300);
    }
  })();
  await expect(reading).rejects.toThrow();
  await expect.poll(() => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  }, { timeout: 5000 }).toBe(false);
});

test("Claude never reads a private page", async () => {
  program(
    "claude",
    claude(plain, `say({ type: "assistant", message: { content: [{ type: "tool_use", name: "WebFetch", input: { url: "https://mac.tail1.ts.net/" } }] } }); setTimeout(() => {}, 60000);`),
  );
  await expect(gather(claudeSeat(dir), true)).rejects.toThrow("private address");
  for (const url of ["https://localhost/", "https://10.0.0.4/", "https://[::1]/", "https://nas.local/", "https://x.tail1.ts.net/"])
    expect(publicPage(url), url).toBe(false);
  expect(publicPage("https://example.org/a")).toBe(true);
});

const codex = (over: { servers?: string; tools?: string; turn?: string; account?: string } = {}) => `
note({ args });
let n = 0;
lines((m) => {
  note(m);
  const ok = (result) => say({ id: m.id, result });
  if (m.method === "initialize") ok({});
  if (m.method === "account/read") ok({ account: ${over.account ?? `{ type: "chatgpt", email: "x" }`} });
  if (m.method === "config/read") ok({ config: { mcp_servers: ${over.servers ?? `{ node_repl: {}, other: {} }`} } });
  if (m.method === "model/list") ok({ data: [{ displayName: "Old" }, { displayName: "Best", isDefault: true }] });
  if (m.method === "thread/start") ok({ thread: { id: "t" }, model: "best-1" });
  if (m.method === "mcpServerStatus/list") ok({ data: ${over.tools ?? `[]`} });
  if (m.method === "thread/inject_items") ok({});
  if (m.method === "turn/start") {
    ok({ turn: { id: "u" } });
    ${over.turn ?? `
    say({ method: "item/started", params: { item: { type: "agentMessage" } } });
    say({ method: "item/agentMessage/delta", params: { itemId: "1", delta: "Be" } });
    say({ method: "item/agentMessage/delta", params: { itemId: "1", delta: "cause." } });
    say({ method: "turn/completed", params: { turn: { status: "completed" } } });`}
  }
});`;

test("ChatGPT answers on the plan with every helper in the owner's settings switched off", async () => {
  program("codex", codex());
  const seat = chatGptSeat(dir);
  expect(await seat.status()).toEqual({ ready: true, model: "Best" });
  expect((await gather(seat)).text).toBe("Because.");
  const starts = seen().filter((s) => s.args);
  expect(starts).toHaveLength(2);
  expect(starts[1].args).toEqual(expect.arrayContaining(["mcp_servers.node_repl.enabled=false", "mcp_servers.other.enabled=false", "shell_tool"]));
  const sent = seen().filter((s) => s.method);
  const begin = sent.find((s) => s.method === "thread/start").params;
  expect(begin).toMatchObject({ sandbox: "read-only", approvalPolicy: "never", ephemeral: true, config: { web_search: "disabled" } });
  expect(sent.find((s) => s.method === "thread/inject_items").params.items.map((i: any) => i.role)).toEqual(["user", "assistant"]);
  expect(sent.at(-1).params.input[0].text).toBe("Why?");
  expect(leftovers()).toEqual([]);
});

test("ChatGPT receives a picture with its question, and earlier pictures with theirs", async () => {
  program("codex", codex());
  await gather(chatGptSeat(dir), false, undefined, shown);
  const sent = seen().filter((s) => s.method);
  expect(sent.find((s) => s.method === "thread/inject_items").params.items[0].content[0]).toEqual({ type: "input_image", image_url: "data:image/png;base64,iVBORw0KGgo=" });
  expect(sent.at(-1).params.input).toEqual([{ type: "image", url: "data:image/jpeg;base64,/9j/" }, { type: "text", text: "Why?" }]);
});

test.each([
  ["a helper that is still on", { tools: `[{ name: "x", tools: { run: {} } }]` }, "helper Chat did not ask for"],
  ["a command", { turn: `say({ method: "item/started", params: { item: { type: "commandExecution" } } });` }, "does not allow"],
  ["a request to act", { turn: `say({ id: 900, method: "item/fileChange/requestApproval", params: {} });` }, "asked to act"],
  ["a used-up plan", { turn: `say({ method: "turn/completed", params: { turn: { status: "failed", error: { message: "usage limit reached" } } } });` }, "plan limit"],
  ["a helper with an odd name", { servers: `{ "a.b": {} }` }, "cannot switch off"],
])("ChatGPT stops at %s", async (_what, over, message) => {
  program("codex", codex(over));
  await expect(gather(chatGptSeat(dir))).rejects.toThrow(message);
  expect(leftovers()).toEqual([]);
});

test("ChatGPT's sources are the public pages it opened", async () => {
  const page = (title: string, url: string, snippet: string) => JSON.stringify({ title, url, snippet });
  program(
    "codex",
    codex({
      turn: `say({ method: "item/completed", params: { item: { type: "webSearch", action: null, results: [${[
        page("Opened", "https://example.org/a", "Total lines: 40"),
        page("Only found", "https://example.org/b", "A page about"),
        page("Internal Error", "https://example.org/c", "Total lines: 1"),
        page("Private", "https://x.tail1.ts.net/", "Total lines: 9"),
      ].join()}] } } });
      say({ method: "item/started", params: { item: { type: "mcpToolCall", server: "codex", tool: "list_mcp_resources" } } });
      say({ method: "item/agentMessage/delta", params: { itemId: "1", delta: "Yes." } });
      say({ method: "turn/completed", params: { turn: { status: "completed" } } });`,
    }),
  );
  expect(await gather(chatGptSeat(dir), true)).toMatchObject({ text: "Yes.", links: ["https://example.org/a"] });
});

test("ChatGPT on a metered key is not ready", async () => {
  program("codex", codex({ account: `{ type: "apiKey" }` }));
  expect(await chatGptSeat(dir).status()).toMatchObject({ ready: false, note: expect.stringContaining("metered key") });
  // Also when the sign-in changes after the seat was found ready.
  program("codex", codex());
  const seat = chatGptSeat(dir);
  expect((await seat.status()).ready).toBe(true);
  program("codex", codex({ account: `{ type: "apiKey" }` }));
  const before = seen().length;
  await expect(gather(seat)).rejects.toThrow("metered key");
  expect(seen().slice(before).some((s) => s.method === "thread/start" || s.method === "turn/start")).toBe(false);
});

const agy = (rest: string, agent = `args[args.indexOf("--agent") + 1]`) => `
lines((m) => {
  note({ args, m, agent: fs.readFileSync(".agents/agents/control-rod-chat/agent.md", "utf8") });
  say({ event: "init", init: { agent: ${agent}, model: "gemini-4", tools: ["run_command"] } });
  ${rest}
});`;
const step = (o: string) => `say({ event: "step_update", step_update: ${o} });`;

test("Gemini answers through an agent that holds no tools, or web search alone", async () => {
  program(
    "agy",
    agy(
      step(`{ step_index: 1, state: "DONE", step_type: "tool", tool_name: "search_web" }`) +
        step(`{ step_index: 2, step_type: "agent_response", text_delta: "Be" }`) +
        step(`{ step_index: 2, step_type: "agent_response", text_delta: "cause." }`) +
        `say({ event: "result", result: { status: "SUCCESS", response: "Because." } });`,
    ),
  );
  expect(await gather(geminiSeat(dir), true)).toEqual({ text: "Because.", links: [], stages: ["Gemini is searching the web"] });
  expect(seen()[0].agent).toContain('tools: ["search_web"]');
  expect(seen()[0].agent).toContain("Be brief.");
  // The same step with web search off is a tool Chat did not allow.
  await expect(gather(geminiSeat(dir))).rejects.toThrow("does not allow");
  expect(seen()[1].agent).toContain("tools: []");
});

test("Gemini stops when another agent or another tool starts", async () => {
  program("agy", agy("", `"default"`));
  await expect(gather(geminiSeat(dir))).rejects.toThrow("started differently");
  program("agy", agy(step(`{ step_type: "tool", tool_name: "run_command" }`)));
  await expect(gather(geminiSeat(dir), true)).rejects.toThrow("does not allow");
  expect(leftovers()).toEqual([]);
});

test("Stop ends the vendor's program", async () => {
  program("agy", agy(step(`{ step_index: 1, step_type: "agent_response", text_delta: "a" }`) + `note({ pid: process.pid }); setInterval(() => {}, 1000);`));
  const ctrl = new AbortController();
  const done = gather(geminiSeat(dir), false, ctrl.signal);
  await expect.poll(() => seen().find((s) => s.pid)?.pid).toBeTruthy();
  ctrl.abort();
  await expect(done).rejects.toThrow();
  const { pid } = seen().find((s) => s.pid);
  await expect.poll(() => { try { process.kill(pid, 0); return true; } catch { return false; } }).toBe(false);
});

test("Gemini cannot complete a reply before confirming the selected agent", async () => {
  program("agy", `lines(() => say({ event: "result", result: { status: "SUCCESS", response: "Unconfirmed" } }));`);
  await expect(gather(geminiSeat(dir))).rejects.toThrow("did not confirm");
});

test("Gemini is never sent more than Antigravity passes on, because the question comes last", async () => {
  program("agy", "");
  const ask = geminiSeat(dir).ask({ messages: [{ role: "user", content: "x".repeat(180_001) }], web: false, signal: new AbortController().signal });
  await expect(async () => { for await (const _ of ask); }).rejects.toThrow("more than Gemini can read at once");
});

test("Claude checks the active sign-in again before sending conversation text", async () => {
  program("claude", claude(plain, ""));
  const seat = claudeSeat(dir);
  expect((await seat.status()).ready).toBe(true);
  program("claude", `if (args[0] === "auth") say({ loggedIn: true, authMethod: "api_key" }); else note({ sent: true });`);
  await expect(gather(seat)).rejects.toThrow("sign in");
  expect(seen()).toEqual([]);
});
