import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { markOf } from "../lib/agentMarks.js";
import { runtimeName } from "../lib/runtimeName.js";
import { AGENT_NAMES } from "./card-terminal-model.js";
import { GENERIC_RUNTIMES, READERS, readersFor } from "./run-readers/index.js";
import { SERVER_LINE_LIMIT, transcript } from "./run-transcript-model.js";

const j = (v: unknown) => JSON.stringify(v);
const kinds = (lines: string[], provider?: string) => transcript(lines, provider).map((e) => e.kind);

describe("the reader registry matches the daemon's adapters", () => {
  const dir = resolve(__dirname, "../../../../daemon/internal/runner");
  const adapters = readdirSync(dir)
    .map((f) => /^adapter_([a-z0-9]+)\.go$/.exec(f)?.[1])
    .filter((id): id is string => id !== undefined && id !== "test"); // adapter_test.go is the Go test file, not an adapter

  it("finds the adapters", () => {
    expect(adapters.length).toBeGreaterThanOrEqual(8);
  });
  it("gives every adapter a reader, or a written reason to use the generic one", () => {
    const missing = adapters.filter((id) => !(id in READERS) && !(id in GENERIC_RUNTIMES));
    expect(missing, `add a reader in run-readers/ (or a reason in GENERIC_RUNTIMES) for: ${missing.join(", ")}`).toEqual([]);
  });
  it("has no reader or reason for an adapter that is gone, and none for both", () => {
    for (const id of [...Object.keys(READERS), ...Object.keys(GENERIC_RUNTIMES)]) expect(adapters, id).toContain(id);
    for (const id of Object.keys(GENERIC_RUNTIMES)) expect(READERS[id]).toBeUndefined();
    for (const [id, reader] of Object.entries(READERS)) expect(reader.runtime).toBe(id);
    for (const why of Object.values(GENERIC_RUNTIMES)) expect(why.length).toBeGreaterThan(10);
  });
  it("tries the runtime's own reader first, and the generic one last", () => {
    expect(readersFor("grok")[0]).toBe(READERS["grok"]);
    expect(readersFor("fake")[0]).not.toBe(READERS["fake"]);
    expect(readersFor(undefined).at(-1)?.runtime).toBe("generic");
    expect(readersFor("nothing-yet").at(-1)?.runtime).toBe("generic");
  });
});

describe("Grok", () => {
  const lines = [
    j({ grok_bridge: "init", model: "grok-4" }),
    j({ grok_bridge: "message", text: "Looking at the repo." }),
    j({ grok_bridge: "tool", state: "start", id: "t1", name: "Bash", input: { command: "ls -la" } }),
    j({ grok_bridge: "tool", state: "done", id: "t1", name: "Bash", text: "a.txt" }),
    j({ grok_bridge: "tool", state: "start", id: "t2", name: "Read", input: { file_path: "/w/x" } }),
    j({ grok_bridge: "tool", state: "error", id: "t2", name: "Read", text: "no such file" }),
    j({ grok_bridge: "result", ok: true, usage: { input_tokens: 10, output_tokens: 5, cache_read_tokens: 2 } }),
  ];
  it("reads its bridge lines in full", () => {
    const e = transcript(lines, "grok");
    expect(e.map((x) => x.kind)).toEqual(["notice", "text", "tool_call", "tool_result", "tool_call", "tool_result", "usage"]);
    expect(e[0]!.text).toBe("Started (grok-4)");
    expect(e[2]).toMatchObject({ title: "Bash", text: "ls -la", answered: true });
    expect(e[3]).toMatchObject({ ok: true, tool: "Bash", text: "a.txt" });
    expect(e[5]).toMatchObject({ ok: false, text: "no such file" });
    expect(e[6]!.text).toBe("Finished · in all, 10 input and 5 output tokens (2 cached)");
  });
  it("reads them without being told the runtime", () => {
    expect(kinds(lines)).toEqual(kinds(lines, "grok"));
  });
  it("shows a failed or unfinished result as an error before the closing line", () => {
    expect(transcript([j({ grok_bridge: "result", ok: false, reason: "out of credit" })], "grok").map((x) => [x.kind, x.text])).toEqual([
      ["error", "out of credit"],
      ["usage", "Failed"],
    ]);
    expect(transcript([j({ grok_bridge: "result" })])[0]).toMatchObject({ kind: "error", text: "Grok stopped before finishing" });
  });
  it("leaves a bridge kind it does not know to the generic reader", () => {
    const [e] = transcript([j({ grok_bridge: "heartbeat", n: 3 })], "grok");
    expect(e!.kind).toBe("unknown");
  });
});

describe("omp", () => {
  const lines = [
    j({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Inspecting workspace." }], usage: { input: 120, output: 45, cacheRead: 30 } } }),
    j({ type: "tool_execution_start", toolCallId: "call_42", toolName: "read", args: { path: "/w/inputs/BRIEF.md" } }),
    j({ type: "tool_execution_end", toolCallId: "call_42", toolName: "read", isError: false, result: "ok" }),
    j({ type: "tool_execution_end", toolCallId: "call_43", toolName: "bash", isError: true, result: "permission denied" }),
    j({ type: "turn_end", isError: false, usage: { input: 200, output: 80 } }),
    j({ type: "turn_end", isError: true, error: "budget exceeded" }),
    j({ type: "error", message: "transport closed" }),
  ];
  it("reads the daemon's own fixtures", () => {
    const e = transcript(lines, "omp");
    expect(e.map((x) => x.kind)).toEqual(["text", "usage", "tool_call", "tool_result", "tool_result", "usage", "error", "error"]);
    expect(e[0]!.text).toBe("Inspecting workspace.");
    expect(e[1]!.text).toBe("Turn finished · 120 input and 45 output tokens (30 cached)");
    expect(e[2]).toMatchObject({ title: "Read /w/inputs/BRIEF.md", callId: "call_42", answered: true });
    expect(e[3]).toMatchObject({ ok: true, tool: "Read", text: "ok" });
    expect(e[4]).toMatchObject({ ok: false, text: "permission denied", orphan: true });
    expect(e[6]).toMatchObject({ kind: "error", text: "budget exceeded" });
    expect(e[7]).toMatchObject({ kind: "error", text: "transport closed" });
  });
  it("takes the other spellings the daemon takes", () => {
    const e = transcript([j({ type: "tool_execution_start", call_id: "c", tool: "grep", input: { pattern: "x" } }), j({ type: "tool_execution_end", call_id: "c", is_error: true, error: { message: "bad" } })], "omp");
    expect(e[0]).toMatchObject({ kind: "tool_call", callId: "c", title: "grep" });
    expect(e[1]).toMatchObject({ kind: "tool_result", ok: false, text: "bad", tool: "grep" });
  });
  it("reads an omp error with an error field, which Codex's reader would read as just an error", () => {
    expect(transcript([j({ type: "error", error: { message: "rate limited" } })], "omp")[0]!.text).toBe("rate limited");
  });
  it("leaves a tool-result message to the tool_execution_end that shows it", () => {
    expect(transcript([j({ type: "message_end", message: { role: "toolResult", content: "x" } })], "omp")[0]!.kind).toBe("unknown");
  });
});

describe("opencode", () => {
  it("reads Claude-shaped and Codex-shaped lines, as the daemon's shared normaliser does", () => {
    const lines = [
      j({ type: "assistant", message: { content: [{ type: "text", text: "Hi" }] } }),
      j({ type: "item.completed", item: { id: "i1", type: "agent_message", text: "Done" } }),
    ];
    expect(kinds(lines, "opencode")).toEqual(["text", "text"]);
  });
  it("leaves anything else to the generic reader", () => {
    expect(kinds([j({ part: { kind: "step" } })], "opencode")).toEqual(["unknown"]);
  });
  it("salvages a cut Codex line", () => {
    const cut = `{"type":"item.completed","item":{"id":"i9","type":"agent_message","text":"${"y".repeat(SERVER_LINE_LIMIT)}`.slice(0, SERVER_LINE_LIMIT);
    expect(transcript([cut], "opencode")[0]).toMatchObject({ kind: "text", clipped: true, cutAt: "256 KB" });
    // A log saved before the limit rose was cut at 4,000 characters, and reads the same way.
    expect(transcript([cut.slice(0, 4000)], "opencode")[0]).toMatchObject({ kind: "text", clipped: true, cutAt: "4,000 characters" });
  });
});

describe("a runtime with no reader of its own", () => {
  it("fake and practice lines are read by the sniffed readers or kept as plain text", () => {
    expect(kinds([j({ type: "assistant", message: { content: [{ type: "text", text: "x" }] } }), "plain status line"], "fake")).toEqual(["text", "raw"]);
    expect(kinds(["practice: step 1 of 3"], "practice")).toEqual(["raw"]);
  });
});

describe("the generic reader", () => {
  it("marks what it guessed, and keeps the line's JSON", () => {
    const e = transcript([j({ kind: "say", text: "Hello" })], "newcli");
    expect(e[0]).toMatchObject({ kind: "text", text: "Hello", guessed: true });
    expect(JSON.parse(e[0]!.raw!)).toEqual({ kind: "say", text: "Hello" });
  });
  it("reads an error field, a tool name beside an input, and an error-typed message", () => {
    const [a, b, c] = transcript([j({ error: { message: "boom" } }), j({ toolName: "fetch", callId: "c1", args: { url: "u" } }), j({ level: "error", message: "bad" })], "newcli");
    expect(a).toMatchObject({ kind: "error", text: "boom", guessed: true });
    expect(b).toMatchObject({ kind: "tool_call", callId: "c1", title: "fetch", guessed: true });
    expect(c).toMatchObject({ kind: "error", text: "bad" });
  });
  it("makes no guess from nothing: one unknown entry, not marked guessed", () => {
    const [e] = transcript([j({ n: 1 })], "newcli");
    expect(e).toMatchObject({ kind: "unknown" });
    expect(e!.guessed).toBeUndefined();
  });
  it("never marks the output of a real reader as guessed", () => {
    expect(transcript([j({ type: "assistant", message: { content: [{ type: "text", text: "x" }] } })], "claude")[0]!.guessed).toBeUndefined();
  });
});

describe("a CLI added later", () => {
  it("is named by its id and takes no colour until it is registered", () => {
    expect(runtimeName("newcli")).toBe("newcli");
    expect(AGENT_NAMES["newcli"] ?? "newcli").toBe("newcli");
    expect(markOf("newcli")).toBeUndefined();
  });
  it("every seated agent CLI has a name and a reader or a reason", () => {
    for (const id of Object.keys(READERS)) expect(AGENT_NAMES[id], id).toBeTruthy();
  });
});

describe("Condensed has no vendor-specific code", () => {
  const VENDOR = /claude|codex|\bagy\b|antigravity|grok|opencode|\bomp\b|oh my pi/i;
  const src = (rel: string) => readFileSync(resolve(__dirname, rel), "utf8").split("\n");
  const between = (lines: string[], from: RegExp, to: RegExp) => {
    const a = lines.findIndex((l) => from.test(l));
    const b = lines.findIndex((l, i) => i > a && to.test(l));
    expect(a, String(from)).toBeGreaterThanOrEqual(0);
    return lines.slice(a, b + 1).join("\n");
  };
  it("reads the same normalised events for every CLI: the story, its line, the hook and the body", () => {
    expect(between(src("../features/case/story.ts"), /^export function story\(/, /^}/)).not.toMatch(VENDOR);
    expect(src("../features/case/StoryLine.tsx").join("\n")).not.toMatch(VENDOR);
    expect(between(src("./run-tail.ts"), /^export function useRunEvents\(/, /^}/)).not.toMatch(VENDOR);
    expect(between(src("./CardTerminalRun.tsx"), /^function CondensedBody\(/, /^}/)).not.toMatch(VENDOR);
  });
});
