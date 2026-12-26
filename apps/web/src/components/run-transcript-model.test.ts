import { describe, expect, it } from "vitest";
import { LEGACY_LINE_LIMIT, LINE_LIMIT_WORDS, SERVER_LINE_LIMIT, cutSize, describeTool, plainTerminal, transcript } from "./run-transcript-model.js";

/** Lines are built from the shapes in daemon/internal/runner/events_test.go and adapter_agy_test.go. */
const j = (v: unknown) => JSON.stringify(v);

describe("Claude Code stream-json", () => {
  const lines = [
    j({ type: "system", subtype: "init", model: "claude-x" }),
    j({
      type: "assistant",
      message: {
        content: [
          { type: "text", text: "Reading the brief" },
          { type: "tool_use", id: "tu_1", name: "Read", input: { file_path: "/w/inputs/BRIEF.md" } },
          { type: "tool_use", id: "tu_2", name: "Bash", input: { command: "git status && echo '" + "x".repeat(300) + "'" } },
        ],
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3 },
      },
    }),
    j({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu_1", content: "line one\nline two" }] } }),
    j({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu_2", is_error: true, content: [{ type: "text", text: "Output redirection needs approval" }] }] } }),
    j({ type: "result", subtype: "error", is_error: true, result: "boom", num_turns: 2, usage: { input_tokens: 20, output_tokens: 7 } }),
  ];
  const entries = transcript(lines);

  it("keeps the whole assistant text and each call's whole input", () => {
    expect(entries.find((e) => e.kind === "text")?.text).toBe("Reading the brief");
    const bash = entries.find((e) => e.kind === "tool_call" && e.tool === "Bash")!;
    expect(bash.text).toBe("git status && echo '" + "x".repeat(300) + "'");
    expect(entries.find((e) => e.kind === "tool_call" && e.tool === "Read")?.title).toBe("Read /w/inputs/BRIEF.md");
  });

  it("pairs results with their calls, ok and failed, in full", () => {
    const [ok, failed] = entries.filter((e) => e.kind === "tool_result");
    expect(ok).toMatchObject({ callId: "tu_1", ok: true, tool: "Read", text: "line one\nline two" });
    expect(failed).toMatchObject({ callId: "tu_2", ok: false, tool: "Bash", text: "Output redirection needs approval" });
  });

  it("shows the init, usage and the closing result as short lines", () => {
    expect(entries[0]).toMatchObject({ kind: "notice" });
    expect(entries[0]!.text).toMatch(/^Session started/);
    // Per-message token counts are not lines of the transcript; the run header carries the total.
    expect(entries.filter((e) => e.kind === "usage").map((e) => e.text)).toEqual([
      "Failed · 2 turns · in all, 20 input and 7 output tokens",
    ]);
    expect(entries.find((e) => e.kind === "error")?.text).toBe("boom");
  });

  it("reports thinking blocks and a finished result", () => {
    const e = transcript([
      j({ type: "assistant", message: { content: [{ type: "thinking", thinking: "Consider the options." }] } }),
      j({ type: "result", subtype: "success", is_error: false, result: "Done", duration_ms: 1500, total_cost_usd: 0.0123 }),
    ]);
    expect(e[0]).toMatchObject({ kind: "thinking", text: "Consider the options." });
    expect(e[1]).toMatchObject({ kind: "usage", text: "Finished · 1.5 s · $0.0123" });
  });

  it("shows the edit as a diff", () => {
    expect(describeTool("Edit", { file_path: "a.ts", old_string: "a\nb", new_string: "c" })).toEqual({ title: "Edit a.ts", body: "- a\n- b\n+ c", diff: true });
  });
});

describe("Codex exec --json", () => {
  const entries = transcript([
    j({ type: "thread.started", thread_id: "t" }),
    j({ type: "item.started", item: { id: "i1", type: "command_execution", command: "python3 calc.py --x 1", status: "in_progress" } }),
    j({ type: "item.completed", item: { id: "i1", type: "command_execution", command: "python3 calc.py --x 1", aggregated_output: "Traceback...\nboom", exit_code: 2, status: "failed" } }),
    j({ type: "item.completed", item: { id: "i2", type: "file_change", changes: [{ path: "out/report.md", kind: "add" }] } }),
    j({ type: "item.completed", item: { id: "i3", type: "agent_message", text: "Done." } }),
    j({ type: "turn.completed", usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 9 } }),
    j({ type: "turn.failed", error: { message: "rate limited" } }),
    j({ type: "error", message: "stream closed" }),
  ]);

  it("shows the whole command and the command's output", () => {
    expect(entries.find((e) => e.kind === "tool_call")).toMatchObject({ callId: "i1", text: "python3 calc.py --x 1" });
    expect(entries.find((e) => e.kind === "tool_result")).toMatchObject({ ok: false, detail: "exit code 2", text: "Traceback...\nboom", tool: "command" });
  });

  it("shows file changes, messages, usage and errors", () => {
    expect(entries.find((e) => e.kind === "file_change")?.text).toBe("add out/report.md");
    expect(entries.find((e) => e.kind === "text")?.text).toBe("Done.");
    expect(entries.find((e) => e.text === "Turn finished")?.kind).toBe("notice");
    expect(entries.filter((e) => e.kind === "error").map((e) => e.text)).toEqual(["rate limited", "stream closed"]);
  });

  it("marks a command that exited 0 as ok", () => {
    const [r] = transcript([j({ type: "item.completed", item: { id: "x", type: "command_execution", exit_code: 0, status: "completed", aggregated_output: "hi" } })]);
    expect(r).toMatchObject({ kind: "tool_result", ok: true, text: "hi" });
  });
});

describe("Antigravity", () => {
  const entries = transcript([
    j({ event: "init", init: { model: "gemini-4-neon-high" } }),
    j({ event: "step_update", step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "he" } }),
    j({ event: "step_update", step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "llo" } }),
    j({ event: "step_update", step_update: { step_index: 2, state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { command: "ls -la" } } } }),
    j({ event: "step_update", step_update: { step_index: 2, state: "ERROR", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", error: { type: "denied", message: "permission denied" } } } }),
    j({ event: "result", result: { status: "SUCCESS", response: "hello", usage: { input_tokens: 4, output_tokens: 2 } } }),
  ]);

  it("joins text deltas into one message", () => {
    expect(entries.filter((e) => e.kind === "text").map((e) => e.text)).toEqual(["hello"]);
  });

  it("shows the tool call with its parameters and its failure", () => {
    const call = entries.find((e) => e.kind === "tool_call")!;
    expect(call.tool).toBe("run_command");
    expect(call.text).toContain("ls -la");
    expect(entries.find((e) => e.kind === "tool_result")).toMatchObject({ ok: false, text: "permission denied", tool: "run_command" });
  });

  it("ends with a muted result line", () => {
    expect(entries.at(-1)).toMatchObject({ kind: "usage", text: "Finished · in all, 4 input and 2 output tokens" });
  });
});

describe("lines that are not events", () => {
  it("keeps plain text and stderr exactly as logged", () => {
    const e = transcript(["[stderr] warning: something", "just text", ""]);
    expect(e.map((x) => [x.kind, x.text])).toEqual([["raw", "[stderr] warning: something"], ["raw", "just text"], ["raw", ""]]);
  });

  it("keeps malformed JSON verbatim", () => {
    const bad = '{"type":"assistant","message":{"content":[';
    expect(transcript([bad])[0]).toMatchObject({ kind: "raw", text: bad });
    expect(transcript([bad])[0]!.clipped).toBeUndefined();
  });

  it("says when the server cut a line", () => {
    const cut = '{"type":"assistant","message":"' + "x".repeat(SERVER_LINE_LIMIT);
    expect(transcript([cut.slice(0, SERVER_LINE_LIMIT)])[0]).toMatchObject({ kind: "raw", clipped: true });
  });

  it("keeps valid JSON it does not know as one labelled entry with the JSON behind it", () => {
    const unknown = j({ type: "stream_event", delta: 1 });
    const empty = j({ type: "assistant", message: { content: [] } });
    const e = transcript([unknown, empty]);
    expect(e.map((x) => [x.kind, x.title])).toEqual([["unknown", "stream_event"], ["unknown", "assistant"]]);
    expect(JSON.parse(e[0]!.text)).toEqual({ type: "stream_event", delta: 1 });
  });

  it("keeps an entry's key when the server drops the oldest lines", () => {
    const lines = ["a", "b", "c", "b", "d"];
    const before = transcript(lines);
    const after = transcript(["[trimmed]", ...lines.slice(2)]);
    const keyOf = (es: typeof before, text: string, nth = 0) => es.filter((x) => x.text === text)[nth]!.key;
    expect(keyOf(after, "c")).toBe(keyOf(before, "c"));
    expect(keyOf(after, "d")).toBe(keyOf(before, "d"));
    expect(new Set(before.map((x) => x.key)).size).toBe(before.length);
  });

  it("gives every line at least one entry, in order", () => {
    const lines = ["a", j({ type: "system", subtype: "init" }), "{", j({ event: "step_update", step_update: { step_index: 5, state: "DONE", step_type: "plan" } }), j([1])];
    const e = transcript(lines);
    expect(new Set(e.map((x) => x.line))).toEqual(new Set([0, 1, 2, 3, 4]));
    expect(e.map((x) => x.line)).toEqual([...e.map((x) => x.line)].sort((a, b) => a - b));
    expect(new Set(e.map((x) => x.key)).size).toBe(e.length);
  });
});

describe("telling that the server cut a line", () => {
  it("calls the limit 256 KB", () => {
    expect(SERVER_LINE_LIMIT).toBe(262_144);
    expect(LINE_LIMIT_WORDS).toBe("256 KB");
  });

  it("measures UTF-8 bytes: a line of three-byte characters cut by the API is recognised", () => {
    const cut = "€".repeat(Math.floor(SERVER_LINE_LIMIT / 3)); // 262,143 bytes, as the API leaves it
    expect(cut.length).toBeLessThan(SERVER_LINE_LIMIT);
    expect(cutSize(cut)).toBe("256 KB");
    // A four-byte character that would have crossed the limit is dropped whole: up to 3 bytes short.
    expect(cutSize("a".repeat(SERVER_LINE_LIMIT - 3))).toBe("256 KB");
    expect(cutSize("a".repeat(SERVER_LINE_LIMIT - 4))).toBeNull();
  });

  it("does not call a long line cut when it is well under the limit", () => {
    expect(cutSize("x".repeat(100_000))).toBeNull();
    expect(cutSize("€".repeat(80_000))).toBeNull();
  });

  it("still recognises a line an older version cut at 4,000 characters, and says 4,000", () => {
    const old = '{"type":"assistant","message":"' + "x".repeat(LEGACY_LINE_LIMIT);
    const line = old.slice(0, LEGACY_LINE_LIMIT);
    expect(cutSize(line)).toBe("4,000 characters");
    expect(transcript([line])[0]).toMatchObject({ kind: "raw", clipped: true, cutAt: "4,000 characters" });
  });

  it("does not call an honest 4,000-character line cut: plain text, or JSON that parses", () => {
    const plain = "p".repeat(LEGACY_LINE_LIMIT);
    expect(cutSize(plain)).toBeNull();
    expect(transcript([plain])[0]).toMatchObject({ kind: "raw", text: plain });
    expect(transcript([plain])[0]!.clipped).toBeUndefined();
    const whole = '{"a":"' + "x".repeat(LEGACY_LINE_LIMIT - 8) + '"}';
    expect(whole.length).toBe(LEGACY_LINE_LIMIT);
    expect(cutSize(whole)).toBeNull();
  });

  it("names the new limit on a line cut at 256 KiB, and salvages what is before the cut", () => {
    const text = "first\\nsecond " + "z".repeat(SERVER_LINE_LIMIT);
    const line = `{"type":"user","message":{"role":"user","content":[{"tool_use_id":"tu_1","type":"tool_result","content":"${text}`.slice(0, SERVER_LINE_LIMIT);
    const [e] = transcript([line]);
    expect(e).toMatchObject({ kind: "tool_result", callId: "tu_1", clipped: true, cutAt: "256 KB" });
    expect(e!.text.length).toBeGreaterThan(200_000);
  });
});

describe("telling that the server cut a line", () => {
  it("calls the limit 256 KB", () => {
    expect(SERVER_LINE_LIMIT).toBe(262_144);
    expect(LINE_LIMIT_WORDS).toBe("256 KB");
  });

  it("measures UTF-8 bytes: a line of three-byte characters cut by the API is recognised", () => {
    const cut = "€".repeat(Math.floor(SERVER_LINE_LIMIT / 3)); // 262,143 bytes, as the API leaves it
    expect(cut.length).toBeLessThan(SERVER_LINE_LIMIT);
    expect(cutSize(cut)).toBe("256 KB");
    // A four-byte character that would have crossed the limit is dropped whole: up to 3 bytes short.
    expect(cutSize("a".repeat(SERVER_LINE_LIMIT - 3))).toBe("256 KB");
    expect(cutSize("a".repeat(SERVER_LINE_LIMIT - 4))).toBeNull();
  });

  it("does not call a long line cut when it is well under the limit", () => {
    expect(cutSize("x".repeat(100_000))).toBeNull();
    expect(cutSize("€".repeat(80_000))).toBeNull();
  });

  it("still recognises a line an older version cut at 4,000 characters, and says 4,000", () => {
    const old = '{"type":"assistant","message":"' + "x".repeat(LEGACY_LINE_LIMIT);
    const line = old.slice(0, LEGACY_LINE_LIMIT);
    expect(cutSize(line)).toBe("4,000 characters");
    expect(transcript([line])[0]).toMatchObject({ kind: "raw", clipped: true, cutAt: "4,000 characters" });
  });

  it("names the new limit on a line cut at 256 KiB, and salvages what is before the cut", () => {
    const text = "first\\nsecond " + "z".repeat(SERVER_LINE_LIMIT);
    const line = `{"type":"user","message":{"role":"user","content":[{"tool_use_id":"tu_1","type":"tool_result","content":"${text}`.slice(0, SERVER_LINE_LIMIT);
    const [e] = transcript([line]);
    expect(e).toMatchObject({ kind: "tool_result", callId: "tu_1", clipped: true, cutAt: "256 KB" });
    expect(e!.text.length).toBeGreaterThan(200_000);
  });
});

describe("lines the server cut at its limit", () => {
  const cut = (line: string) => line.slice(0, SERVER_LINE_LIMIT);
  const pad = "x".repeat(SERVER_LINE_LIMIT);

  it("reads a cut Claude tool result and pairs it with its call", () => {
    const call = j({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu_9", name: "Read", input: { file_path: "/a/b.ts" } }] } });
    const result = cut(`{"type":"user","message":{"role":"user","content":[{"tool_use_id":"tu_9","type":"tool_result","content":"first\\nsecond ${pad}`);
    const [, r] = transcript([call, result]);
    expect(r).toMatchObject({ kind: "tool_result", callId: "tu_9", tool: "Read", clipped: true });
    expect(r!.text.startsWith("first\nsecond xxx")).toBe(true);
    expect(r!.ok).toBeUndefined();
  });

  it("reads a cut Claude Write with the path and the content up to the cut", () => {
    const line = cut(`{"type":"assistant","message":{"content":[{"type":"text","text":"Writing it"},{"type":"tool_use","id":"tu_2","name":"Write","input":{"file_path":"/w/out.md","content":"# Title\\n${pad}`);
    const e = transcript([line]);
    expect(e.map((x) => x.kind)).toEqual(["text", "tool_call"]);
    expect(e[0]).toMatchObject({ text: "Writing it" });
    expect(e[0]!.clipped).toBeUndefined();
    expect(e[1]).toMatchObject({ callId: "tu_2", tool: "Write", title: "Write /w/out.md", clipped: true });
    expect(e[1]!.text.startsWith("# Title\nxxx")).toBe(true);
  });

  it("reads a cut Codex command result", () => {
    const line = cut(`{"type":"item.completed","item":{"id":"i7","type":"command_execution","command":"cat big","aggregated_output":"line 1\\nline 2 ${pad}`);
    expect(transcript([line])[0]).toMatchObject({ kind: "tool_result", callId: "i7", clipped: true });
    expect(transcript([line])[0]!.text.startsWith("line 1\nline 2 xxx")).toBe(true);
  });

  it("reads a cut Codex command start", () => {
    const line = cut(`{"type":"item.started","item":{"id":"i8","type":"command_execution","command":"echo ${pad}`);
    expect(transcript([line])[0]).toMatchObject({ kind: "tool_call", callId: "i8", clipped: true });
  });

  it("leaves out a half escape at the cut instead of guessing it", () => {
    const head = `{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"abc`;
    const a = transcript([(head + "x".repeat(SERVER_LINE_LIMIT)).slice(0, SERVER_LINE_LIMIT - 2) + "\\u00"])[0]!;
    expect(a).toMatchObject({ kind: "text", clipped: true });
    expect(a.text.endsWith("x")).toBe(true);
    const b = transcript([(head + "x".repeat(SERVER_LINE_LIMIT)).slice(0, SERVER_LINE_LIMIT - 1) + "\\"])[0]!;
    expect(b.text.endsWith("x")).toBe(true);
    expect(b.text.includes("\\")).toBe(false);
  });

  it("decodes the escapes that are complete", () => {
    const line = cut(`{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"tab\\there \\u00e9 \\"q\\" ${pad}`);
    expect(transcript([line])[0]!.text.startsWith('tab\there \u00e9 "q" xxx')).toBe(true);
  });

  it("falls back to the raw line when nothing can be read", () => {
    const line = cut(`{"weird":"${pad}`);
    expect(transcript([line])[0]).toMatchObject({ kind: "raw", clipped: true, text: line });
  });
});

describe("pairing at the edges", () => {
  it("marks a call as unanswered when no result with its id is in the log", () => {
    const e = transcript([
      j({ type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "Bash", input: { command: "x" } }, { type: "tool_use", id: "b", name: "Bash", input: { command: "y" } }] } }),
      j({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "a", content: "ok" }] } }),
    ]);
    const calls = e.filter((x) => x.kind === "tool_call");
    expect(calls.map((c) => c.answered)).toEqual([true, false]);
  });

  it("keeps a result whose call is missing, and labels it by its tool where that is known", () => {
    const e = transcript([
      j({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "gone", content: "late output" }] } }),
      j({ type: "item.completed", item: { id: "c1", type: "command_execution", exit_code: 0, status: "completed", aggregated_output: "hi" } }),
    ]);
    expect(e[0]).toMatchObject({ kind: "tool_result", orphan: true, text: "late output" });
    expect(e[0]!.tool).toBeUndefined();
    expect(e[1]).toMatchObject({ kind: "tool_result", orphan: true, tool: "command" });
  });
});

describe("terminal noise in output", () => {
  const result = (content: string) => transcript([j({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content }] } })])[0]!.text;

  it("drops colour and cursor sequences", () => {
    expect(result("\u001b[31mred\u001b[0m and \u001b[1;32mgreen\u001b[0m\u001b[2K\u001b[1A")).toBe("red and green");
  });

  it("keeps the words of an OSC 8 link and drops the rest, including a title", () => {
    expect(result("see \u001b]8;;https://example.com/x\u0007the docs\u001b]8;;\u0007 now\u001b]0;title\u0007")).toBe("see the docs now");
    expect(result("a \u001b]8;;https://e.com\u001b\\link\u001b]8;;\u001b\\")).toBe("a link");
  });

  it("keeps the last version of a line redrawn with carriage returns", () => {
    expect(result("10%\r50%\r100% done\nnext\r\nwindows line\r\n")).toBe("100% done\nnext\nwindows line\n");
  });

  it("resolves backspaces", () => {
    expect(plainTerminal("abc\b\bXY")).toBe("aXY");
  });

  it("leaves markup as the text it is", () => {
    expect(result("<script>alert(1)</script> \u001b[1m<b>x</b>\u001b[0m")).toBe("<script>alert(1)</script> <b>x</b>");
  });

  it("cleans plain log lines and assistant text too", () => {
    const e = transcript(["[stderr] \u001b[33mwarn\u001b[0m", j({ type: "assistant", message: { content: [{ type: "text", text: "\u001b[1mbold\u001b[0m" }] } })]);
    expect(e.map((x) => x.text)).toEqual(["[stderr] warn", "bold"]);
  });
});

describe("which bodies are diffs", () => {
  it("marks an edit's body, from the tool, and nothing else", () => {
    const e = transcript([
      j({ type: "assistant", message: { content: [{ type: "tool_use", id: "a", name: "Edit", input: { file_path: "x.ts", old_string: "a", new_string: "b" } }, { type: "tool_use", id: "b", name: "Bash", input: { command: "printf '- item\\n+ item'" } }] } }),
      j({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b", content: "- item\n+ item" }] } }),
    ]);
    expect(e.find((x) => x.tool === "Edit")?.diff).toBe(true);
    expect(e.find((x) => x.tool === "Bash")?.diff).toBeUndefined();
    expect(e.find((x) => x.kind === "tool_result")?.diff).toBeUndefined();
  });

  it("marks a patch tool's body", () => {
    expect(describeTool("apply_patch", "*** Begin Patch\n@@\n-a\n+b").diff).toBe(true);
    expect(describeTool("Custom", { patch: "@@ -1 +1 @@\n-a\n+b" })).toMatchObject({ diff: true, body: "@@ -1 +1 @@\n-a\n+b" });
    expect(describeTool("Custom", { command: "ls" }).diff).toBeUndefined();
  });
});
