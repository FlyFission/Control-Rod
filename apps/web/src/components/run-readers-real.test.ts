/**
 * Real agent output, sanitised: run-readers/fixtures/claude.jsonl and codex.jsonl keep the shapes and
 * field names of a real Claude Code stream-json run and a real Codex exec --json run, with paths,
 * ids, names, costs, hook content and long bodies replaced. Plus the cases they showed.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { describeTool, unwrapShell } from "./run-readers/shared.js";
import { LEGACY_LINE_LIMIT, transcript, type TranscriptEntry } from "./run-transcript-model.js";

// The fixtures' longest lines are a few thousand characters, so they are cut at the limit an older
// API used (4,000 characters), which the model still recognises; the 256 KiB limit has its own tests
// in run-transcript-model.test.ts.
const j = (v: unknown) => JSON.stringify(v);
const fixture = (name: string) => readFileSync(resolve(__dirname, "run-readers/fixtures", name), "utf8").split("\n").filter(Boolean);
const count = (entries: TranscriptEntry[]) => {
  const c: Record<string, number> = {};
  for (const e of entries) c[e.kind] = (c[e.kind] ?? 0) + 1;
  return c;
};
const think = (text: string, extra: Record<string, unknown> = {}) => j({ type: "assistant", message: { content: [{ type: "thinking", thinking: text, signature: "SIG" }] }, thinking_duration_ms: 714, ...extra });
const tokens = (n: number) => j({ type: "system", subtype: "thinking_tokens", estimated_tokens: n, estimated_tokens_delta: n });

describe("the fixtures are sanitised", () => {
  it.each(["claude.jsonl", "codex.jsonl"])("%s names no real path, user or id", (name) => {
    const text = fixture(name).join("\n");
    expect(text).not.toMatch(/\/Users\/|\/Volumes\/|benhuffer|huffer|\bben\b|P7|scratch|real-logs/i);
  });
});

describe("real Claude Code output, end to end", () => {
  const lines = fixture("claude.jsonl");
  for (const cut of [false, true]) {
    const label = cut ? `every line cut at ${"LEGACY_LINE_LIMIT"}` : "uncut";
    const entries = () => transcript(cut ? lines.map((l) => l.slice(0, LEGACY_LINE_LIMIT)) : lines, "claude");
    it(`${label}: nothing is raw or unknown, every call has its result, the failures are marked`, () => {
      const e = entries();
      expect(e.filter((x) => x.kind === "raw" || x.kind === "unknown")).toEqual([]);
      const calls = e.filter((x) => x.kind === "tool_call");
      const results = e.filter((x) => x.kind === "tool_result");
      expect(calls.every((x) => x.answered === true)).toBe(true);
      expect(results.every((x) => x.orphan !== true)).toBe(true);
      expect(results.filter((x) => x.ok === false).map((x) => x.tool)).toEqual(["Bash", "Bash"]);
    });
    it(`${label}: the entries per kind`, () => {
      const e = entries();
      expect(count(e)).toEqual({ notice: 4, thinking: 4, tool_call: 6, tool_result: 6, text: 1, usage: 1 });
      expect(e.filter((x) => x.clipped).map((x) => x.kind)).toEqual(cut ? ["notice", "notice", "tool_result"] : []);
    });
  }
  it("cuts the lines the fixture promises to cut", () => {
    expect(lines.filter((l) => l.length > LEGACY_LINE_LIMIT).length).toBeGreaterThanOrEqual(3);
  });
  it("folds each thinking estimate into the thinking that follows, with no body", () => {
    const thinking = transcript(lines, "claude").filter((x) => x.kind === "thinking");
    expect(thinking.map((x) => x.detail)).toEqual(["about 263 tokens · 0.7 s", "about 345 tokens · 1.3 s", "about 261 tokens · 0.4 s", "about 318 tokens · 0.7 s"]);
    expect(thinking.every((x) => x.text === "")).toBe(true);
  });
  it("names the known system lines, with the line behind a button", () => {
    const notes = transcript(lines, "claude").filter((x) => x.kind === "notice");
    expect(notes.map((x) => x.text)).toEqual([
      "Hook started · SessionStart:startup",
      "Hook finished · SessionStart:startup · success · exit code 0",
      "Session started · claude-haiku-5-5 · acceptEdits mode",
      "Rate limit · allowed · seven_day · resets 2026-12-14 07:00 UTC",
    ]);
    expect(notes.every((x) => x.raw?.startsWith("{"))).toBe(true);
  });
  it("shows paths relative to the folder the init line names, and the other Read arguments on the title", () => {
    const titles = transcript(lines, "claude").filter((x) => x.kind === "tool_call").map((x) => [x.title, x.fullTitle]);
    expect(titles[0]).toEqual(["Read big.txt · allow_large: true", "Read /work/app/big.txt · allow_large: true"]);
    expect(titles[1]).toEqual(["Read math.ts", "Read /work/app/math.ts"]);
    expect(transcript(lines, "claude").find((x) => x.tool === "Read")?.text).toBe("");
  });
  it("still reads a cut init line's folder, so later titles are relative", () => {
    const e = transcript(lines.map((l) => l.slice(0, LEGACY_LINE_LIMIT)), "claude");
    expect(e.find((x) => x.kind === "tool_call")?.title).toBe("Read big.txt · allow_large: true");
  });
});

describe("real Codex output, end to end", () => {
  const lines = fixture("codex.jsonl");
  for (const cut of [false, true]) {
    const entries = () => transcript(cut ? lines.map((l) => l.slice(0, LEGACY_LINE_LIMIT)) : lines, "codex");
    const label = cut ? "every line cut at the limit" : "uncut";
    it(`${label}: nothing is raw or unknown, every call has its result, the failures are marked`, () => {
      const e = entries();
      expect(e.filter((x) => x.kind === "raw" || x.kind === "unknown")).toEqual([]);
      expect(e.filter((x) => x.kind === "tool_call").every((x) => x.answered === true)).toBe(true);
      const results = e.filter((x) => x.kind === "tool_result");
      expect(results.every((x) => x.orphan !== true)).toBe(true);
      expect(results.filter((x) => x.ok === false).map((x) => x.detail)).toEqual(["exit code 1", "exit code 1"]);
    });
    it(`${label}: the entries per kind`, () => {
      expect(count(entries())).toEqual({ notice: 3, error: 2, text: 3, tool_call: 8, tool_result: 8, file_change: 1 });
    });
  }
  it("cuts lines the fixture promises to cut", () => {
    expect(lines.filter((l) => l.length > LEGACY_LINE_LIMIT).length).toBeGreaterThanOrEqual(1);
    expect(transcript(lines.map((l) => l.slice(0, LEGACY_LINE_LIMIT)), "codex").filter((x) => x.clipped).length).toBeGreaterThanOrEqual(1);
  });
  it("shows each command unwrapped, with the wrapper beside it and the original behind a button", () => {
    const calls = transcript(lines, "codex").filter((x) => x.kind === "tool_call");
    expect(calls.every((x) => x.via === "/bin/zsh -lc" && x.original?.startsWith("/bin/zsh -lc "))).toBe(true);
    expect(calls[0]!.text).toBe("pwd && rg --files -g 'AGENTS.md' -g 'big.txt' -g 'math.ts' -g 'NOTES.md'");
    expect(calls.find((x) => x.text.startsWith("awk"))?.text).toBe(`awk 'NF { count++ } END { print FILENAME, count " nonblank lines" }' math.ts NOTES.md`);
  });
  it("makes one file-change entry of the started and completed lines, by item id", () => {
    const changes = transcript(lines, "codex").filter((x) => x.kind === "file_change");
    expect(changes).toHaveLength(1);
    expect(changes[0]!.text).toBe("update /work/app/NOTES.md\nupdate /work/app/math.ts");
  });
  it("keeps the configuration warnings as errors: the line does not mark them as warnings", () => {
    const errors = transcript(lines, "codex").filter((x) => x.kind === "error");
    expect(errors).toHaveLength(2);
    expect(JSON.parse(lines[1]!).item).not.toHaveProperty("severity");
  });
});

describe("thinking estimates", () => {
  it("fold into the thinking that follows; the latest estimate wins", () => {
    const e = transcript([tokens(50), tokens(263), think("")], "claude");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ kind: "thinking", text: "", detail: "about 263 tokens · 0.7 s" });
  });
  it("leave thinking text as it was", () => {
    const e = transcript([tokens(40), think("Weigh the options.")], "claude");
    expect(e[0]).toMatchObject({ kind: "thinking", text: "Weigh the options.", detail: "about 40 tokens · 0.7 s" });
  });
  it("leave one muted line when no thinking follows", () => {
    const e = transcript([tokens(10), tokens(20)], "claude");
    expect(e.map((x) => [x.kind, x.text])).toEqual([["notice", "Thinking · about 20 tokens"]]);
    const mid = transcript([tokens(10), j({ type: "assistant", message: { content: [{ type: "text", text: "Hi" }] } })], "claude");
    expect(mid.map((x) => x.kind)).toEqual(["notice", "text"]);
  });
  it("do not fold into thinking across another entry", () => {
    const e = transcript([tokens(10), j({ type: "assistant", message: { content: [{ type: "text", text: "Hi" }] } }), think("")], "claude");
    expect(e.map((x) => x.kind)).toEqual(["notice", "text", "thinking"]);
    expect(e[2]!.detail).toBe("0.7 s");
  });
  it("a system line of another subtype stays unknown", () => {
    expect(transcript([j({ type: "system", subtype: "compact_boundary" })], "claude")[0]).toMatchObject({ kind: "unknown", title: "system · compact_boundary" });
  });
});

describe("Claude's cut system lines", () => {
  it("summarise a cut hook response and init with the cut text behind the button", () => {
    const hook = j({ type: "system", subtype: "hook_response", hook_id: "h1", hook_name: "SessionStart:startup", hook_event: "SessionStart", output: "x".repeat(6000), exit_code: 0, outcome: "success" });
    const init = j({ type: "system", subtype: "init", cwd: "/work/app", session_id: "s", tools: ["Read"], mcp_servers: [], model: "m-1", permissionMode: "plan", slash_commands: Array(2000).fill("c") });
    const [a, b] = transcript([hook.slice(0, LEGACY_LINE_LIMIT), init.slice(0, LEGACY_LINE_LIMIT)], "claude");
    expect(a).toMatchObject({ kind: "notice", text: "Hook finished · SessionStart:startup", clipped: true });
    expect(a!.raw).toBe(hook.slice(0, LEGACY_LINE_LIMIT));
    expect(b).toMatchObject({ kind: "notice", text: "Session started · m-1 · plan mode", clipped: true });
  });
  it("leave a cut system line of an unknown subtype as the raw text", () => {
    const cut = j({ type: "system", subtype: "mystery", pad: "x".repeat(LEGACY_LINE_LIMIT) }).slice(0, LEGACY_LINE_LIMIT);
    expect(transcript([cut], "claude")[0]).toMatchObject({ kind: "raw", clipped: true });
  });
});

describe("the arguments a title already names", () => {
  it("go on the title line, compactly, and never as a JSON block", () => {
    expect(describeTool("Read", { file_path: "/a/b.ts", allow_large: true })).toMatchObject({ title: "Read /a/b.ts · allow_large: true", body: "" });
    expect(describeTool("Read", { file_path: "/a/b.ts", offset: 10, limit: 50 }).title).toBe("Read /a/b.ts · offset: 10, limit: 50");
    expect(describeTool("Read", { file_path: "/a/b.ts" })).toMatchObject({ title: "Read /a/b.ts", body: "" });
  });
  it("shorten a path only inside the folder the log named", () => {
    expect(describeTool("Read", { file_path: "/work/app/src/x.ts" }, "/work/app")).toMatchObject({ title: "Read src/x.ts", fullTitle: "Read /work/app/src/x.ts" });
    expect(describeTool("Read", { file_path: "/work/application/x.ts" }, "/work/app").title).toBe("Read /work/application/x.ts");
    expect(describeTool("Read", { file_path: "/etc/hosts" }, "/work/app").fullTitle).toBeUndefined();
    expect(describeTool("Read", { file_path: "/work/app/x.ts" }).title).toBe("Read /work/app/x.ts");
    expect(describeTool("Edit", { file_path: "/work/app/x.ts", old_string: "a", new_string: "b" }, "/work/app")).toMatchObject({ title: "Edit x.ts", body: "- a\n+ b", diff: true });
  });
  it("use a folder only once the log names it", () => {
    const read = (file: string) => j({ type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "Read", input: { file_path: file } }] } });
    const e = transcript([read("/work/app/a.ts"), j({ type: "system", subtype: "init", cwd: "/work/app" }), read("/work/app/b.ts")], "claude");
    expect(e.filter((x) => x.kind === "tool_call").map((x) => x.title)).toEqual(["Read /work/app/a.ts", "Read b.ts"]);
  });
});

describe("a shell wrapper around a Codex command", () => {
  const same = (cmd: string) => expect(unwrapShell(cmd), cmd).toBeNull();
  it("unwraps one single-quoted argument", () => {
    expect(unwrapShell("/bin/zsh -lc 'cat nope.txt'")).toEqual({ inner: "cat nope.txt", via: "/bin/zsh -lc" });
    expect(unwrapShell("bash -lc 'echo \"hi\" && ls'")).toEqual({ inner: 'echo "hi" && ls', via: "bash -lc" });
    expect(unwrapShell("sh -c 'true'")).toEqual({ inner: "true", via: "sh -c" });
  });
  it("unwraps a single quote written the shell's way", () => {
    expect(unwrapShell(`/bin/zsh -lc 'echo '\\''hi'\\'''`)).toEqual({ inner: "echo 'hi'", via: "/bin/zsh -lc" });
  });
  it("unwraps one double-quoted argument, with its escapes", () => {
    expect(unwrapShell(`/bin/zsh -lc "pwd && rg --files -g 'a.md'"`)).toEqual({ inner: "pwd && rg --files -g 'a.md'", via: "/bin/zsh -lc" });
    expect(unwrapShell(`/bin/zsh -lc "awk '{ print \\"x\\" }' f"`)).toEqual({ inner: `awk '{ print "x" }' f`, via: "/bin/zsh -lc" });
    expect(unwrapShell(`/bin/bash -lc "echo \\\\ and \\$HOME"`)).toEqual({ inner: "echo \\ and $HOME", via: "/bin/bash -lc" });
    expect(unwrapShell(`/bin/zsh -lc "grep a\\b f"`)).toEqual({ inner: "grep a\\b f", via: "/bin/zsh -lc" });
  });
  it("leaves everything else exactly as it is", () => {
    same("ls -la");
    same("/bin/zsh -lc");
    same("/bin/zsh -lc cat nope.txt");
    same("/bin/zsh -lc 'a' 'b'");
    same("/bin/zsh -lc 'a' && echo done");
    same(`/bin/zsh -lc "a" "b"`);
    same("/bin/zsh -lc 'unterminated");
    same(`/bin/zsh -lc "unterminated`);
    same(`/bin/zsh -lc "echo $HOME"`);
    same("/bin/zsh -lc \"echo `date`\"");
    same("echo '/bin/zsh -lc \"x\"'");
    same("zsh-lc 'x'");
    same("/bin/fish -lc 'x'");
    same("env /bin/zsh -lc 'x'");
  });
  it("shows the original behind a button and the wrapper on the head line, and leaves a non-wrapper alone", () => {
    const started = (command: string) => j({ type: "item.started", item: { id: "i", type: "command_execution", command, aggregated_output: "", exit_code: null, status: "in_progress" } });
    const [wrapped, plain] = [transcript([started("/bin/zsh -lc 'ls'")], "codex")[0]!, transcript([started("ls && pwd")], "codex")[0]!];
    expect(wrapped).toMatchObject({ text: "ls", via: "/bin/zsh -lc", original: "/bin/zsh -lc 'ls'" });
    expect(plain).toMatchObject({ text: "ls && pwd" });
    expect(plain.via).toBeUndefined();
  });
});

describe("a Codex file change", () => {
  const item = (type: string, status: string) => j({ type, item: { id: "item_7", type: "file_change", changes: [{ path: "/w/a.ts", kind: "update" }], status } });
  it("is one entry for its started and completed lines", () => {
    const e = transcript([item("item.started", "in_progress"), j({ type: "turn.started" }), item("item.completed", "completed")], "codex");
    expect(e.map((x) => x.kind)).toEqual(["file_change", "notice"]);
  });
  it("is updated in place when it fails", () => {
    const e = transcript([item("item.started", "in_progress"), item("item.completed", "failed")], "codex");
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ kind: "file_change", ok: false });
  });
  it("is one entry from a completed line alone, and from a started line alone", () => {
    expect(transcript([item("item.completed", "completed")], "codex")).toHaveLength(1);
    expect(transcript([item("item.started", "in_progress")], "codex")).toHaveLength(1);
  });
  it("keeps its key from the first line, so a poll between the two lines does not remount it", () => {
    const first = transcript([item("item.started", "in_progress")], "codex")[0]!.key;
    expect(transcript([item("item.started", "in_progress"), item("item.completed", "completed")], "codex")[0]!.key).toBe(first);
  });
});
