import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { claudeProjectName, claudeSession, codexSession, grokSession, liveAgentSession, opencodeSession } from "../src/agent-sessions.js";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");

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

  it("reads opencode's model and context from its database, current tables and older ones", () => {
    const h = home();
    const dir = join(h, ".local", "share", "opencode");
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, "opencode.db"));
    db.exec(`CREATE TABLE session_v2 (id TEXT, directory TEXT, parent_id TEXT, model TEXT, time_updated INTEGER);
             CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, seq INTEGER, data TEXT);`);
    db.prepare("INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?)").run("s1", folder, null, JSON.stringify({ id: "kimi-k3", providerID: "moonshot" }), now - 5000);
    db.prepare("INSERT INTO session_v2 VALUES (?, ?, ?, ?, ?)").run("s2", folder, "s1", JSON.stringify({ id: "subagent-model" }), now);
    db.prepare("INSERT INTO session_message VALUES (?, ?, ?, ?, ?)").run("m1", "s1", "assistant", 1, JSON.stringify({ tokens: { input: 100, output: 5, reasoning: 0, cache: { read: 40_000, write: 900 } } }));
    db.close();
    utimesSync(join(dir, "opencode.db"), now / 1000, now / 1000);
    expect(opencodeSession(folder, { HOME: h }, now)).toMatchObject({ runtime: "opencode", model: "kimi-k3", context_used: 41_000 });
    expect(opencodeSession("/elsewhere", { HOME: h }, now)).toBeNull();
    expect(opencodeSession(folder, { HOME: h }, now + 2 * 3600_000)).toBeNull();

    const old = home();
    const oldDb = join(old, "oc.db");
    const d2 = new DatabaseSync(oldDb);
    d2.exec(`CREATE TABLE session (id TEXT, directory TEXT, parent_id TEXT, time_updated INTEGER);
             CREATE TABLE message (id TEXT, session_id TEXT, time_created INTEGER, data TEXT);`);
    d2.prepare("INSERT INTO session VALUES (?, ?, ?, ?)").run("s1", folder, null, now - 1000);
    d2.prepare("INSERT INTO message VALUES (?, ?, ?, ?)").run("m1", "s1", 1, JSON.stringify({ role: "assistant", modelID: "glm-5", tokens: { input: 7, cache: { read: 3, write: 0 } } }));
    d2.close();
    utimesSync(oldDb, now / 1000, now / 1000);
    expect(opencodeSession(folder, { OPENCODE_DB: oldDb }, now)).toMatchObject({ model: "glm-5", context_used: 10 });
  });

  it("reads Grok's model and context from its session folder", () => {
    const h = home();
    const at = join(h, ".grok", "sessions", encodeURIComponent(folder), "0b8f-session");
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "summary.json"), JSON.stringify({ current_model_id: "grok-build-0.1", updated_at: "2026-12-05T14:59:00Z" }));
    writeFileSync(join(at, "signals.json"), JSON.stringify({ contextTokensUsed: 52_000, modelsUsed: ["grok-build-0.1"] }));
    expect(grokSession(folder, { HOME: h }, Date.now())).toMatchObject({ runtime: "grok", model: "grok-build-0.1", context_used: 52_000 });
    expect(grokSession("/elsewhere", { HOME: h }, Date.now())).toBeNull();
    // Without signals, the last finished turn's input.
    writeFileSync(join(at, "signals.json"), "{}");
    writeFileSync(join(at, "updates.jsonl"), JSON.stringify({ params: { update: { sessionUpdate: "turn_completed" } }, usage: { inputTokens: 9_000 } }) + "\n");
    expect(grokSession(folder, { HOME: h }, Date.now())?.context_used).toBe(9_000);
    // Files it cannot read are no session, so they never hide a readable agent.
    writeFileSync(join(at, "summary.json"), "{not json");
    writeFileSync(join(at, "updates.jsonl"), "garbage\n");
    expect(grokSession(folder, { HOME: h }, Date.now())).toBeNull();
  });
});
