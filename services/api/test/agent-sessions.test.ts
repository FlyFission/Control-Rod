import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { claudeProjectName, claudeSession, codexSession, liveAgentSession } from "../src/agent-sessions.js";

const folder = "/Users/dev/repos/.worktrees/app/cr-add-health";
const now = Date.parse("2026-12-05T15:00:00Z");

function home() {
  return mkdtempSync(join(tmpdir(), "cr-home-"));
}

function claude(h: string, lines: object[], mtime = now) {
  const dir = join(h, ".claude", "projects", claudeProjectName(folder));
  mkdirSync(dir, { recursive: true });
  const f = join(dir, "s1.jsonl");
  writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  utimesSync(f, mtime / 1000, mtime / 1000);
}

function codex(h: string, lines: object[], mtime = now) {
  const dir = join(h, ".codex", "sessions", "2026", "12", "05");
  mkdirSync(dir, { recursive: true });
  const f = join(dir, "rollout-2026-12-05T14-00-00-abc.jsonl");
  writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  utimesSync(f, mtime / 1000, mtime / 1000);
}

describe("the agent running in a card's folder", () => {
  it("reads Claude Code's model and context from its transcript", () => {
    const h = home();
    claude(h, [
      { type: "user", cwd: folder, message: { content: "hi" } },
      { type: "assistant", cwd: folder, message: { model: "claude-sonnet-5-5", usage: { input_tokens: 12, cache_read_input_tokens: 80_000, cache_creation_input_tokens: 4_000, output_tokens: 300 } } },
    ]);
    expect(claudeSession(folder, { HOME: h }, now)).toMatchObject({ runtime: "claude", model: "claude-sonnet-5-5", context_used: 84_012, context_limit: null });
    expect(claudeSession(folder, { HOME: h }, now + 2 * 3600_000)).toBeNull();
    expect(claudeSession("/other", { HOME: h }, now)).toBeNull();
  });

  it("skips a subagent's turns, which are not the session's own model or context", () => {
    const h = home();
    claude(h, [
      { type: "assistant", cwd: folder, message: { model: "claude-opus-5-5", usage: { input_tokens: 90_000 } } },
      { type: "assistant", cwd: folder, isSidechain: true, message: { model: "claude-haiku-5-5", usage: { input_tokens: 3_000 } } },
    ]);
    expect(claudeSession(folder, { HOME: h }, now)).toMatchObject({ model: "claude-opus-5-5", context_used: 90_000 });
  });

  it("passes over a Codex rollout that started in another folder", () => {
    const h = home();
    codex(h, [
      { type: "session_meta", payload: { cwd: "/elsewhere" } },
      { type: "turn_context", payload: { cwd: folder, model: "gpt-5.5" } },
    ]);
    expect(codexSession(folder, { HOME: h }, now)).toBeNull();
  });

  it("reads Codex's model, context window and usage windows from its rollout", () => {
    const h = home();
    codex(h, [
      { timestamp: "2026-12-05T14:00:00Z", type: "session_meta", payload: { id: "x", cwd: folder } },
      { timestamp: "2026-12-05T14:00:01Z", type: "turn_context", payload: { cwd: folder, model: "gpt-5.5-codex" } },
      { timestamp: "2026-12-05T14:59:00Z", type: "event_msg", payload: { type: "token_count",
        info: { last_token_usage: { input_tokens: 61_000, cached_input_tokens: 50_000, output_tokens: 900 }, model_context_window: 272_000 },
        rate_limits: { primary: { used_percent: 42, window_minutes: 300, resets_in_seconds: 3600 }, secondary: { used_percent: 9, window_minutes: 10080 } } } },
    ]);
    const s = codexSession(folder, { HOME: h }, now);
    expect(s).toMatchObject({ runtime: "codex", model: "gpt-5.5-codex", context_used: 61_000, context_limit: 272_000 });
    expect(s?.limits.map((l) => `${l.name} ${l.used_percent}`)).toEqual(["5h 42", "1w 9"]);
    expect(s?.limits[0]?.resets_at).toBe("2026-12-05T15:59:00.000Z");
    expect(codexSession("/elsewhere", { HOME: h }, now)).toBeNull();
  });

  it("picks the session written to most recently, and finds none without a home", () => {
    const h = home();
    claude(h, [{ type: "assistant", cwd: folder, message: { model: "claude-opus-5-5", usage: { input_tokens: 5 } } }], now - 60_000);
    codex(h, [
      { type: "session_meta", payload: { cwd: folder } },
      { type: "turn_context", payload: { cwd: folder, model: "gpt-5.5" } },
    ], now - 1000);
    expect(liveAgentSession(folder, { HOME: h }, now)?.runtime).toBe("codex");
    expect(liveAgentSession(folder, {}, now)).toBeNull();
  });
});
