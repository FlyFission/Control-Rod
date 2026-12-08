import { describe, expect, it } from "vitest";
import { SERVER_LINE_LIMIT, describeTool, transcript } from "./run-transcript-model.js";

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
    expect(entries[0]).toMatchObject({ kind: "notice", text: "Started (claude-x)" });
    expect(entries.filter((e) => e.kind === "usage").map((e) => e.text)).toEqual([
      "Used 10 input and 5 output tokens (3 cached)",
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
    expect(describeTool("Edit", { file_path: "a.ts", old_string: "a\nb", new_string: "c" })).toEqual({ title: "Edit a.ts", body: "- a\n- b\n+ c" });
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
    expect(entries.find((e) => e.kind === "usage")?.text).toBe("Turn finished · 100 input and 9 output tokens (40 cached)");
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

  it("keeps valid JSON it does not know, and known shapes with nothing to show", () => {
    const unknown = j({ type: "stream_event", delta: 1 });
    const empty = j({ type: "assistant", message: { content: [] } });
    expect(transcript([unknown, empty]).map((e) => [e.kind, e.text])).toEqual([["raw", unknown], ["raw", empty]]);
  });

  it("gives every line at least one entry, in order", () => {
    const lines = ["a", j({ type: "system", subtype: "init" }), "{", j({ event: "step_update", step_update: { step_index: 5, state: "DONE", step_type: "plan" } }), j([1])];
    const e = transcript(lines);
    expect(new Set(e.map((x) => x.line))).toEqual(new Set([0, 1, 2, 3, 4]));
    expect(e.map((x) => x.line)).toEqual([...e.map((x) => x.line)].sort((a, b) => a - b));
    expect(new Set(e.map((x) => x.key)).size).toBe(e.length);
  });
});
