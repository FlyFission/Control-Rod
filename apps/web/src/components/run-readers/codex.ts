/** Codex `exec --json` (daemon/internal/runner/adapter_codex.go). */
import { arr, field, isRec, num, pretty, resultText, str, unwrapShell } from "./shared.js";
import type { Draft, ReaderState, Rec, RunReader } from "./types.js";

/** A command as a tool call: the command inside a shell wrapper when the whole string is one, with the string as logged kept. */
function commandCall(callId: string | undefined, command: string, clipped = false): Draft {
  const wrapped = unwrapShell(command);
  return {
    kind: "tool_call", callId, tool: "command", title: "Run a command", text: wrapped ? wrapped.inner : command,
    ...(wrapped ? { via: wrapped.via, original: command } : {}), ...(clipped ? { clipped } : {}),
  };
}

function readCodex(ev: Rec, state: ReaderState): Draft[] | "merged" | null {
  const typ = str(ev, "type");
  switch (typ) {
    case "thread.started":
      if (str(ev, "cwd")) state.cwd = str(ev, "cwd");
      return [{ kind: "notice", text: "Conversation started" }];
    case "turn.started":
      return [{ kind: "notice", text: "Turn started" }];
    case "turn.completed": {
      return [{ kind: "notice", text: "Turn finished" }];
    }
    case "turn.failed": {
      const e = isRec(ev["error"]) ? ev["error"] : undefined;
      return [{ kind: "error", text: str(e, "message") || "The turn failed." }];
    }
    case "error":
      return [{ kind: "error", text: str(ev, "message") || "An error" }];
    case "item.started":
    case "item.updated":
    case "item.completed": {
      const item = isRec(ev["item"]) ? ev["item"] : undefined;
      const done = typ === "item.completed";
      const id = str(item, "id") || undefined;
      switch (str(item, "type")) {
        case "agent_message":
          return done && str(item, "text").trim() ? [{ kind: "text", text: str(item, "text") }] : [];
        case "reasoning":
          return done ? [{ kind: "thinking", text: str(item, "text") }] : [];
        case "command_execution": {
          if (!done) return typ === "item.started" ? [commandCall(id, str(item, "command"))] : [];
          const code = num(item, "exit_code");
          const ok = str(item, "status") === "completed" && (code === undefined || code === 0);
          return [{ kind: "tool_result", callId: id, tool: "command", ok, text: str(item, "aggregated_output"), ...(code !== undefined ? { detail: `exit code ${code}` } : {}) }];
        }
        case "file_change": {
          const lines = arr(item, "changes").map((c) => (isRec(c) ? `${str(c, "kind") || "changed"} ${str(c, "path")}`.trim() : pretty(c)));
          const draft: Draft = { kind: "file_change", text: lines.join("\n") || "A file changed", ...(done && str(item, "status") === "failed" ? { ok: false } : {}) };
          // Started and completed are one entry: the first draws it, the second updates it in place.
          const held = id ? state.items.get(id) : undefined;
          if (held) {
            Object.assign(held, draft);
            return "merged";
          }
          if (id) state.freshItem = { id, draft };
          return [draft];
        }
        case "web_search":
          return done
            ? [{ kind: "tool_result", callId: id, tool: "web_search", ok: true, text: "" }]
            : [{ kind: "tool_call", callId: id, tool: "web_search", title: "Search the web", text: str(item, "query") }];
        case "mcp_tool_call": {
          const name = `${str(item, "server")}.${str(item, "tool")}`;
          if (!done) return typ === "item.started" ? [{ kind: "tool_call", callId: id, tool: name, title: name, text: item?.["arguments"] === undefined ? "" : pretty(item["arguments"]) }] : [];
          const failed = str(item, "status") === "failed" || isRec(item?.["error"]);
          const err = isRec(item?.["error"]) ? str(item["error"], "message") : "";
          return [{ kind: "tool_result", callId: id, ok: !failed, text: err || (item?.["result"] === undefined ? "" : resultText(isRec(item["result"]) ? item["result"]["content"] ?? item["result"] : item["result"])) }];
        }
        case "todo_list":
          return [{ kind: "notice", text: `Plan: ${arr(item, "items").map((i) => (isRec(i) ? `${i["completed"] === true ? "[x]" : "[ ]"} ${str(i, "text")}` : pretty(i))).join("; ")}` }];
        case "error":
          return done ? [{ kind: "error", text: str(item, "message") || "An error" }] : [];
      }
    }
  }
  return null;
}

/** The same cut-line salvage as Claude's, for Codex items. */
function salvageCodex(line: string): Draft[] | null {
  const type = field(line, "type");
  if (!type?.end) return null;
  if (type.value === "item.started" || type.value === "item.completed") {
    const item = line.indexOf('"item":{');
    if (item < 0) return null;
    const kind = field(line, "type", item);
    const id = field(line, "id", item);
    const callId = id?.end ? id.value : undefined;
    const done = type.value === "item.completed";
    if (kind?.value === "agent_message" && done) {
      const text = field(line, "text", item);
      return text ? [{ kind: "text", text: text.value, clipped: true }] : null;
    }
    if (kind?.value === "command_execution") {
      const command = field(line, "command", item);
      if (!done) return [commandCall(callId, command?.value ?? "", true)];
      const code = /"exit_code":(-?\d+)/.exec(line);
      return [{
        kind: "tool_result", callId, tool: "command", text: field(line, "aggregated_output", item)?.value ?? "", clipped: true,
        ...(code ? { ok: code[1] === "0", detail: `exit code ${code[1]}` } : {}),
      }];
    }
  }
  return null;
}
export const codexReader: RunReader = { runtime: "codex", read: (ev, state) => readCodex(ev, state), salvage: salvageCodex };
