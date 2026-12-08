import { describe, expect, it } from "vitest";
import { InputTracker, ago, echoed, runWords, shownOn, usageFor, withoutPrompt } from "./card-terminal-model.js";

describe("the last line sent", () => {
  it("follows typing, backspace and Ctrl-U, and returns the line on Enter", () => {
    const t = new InputTracker();
    expect(t.feed("git statsu")).toEqual([]);
    expect(t.feed("\x7f\x7fus")).toEqual([]);
    expect(t.feed("\r")).toEqual(["git status"]);
    t.feed("rm -rf x\x15");
    expect(t.feed("ls\r")).toEqual(["ls"]);
  });

  it("drops arrows and paste markers, and takes a line recalled from history off the screen", () => {
    const t = new InputTracker();
    expect(t.feed("\x1b[200~echo hi\x1b[201~\r")).toEqual(["echo hi"]);
    t.feed("\x1b[A");
    expect(t.feed("\r", () => "pnpm test")).toEqual(["pnpm test"]);
    expect(t.feed("\r", () => "ignored")).toEqual([]);
    expect(t.feed("\x03")).toEqual([]);
  });

  it("takes the line off the screen after Tab completion or an application-mode arrow", () => {
    const t = new InputTracker();
    expect(t.empty).toBe(true);
    t.feed("git chec");
    expect(t.empty).toBe(false);
    t.feed("\t");
    expect(t.feed("\r", () => "git checkout")).toEqual(["git checkout"]);
    expect(t.empty).toBe(true);
    t.feed("\x1bOA");
    expect(t.empty).toBe(false);
    expect(t.feed("\r", () => "make build")).toEqual(["make build"]);
  });

  it("keeps a line only when it was not already on screen before it was typed", () => {
    expect(echoed("~/app $ ", "~/app $ ls", "ls")).toBe(true);
    // The card prompt's own words (branch, id) on the line are not mistaken for typed input.
    expect(echoed("do-a-full-debu…c5845a ● ❯ ", "do-a-full-debu…c5845a ● ❯ c5845a", "c5845a")).toBe(false);
    expect(echoed("do-a-full-debu…c5845a ● ❯ ", "do-a-full-debu…c5845a ● ❯ git status", "git status")).toBe(true);
    // A password that matches the name in the prompt is on the line without being echoed.
    expect(echoed("[sudo] password for alice:", "[sudo] password for alice:", "alice")).toBe(false);
    expect(echoed("Password:", "Password:", "hunter2")).toBe(false);
  });

  it("keeps a line only when the screen shows it, so a password never shows", () => {
    expect(shownOn("~/app $ git status", "git status")).toBe(true);
    expect(shownOn("Password:", "hunter2")).toBe(false);
    expect(shownOn("│ > fix the   failing test", "fix the failing test")).toBe(true);
  });

  it("takes a shell prompt off a recalled line", () => {
    expect(withoutPrompt("dev@host ~/app % git log")).toBe("git log");
    expect(withoutPrompt("❯ cargo test")).toBe("cargo test");
    expect(withoutPrompt("plain")).toBe("plain");
    // The card prompt: branch, changes marker, ahead and behind, last exit code.
    expect(withoutPrompt("do-a-full-debu…c5845a ● ↑1 ↓2 ❯ git status")).toBe("git status");
    expect(withoutPrompt("✗127 do-a-full-debu…c5845a ❯ nope --flag")).toBe("nope --flag");
    expect(withoutPrompt("cr-x ❯ echo a ❯ b")).toBe("echo a ❯ b");
    expect(withoutPrompt("sub-dir ❯ ls")).toBe("ls");
  });

  it("says how long ago briefly", () => {
    expect(ago(1000, 1000 + 10_000)).toBe("now");
    expect(ago(0, 4 * 60_000)).toBe("4m ago");
    expect(ago(0, 2 * 3600_000)).toBe("2h ago");
  });
});

describe("the status bar", () => {
  const providers = [
    { id: "claude", source: "codexbar", windows: [
      { id: "five_hour", window_minutes: 300, used_percent: 42.4, resets_at: "2026-12-05T15:10:00Z" },
      { id: "seven_day", window_minutes: 10080, used_percent: 12 },
    ] },
    { id: "codex", source: "cli-log", windows: [{ id: "primary", window_minutes: 300, used_percent: 91, status: "warning" }] },
  ] as never;

  it("shows the agent's fullest usage window and its level", () => {
    expect(usageFor("claude", providers)).toMatchObject({ text: "5h 42%", level: "ok" });
    expect(usageFor("claude", providers)?.resets).toBeTruthy();
    expect(usageFor("codex", providers)).toMatchObject({ text: "5h 91%", level: "warn", resets: null });
    expect(usageFor("grok", providers)).toBeNull();
    expect(usageFor(undefined, providers)).toBeNull();
  });

  it("says how the card's run stands in a few words", () => {
    expect(runWords("author", "running")).toBe("author running");
    expect(runWords("pre-check", "succeeded")).toBe("check done");
    expect(runWords("author", "running", true)).toBe("running");
  });
});

describe("the running agent's segment", async () => {
  const { contextWords, liveUsage, tokens } = await import("./card-terminal-model.js");
  it("shows context used, as a share of the window when the agent reports it", () => {
    expect(tokens(84_012)).toBe("84k");
    expect(tokens(1_200_000)).toBe("1.2M");
    expect(contextWords(84_012, null)).toEqual({ text: "ctx 84k", level: "ok" });
    expect(contextWords(61_000, 272_000)).toEqual({ text: "ctx 22% of 272k", level: "ok" });
    expect(contextWords(250_000, 272_000)?.level).toBe("full");
    expect(contextWords(null, 272_000)).toBeNull();
  });
  it("shows the agent's own fullest usage window", () => {
    expect(liveUsage([{ name: "5h", used_percent: 42, resets_at: null }, { name: "1w", used_percent: 88, resets_at: null }])).toMatchObject({ text: "1w 88%", level: "warn" });
    expect(liveUsage([])).toBeNull();
  });
});

describe("the terminal frame's colour", () => {
  it("has a colour for every built-in agent, and none for an agent named by the person", async () => {
    const { AGENT_MARKS, markOf } = await import("../lib/agentMarks.js");
    for (const [id, m] of Object.entries(AGENT_MARKS)) expect(m.color, id).toMatch(/^#[0-9A-F]{6}$/i);
    expect(markOf("claude")?.color).toBe("#D97757");
    expect(markOf("my-local-llama")).toBeUndefined();
  });
});

describe("the status bar's agent pieces", async () => {
  const { modelName, runTokenWords, barPieces, BAR_STEPS } = await import("./card-terminal-model.js");
  it("never shows the word default, or the placeholder a run carries when none was named", () => {
    for (const m of ["default", "Default", "any", "", "  ", null, undefined]) expect(modelName(m), String(m)).toBeNull();
    expect(modelName("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(modelName(" newcli-2 ")).toBe("newcli-2");
  });
  it("shows tokens in a few characters, with the split on hover, and nothing when none were reported", () => {
    expect(runTokenWords({ input: 12_400, output: 3100, cached: 40_000 })).toEqual({ text: "15.5k tok", title: "Tokens the agent reported for this run: 12.4k in, 3.1k out, 40k cached" });
    expect(runTokenWords({ input: 900, output: null, cached: null })?.text).toBe("900 tok");
    expect(runTokenWords({ input: null, output: null, cached: 5 })).toBeNull();
    expect(runTokenWords(null)).toBeNull();
  });
  it("drops the size first, then the folder, then the reset time, then usage, then tokens, then the model, then the role word", () => {
    expect([...BAR_STEPS]).toEqual(["size", "folder", "resets", "usage", "tokens", "model", "role"]);
    const gone = (n: number) => BAR_STEPS.filter((p) => !barPieces(n)[p]);
    expect(gone(0)).toEqual([]);
    expect(gone(1)).toEqual(["size"]);
    expect(gone(2)).toEqual(["size", "folder"]);
    expect(gone(3)).toEqual(["size", "folder", "resets"]);
    expect(gone(4)).toEqual(["size", "folder", "resets", "usage"]);
    expect(gone(5)).toEqual(["size", "folder", "resets", "usage", "tokens"]);
    expect(gone(6)).toEqual(["size", "folder", "resets", "usage", "tokens", "model"]);
    expect(gone(7)).toEqual([...BAR_STEPS]);
    expect(gone(99)).toEqual([...BAR_STEPS]);
  });
});
