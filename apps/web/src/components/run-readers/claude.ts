/** Claude Code `--output-format stream-json` (daemon/internal/runner/adapter_claude.go). */
import { arr, call, field, labelOf, leadingPairs, num, pretty, readString, resultText, str, tokens, isRec, wholeInput } from "./shared.js";
import type { Draft, ReaderState, Rec, RunReader } from "./types.js";

/** Seconds since 1970 as "2026-12-14 07:00 UTC", the same in every locale. */
const utc = (seconds: number): string => new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

const joined = (...parts: (string | undefined | false)[]): string => parts.filter(Boolean).join(" · ");

/** Claude's `system` lines that are known: one muted line each, the line's JSON behind a button. */
function readSystem(ev: Rec, state: ReaderState): Draft[] | null {
  const subtype = str(ev, "subtype");
  switch (subtype) {
    case "init":
      if (str(ev, "cwd")) state.cwd = str(ev, "cwd");
      return [{ kind: "notice", text: joined("Session started", str(ev, "model"), str(ev, "permissionMode") && `${str(ev, "permissionMode")} mode`), raw: pretty(ev) }];
    case "hook_started":
      return [{ kind: "notice", text: joined("Hook started", str(ev, "hook_name") || str(ev, "hook_event")), raw: pretty(ev) }];
    case "hook_response": {
      const code = num(ev, "exit_code");
      return [{ kind: "notice", text: joined("Hook finished", str(ev, "hook_name") || str(ev, "hook_event"), str(ev, "outcome"), code !== undefined && `exit code ${code}`), raw: pretty(ev) }];
    }
    case "thinking_tokens": {
      const n = num(ev, "estimated_tokens");
      if (n === undefined) return null;
      return [{ kind: "notice", text: `Thinking · about ${n} tokens`, detail: `about ${n} tokens`, foldsInto: "thinking" }];
    }
  }
  return null;
}

function readClaude(ev: Rec, state: ReaderState): Draft[] | null {
  const typ = str(ev, "type");
  const out: Draft[] = [];
  switch (typ) {
    case "system":
      return readSystem(ev, state) ?? [{ kind: "unknown", title: labelOf(ev), text: pretty(ev) }];
    case "rate_limit_event": {
      const info = isRec(ev["rate_limit_info"]) ? ev["rate_limit_info"] : undefined;
      const reset = num(info, "resetsAt");
      return [{ kind: "notice", text: joined("Rate limit", str(info, "status"), str(info, "rateLimitType"), reset !== undefined && `resets ${utc(reset)}`), raw: pretty(ev) }];
    }
    case "assistant": {
      const msg = isRec(ev["message"]) ? ev["message"] : undefined;
      for (const c of arr(msg, "content")) {
        const b = isRec(c) ? c : undefined;
        switch (str(b, "type")) {
          case "text":
            if (str(b, "text").trim()) out.push({ kind: "text", text: str(b, "text") });
            break;
          case "thinking":
            out.push({ kind: "thinking", text: str(b, "thinking") || str(b, "text"), ...(num(ev, "thinking_duration_ms") !== undefined ? { detail: `${(num(ev, "thinking_duration_ms")! / 1000).toFixed(1)} s` } : {}) });
            break;
          case "redacted_thinking":
            out.push({ kind: "thinking", text: "(the agent's reasoning was not shared)" });
            break;
          case "tool_use": {
            const name = str(b, "name");
            out.push(call(str(b, "id") || undefined, name, b?.["input"], state.cwd));
            break;
          }
          default:
            out.push({ kind: "raw", text: pretty(c) });
        }
      }
      return out;
    }
    case "user": {
      const msg = isRec(ev["message"]) ? ev["message"] : undefined;
      const content = msg?.["content"];
      if (typeof content === "string") return content.trim() ? [{ kind: "user", text: content }] : out;
      for (const c of arr(msg, "content")) {
        const b = isRec(c) ? c : undefined;
        if (str(b, "type") === "tool_result") {
          const failed = b?.["is_error"] === true;
          out.push({ kind: "tool_result", callId: str(b, "tool_use_id") || undefined, ok: !failed, text: resultText(b?.["content"]) });
        } else if (str(b, "type") === "text") {
          if (str(b, "text").trim()) out.push({ kind: "user", text: str(b, "text") });
        } else out.push({ kind: "raw", text: pretty(c) });
      }
      return out;
    }
    case "result": {
      const failed = ev["is_error"] === true || str(ev, "subtype").startsWith("error");
      const usage = isRec(ev["usage"]) ? ev["usage"] : undefined;
      if (failed) out.push({ kind: "error", text: str(ev, "result") || `The run ended with ${str(ev, "subtype") || "an error"}.` });
      const bits = [failed ? "Failed" : "Finished"];
      const turns = num(ev, "num_turns");
      if (turns !== undefined) bits.push(`${turns} ${turns === 1 ? "turn" : "turns"}`);
      const ms = num(ev, "duration_ms");
      if (ms !== undefined) bits.push(`${(ms / 1000).toFixed(1)} s`);
      const cost = num(ev, "total_cost_usd");
      if (cost !== undefined) bits.push(`$${cost.toFixed(4)}`);
      if (usage) bits.push(`in all, ${tokens(wholeInput(num(usage, "input_tokens"), num(usage, "cache_read_input_tokens"), num(usage, "cache_creation_input_tokens")), num(usage, "output_tokens"), num(usage, "cache_read_input_tokens"))}`);
      out.push({ kind: "usage", text: bits.join(" · ") });
      return out;
    }
  }
  return null;
}

/**
 * A JSON line the server cut at its limit no longer parses. Read what is plainly there (the event's
 * type, the tool, the call id, the text or command up to the cut) and give the entry it would have
 * been, marked clipped. Nothing is filled in beyond the cut. Null when nothing can be read.
 */
function salvageClaude(line: string, state: ReaderState): Draft[] | null {
  const type = field(line, "type");
  if (!type?.end) return null;
  if (type.value === "system") {
    // The head of a cut system line still names it; the rest (the lists, the hook's output) is behind the button.
    const subtype = field(line, "subtype");
    const named = (key: string) => {
      const f = field(line, key);
      return f?.end ? f.value : "";
    };
    let text: string;
    if (subtype?.value === "init") {
      if (named("cwd")) state.cwd = named("cwd");
      text = joined("Session started", named("model"), named("permissionMode") && `${named("permissionMode")} mode`);
    } else if (subtype?.value === "hook_started") text = joined("Hook started", named("hook_name") || named("hook_event"));
    else if (subtype?.value === "hook_response") text = joined("Hook finished", named("hook_name") || named("hook_event"));
    else return null;
    return [{ kind: "notice", text, raw: line, clipped: true }];
  }
  if (type.value === "user") {
    const block = line.indexOf('"type":"tool_result"');
    if (block < 0) return null;
    const id = field(line, "tool_use_id");
    const from = id?.at ?? block;
    const at = line.indexOf('"content":', from);
    let text = "";
    if (at >= 0) {
      const rest = line.slice(at + 10).trimStart();
      const open = line.length - rest.length;
      if (rest.startsWith('"')) text = readString(line, open + 1).value;
      else if (rest.startsWith("[")) text = field(line, "text", open)?.value ?? "";
    }
    const flag = /"is_error":(true|false)/.exec(line.slice(from));
    return [{ kind: "tool_result", callId: id?.end ? id.value : undefined, ok: flag ? flag[1] === "false" : undefined, text, clipped: true }];
  }
  if (type.value === "assistant") {
    const found: { at: number; make: () => Draft }[] = [];
    const t = line.indexOf('"type":"text","text":"');
    if (t >= 0) found.push({ at: t, make: () => ({ kind: "text", text: readString(line, t + 22).value }) });
    const k = line.indexOf('"type":"thinking","thinking":"');
    if (k >= 0) found.push({ at: k, make: () => ({ kind: "thinking", text: readString(line, k + 31).value }) });
    const u = line.indexOf('"type":"tool_use"');
    if (u >= 0) {
      found.push({
        at: u,
        make: () => {
          const name = field(line, "name", u);
          const id = field(line, "id", u);
          const open = line.indexOf('"input":{', u);
          return call(id?.end ? id.value : undefined, name?.end ? name.value : "", open >= 0 ? leadingPairs(line, open + 9) : undefined, state.cwd);
        },
      });
    }
    if (found.length === 0) return null;
    const drafts = found.sort((a, b) => a.at - b.at).map((f) => f.make());
    drafts[drafts.length - 1]!.clipped = true;
    return drafts;
  }
  return null;
}

export const claudeReader: RunReader = { runtime: "claude", read: (ev, state) => readClaude(ev, state), salvage: salvageClaude };
