/**
 * The unabridged run, read from the raw log (the card terminal's "Full" view).
 *
 * Each raw log line is one line of the agent CLI's output: Claude Code `stream-json`, Codex
 * `exec --json`, Antigravity's own `{"event": ...}` shape, or plain text and stderr. The daemon's
 * normalizers (daemon/internal/runner/events.go, adapter_agy.go) keep only a clipped summary of each
 * event; this reads the same shapes but keeps everything the line holds: the whole assistant text,
 * every tool call's whole input, every tool result in full.
 *
 * Pure and total: any line becomes at least one entry, and a line that is not recognised is kept
 * verbatim as a "raw" entry. Nothing is dropped silently. The result is plain data; the view draws
 * it as text nodes only, because agent output is untrusted.
 */

export type EntryKind =
  | "text" // what the agent said
  | "thinking" // its reasoning, where the CLI reports it
  | "tool_call" // a tool call with its whole input
  | "tool_result" // that tool's output, with ok or failed
  | "file_change" // files the agent changed
  | "user" // text sent to the agent (the prompt, or a note back to it)
  | "usage" // token counts and the run's closing report, shown muted
  | "notice" // a start or a step marker, shown muted
  | "error"
  | "unknown" // valid JSON of a kind this does not read; one muted line, the JSON behind a button
  | "raw"; // a line that is not a recognised event, shown exactly as logged

export interface TranscriptEntry {
  /** Stable across polls even when the server drops the oldest lines: a hash of the line, its repeat number, and which entry of it. */
  key: string;
  /** Zero-based index of the log line this came from. */
  line: number;
  kind: EntryKind;
  /** The body, in full. */
  text: string;
  /** A short heading: the tool and its target. */
  title?: string | undefined;
  /** Links a tool result to its call. */
  callId?: string | undefined;
  /** For a tool result: true succeeded, false failed, undefined not reported. */
  ok?: boolean | undefined;
  /** For a tool call with an id: whether a result with that id is in the log. */
  answered?: boolean | undefined;
  /** For a tool result with an id: its call is not in the log (the log was trimmed). */
  orphan?: boolean | undefined;
  /** The tool's name, on a call and on the result that answers it. */
  tool?: string | undefined;
  /** The body is a diff: lines starting "+ " or "- " (an edit) or "+", "-", "@@" (a patch). Only set by the model, from the tool, never guessed from the text. */
  diff?: boolean | undefined;
  /** A short fact beside the result, such as "exit code 2". */
  detail?: string | undefined;
  /** The server cuts a log line at this many characters; a cut line is cut mid-JSON. */
  clipped?: boolean | undefined;
}

/** The API keeps at most this many characters of each log line (services/api/src/work.ts). */
export const SERVER_LINE_LIMIT = 4000;

type Rec = Record<string, unknown>;
type Draft = Omit<TranscriptEntry, "key" | "line">;

const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (r: Rec | undefined, k: string): string => (typeof r?.[k] === "string" ? (r[k] as string) : "");
const num = (r: Rec | undefined, k: string): number | undefined => (typeof r?.[k] === "number" ? (r[k] as number) : undefined);
const arr = (r: Rec | undefined, k: string): unknown[] => (Array.isArray(r?.[k]) ? (r![k] as unknown[]) : []);
const pretty = (v: unknown): string => {
  try {
    return JSON.stringify(v, null, 2) ?? "";
  } catch {
    return String(v);
  }
};

function tokens(input?: number, output?: number, cached?: number): string {
  const parts: string[] = [];
  if (input !== undefined) parts.push(`${input} input`);
  if (output !== undefined) parts.push(`${output} output`);
  const base = parts.length ? `${parts.join(" and ")} tokens` : "token counts not reported";
  return cached ? `${base} (${cached} cached)` : base;
}

/** The headline and whole input of one tool call. */
export function describeTool(name: string, input: unknown): { title: string; body: string; diff?: true } {
  const r = isRec(input) ? input : undefined;
  const path = str(r, "file_path") || str(r, "notebook_path") || str(r, "path");
  const rest = (...omit: string[]) => {
    if (!r) return input === undefined ? "" : pretty(input);
    const kept = Object.fromEntries(Object.entries(r).filter(([k]) => !omit.includes(k)));
    return Object.keys(kept).length ? pretty(kept) : "";
  };
  const change = (oldText: string, newText: string) =>
    [...(oldText ? oldText.split("\n").map((l) => `- ${l}`) : []), ...(newText ? newText.split("\n").map((l) => `+ ${l}`) : [])].join("\n");
  switch (name) {
    case "Bash":
      return { title: str(r, "description") ? `Bash: ${str(r, "description")}` : "Bash", body: str(r, "command") || rest() };
    case "Read":
      return { title: `Read ${path}`.trim(), body: rest("file_path") };
    case "Write":
      return { title: `Write ${path}`.trim(), body: str(r, "content") };
    case "Edit":
      return { title: `Edit ${path}`.trim(), body: change(str(r, "old_string"), str(r, "new_string")) + (r?.["replace_all"] === true ? "\n(every match)" : ""), diff: true };
    case "MultiEdit":
      return {
        title: `Edit ${path}`.trim(),
        body: arr(r, "edits").map((e) => (isRec(e) ? change(str(e, "old_string"), str(e, "new_string")) : pretty(e))).join("\n---\n"),
        diff: true,
      };
    case "WebSearch":
      return { title: "WebSearch", body: str(r, "query") || rest() };
    case "WebFetch":
      return { title: `WebFetch ${str(r, "url")}`.trim(), body: str(r, "prompt") || rest("url") };
    default: {
      // A patch tool (Codex's apply_patch, or any tool that takes a `patch` or `diff` text).
      const patch = typeof input === "string" && /patch/i.test(name) ? input : str(r, "patch") || str(r, "diff");
      if (patch) return { title: name || "tool call", body: patch, diff: true };
      return { title: name || "tool call", body: input === undefined ? "" : typeof input === "string" ? input : pretty(input) };
    }
  }
}

function call(callId: string | undefined, tool: string, input: unknown): Draft {
  const { title, body, diff } = describeTool(tool, input);
  return { kind: "tool_call", callId, tool, title, text: body, ...(diff ? { diff } : {}) };
}

/** A tool_result's content: a string, or a list of blocks. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        if (typeof b === "string") return b;
        if (isRec(b) && typeof b["text"] === "string") return b["text"];
        if (isRec(b) && typeof b["type"] === "string") return `[${b["type"]}]`;
        return pretty(b);
      })
      .join("\n");
  }
  return content === undefined || content === null ? "" : pretty(content);
}

function claude(ev: Rec, typ: string): Draft[] | null {
  const out: Draft[] = [];
  switch (typ) {
    case "system":
      return [{ kind: "unknown", title: labelOf(ev), text: pretty(ev) }];
    case "assistant": {
      const msg = isRec(ev["message"]) ? ev["message"] : undefined;
      for (const c of arr(msg, "content")) {
        const b = isRec(c) ? c : undefined;
        switch (str(b, "type")) {
          case "text":
            if (str(b, "text").trim()) out.push({ kind: "text", text: str(b, "text") });
            break;
          case "thinking":
            out.push({ kind: "thinking", text: str(b, "thinking") || str(b, "text") });
            break;
          case "redacted_thinking":
            out.push({ kind: "thinking", text: "(the agent's reasoning was not shared)" });
            break;
          case "tool_use": {
            const name = str(b, "name");
            out.push(call(str(b, "id") || undefined, name, b?.["input"]));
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
      if (usage) bits.push(`in all, ${tokens(num(usage, "input_tokens"), num(usage, "output_tokens"), num(usage, "cache_read_input_tokens"))}`);
      out.push({ kind: "usage", text: bits.join(" · ") });
      return out;
    }
  }
  return null;
}

function codex(ev: Rec, typ: string): Draft[] | null {
  switch (typ) {
    case "thread.started":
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
          if (!done) return typ === "item.started" ? [{ kind: "tool_call", callId: id, tool: "command", title: "Run a command", text: str(item, "command") }] : [];
          const code = num(item, "exit_code");
          const ok = str(item, "status") === "completed" && (code === undefined || code === 0);
          return [{ kind: "tool_result", callId: id, tool: "command", ok, text: str(item, "aggregated_output"), ...(code !== undefined ? { detail: `exit code ${code}` } : {}) }];
        }
        case "file_change": {
          if (!done) return [];
          const lines = arr(item, "changes").map((c) => (isRec(c) ? `${str(c, "kind") || "changed"} ${str(c, "path")}`.trim() : pretty(c)));
          return [{ kind: "file_change", text: lines.join("\n") || "A file changed", ...(str(item, "status") === "failed" ? { ok: false } : {}) }];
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

function agy(ev: Rec, state: { deltas: Map<number, Draft>; fresh?: { index: number; draft: Draft } | undefined }): Draft[] | "merged" | null {
  switch (str(ev, "event")) {
    case "init": {
      const init = isRec(ev["init"]) ? ev["init"] : undefined;
      return [{ kind: "notice", text: `Started${str(init, "model") ? ` (${str(init, "model")})` : ""}` }];
    }
    case "step_update": {
      const s = isRec(ev["step_update"]) ? ev["step_update"] : undefined;
      if (!s) return null;
      const index = num(s, "step_index") ?? -1;
      const type = str(s, "step_type");
      const stepState = str(s, "state");
      if (type === "tool") {
        const info = isRec(s["tool_info"]) ? s["tool_info"] : undefined;
        const name = str(s, "tool_name") || str(info, "name");
        const callId = `step-${index}`;
        if (stepState === "ACTIVE") return [call(callId, name, info?.["parameters"])];
        const err = isRec(info?.["error"]) ? str(info["error"], "message") : "";
        if (stepState === "DONE") return [{ kind: "tool_result", callId, tool: name || undefined, ok: true, text: "" }];
        if (stepState === "ERROR") return [{ kind: "tool_result", callId, tool: name || undefined, ok: false, text: err }];
        return [{ kind: "notice", text: `Step ${index}: ${name || "tool"} ${stepState.toLowerCase()}`.trim() }];
      }
      const delta = str(s, "text_delta");
      if (delta) {
        const held = state.deltas.get(index);
        if (held) {
          held.text += delta;
          return "merged";
        }
        const draft: Draft = { kind: /think|reason/i.test(type) ? "thinking" : "text", text: delta };
        state.fresh = { index, draft };
        return [draft];
      }
      return [{ kind: "notice", text: `Step ${index}: ${type || "step"} ${stepState.toLowerCase()}`.trim() }];
    }
    case "result": {
      const r = isRec(ev["result"]) ? ev["result"] : undefined;
      if (!r) return null;
      const out: Draft[] = [];
      const response = str(r, "response");
      const spoken = [...state.deltas.values()].some((d) => d.kind === "text" && d.text.trim() === response.trim());
      if (response.trim() && !spoken) out.push({ kind: "text", text: response });
      const bad = str(r, "status") !== "SUCCESS" || str(r, "finished_reason") !== "";
      if (bad) out.push({ kind: "error", text: [str(r, "error"), str(r, "finished_reason")].filter(Boolean).join(" ") || `Antigravity reported ${str(r, "status") || "no status"}` });
      const u = isRec(r["usage"]) ? r["usage"] : undefined;
      out.push({ kind: "usage", text: `${bad ? "Failed" : "Finished"}${u ? ` · in all, ${tokens(num(u, "input_tokens"), num(u, "output_tokens"), num(u, "cache_read_tokens"))}` : ""}` });
      return out;
    }
  }
  return null;
}

const SIMPLE_ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };

/** Decode a JSON string body from index i (after the opening quote), as far as it is complete. */
function readString(s: string, i: number): { value: string; end: boolean } {
  let out = "";
  let end = false;
  for (; i < s.length; i++) {
    const c = s[i]!;
    if (c === '"') {
      end = true;
      break;
    }
    if (c !== "\\") {
      out += c;
      continue;
    }
    const n = s[i + 1];
    if (n === undefined) break;
    const simple = SIMPLE_ESCAPES[n];
    if (simple !== undefined) {
      out += simple;
      i++;
      continue;
    }
    if (n === "u" && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 2, i + 6))) {
      out += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16));
      i += 5;
      continue;
    }
    break; // a half escape at the cut: leave it out rather than guess
  }
  // A cut can fall between the two halves of a character outside the basic plane.
  if (!end && /[\ud800-\udbff]$/.test(out)) out = out.slice(0, -1);
  return { value: out, end };
}

/** The string value of `"key":"..."` at or after `from`, in compact JSON as the CLIs write it. */
function field(s: string, key: string, from = 0): { value: string; end: boolean; at: number } | undefined {
  const marker = `"${key}":"`;
  const at = s.indexOf(marker, from);
  if (at < 0) return undefined;
  return { ...readString(s, at + marker.length), at };
}

/** The leading `"key":"string"` pairs of an object body that starts at i; stops at the first value that is not a string or number. */
function leadingPairs(s: string, i: number): Rec {
  const out: Rec = {};
  for (;;) {
    while (i < s.length && /[\s,]/.test(s[i]!)) i++;
    if (s[i] !== '"') return out;
    const k = readString(s, i + 1);
    if (!k.end) return out;
    i += k.value.length + 2;
    // Escapes make the decoded key shorter than its source; keys here are plain words.
    while (s[i] === " " || s[i] === ":") i++;
    if (s[i] === '"') {
      const v = readString(s, i + 1);
      out[k.value] = v.value;
      if (!v.end) return out;
      // Find the closing quote again to continue after the value.
      let j = i + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === "\\" ? 2 : 1;
      i = j + 1;
    } else {
      const m = /^(-?\d+(\.\d+)?|true|false|null)/.exec(s.slice(i, i + 24));
      if (!m) return out;
      out[k.value] = m[1] === "true" ? true : m[1] === "false" ? false : m[1] === "null" ? null : Number(m[1]);
      i += m[1]!.length;
    }
  }
}

/**
 * A JSON line the server cut at its limit no longer parses. Read what is plainly there (the event's
 * type, the tool, the call id, the text or command up to the cut) and give the entry it would have
 * been, marked clipped. Nothing is filled in beyond the cut. Null when nothing can be read.
 */
function salvage(line: string): Draft[] | null {
  const type = field(line, "type");
  if (!type?.end) return null;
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
          return call(id?.end ? id.value : undefined, name?.end ? name.value : "", open >= 0 ? leadingPairs(line, open + 9) : undefined);
        },
      });
    }
    if (found.length === 0) return null;
    const drafts = found.sort((a, b) => a.at - b.at).map((f) => f.make());
    drafts[drafts.length - 1]!.clipped = true;
    return drafts;
  }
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
      if (!done) return [{ kind: "tool_call", callId, tool: "command", title: "Run a command", text: command?.value ?? "", clipped: true }];
      const code = /"exit_code":(-?\d+)/.exec(line);
      return [{
        kind: "tool_result", callId, tool: "command", text: field(line, "aggregated_output", item)?.value ?? "", clipped: true,
        ...(code ? { ok: code[1] === "0", detail: `exit code ${code[1]}` } : {}),
      }];
    }
  }
  return null;
}

/**
 * What a terminal would show, as plain text: colour and cursor sequences (CSI), titles and links
 * (OSC, including OSC 8 hyperlinks, whose visible text stays), other short escapes and backspaces go;
 * and a line redrawn with carriage returns (a progress bar) keeps its last version.
 */
export function plainTerminal(text: string): string {
  if (!text.includes("\x1b") && !text.includes("\r") && !text.includes("\b")) return text;
  const cleaned = text
    // OSC ends at BEL or ESC \; one cut off at the end of the line has no end, so it goes to the end.
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[()#][0-9A-Za-z]/g, "")
    .replace(/\x1b[=>78MDEHc]/g, "")
    .replace(/\x1b$/, "");
  return cleaned
    .split("\n")
    .map((line) => {
      const segments = line.replace(/\r+$/, "").split("\r");
      let last = segments.at(-1) ?? "";
      while (/[^\n]\x08/.test(last)) last = last.replace(/[^\n]\x08/, "");
      return last.replace(/\x08/g, "");
    })
    .join("\n");
}

/** A small, fast hash of a line; with the line's repeat number it names an entry across polls. */
function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

function labelOf(ev: Rec): string {
  return [str(ev, "type") || str(ev, "event") || "unrecognised line", str(ev, "subtype")].filter(Boolean).join(" · ");
}

/** Turn the raw log into transcript entries, in order. Every line gives at least one. */
export function transcript(lines: readonly string[]): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  const state: { deltas: Map<number, Draft>; fresh?: { index: number; draft: Draft } | undefined } = { deltas: new Map() };
  const heads = new Map<string, TranscriptEntry>();
  const seen = new Map<string, number>();
  lines.forEach((line, index) => {
    let drafts: Draft[] | "merged" | null = null;
    let clipped = false;
    const trimmed = line.trim();
    if (trimmed.startsWith("{")) {
      let ev: unknown;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        clipped = line.length >= SERVER_LINE_LIMIT;
        if (clipped) drafts = salvage(trimmed);
      }
      if (isRec(ev)) {
        const typ = str(ev, "type");
        drafts = (typ ? claude(ev, typ) ?? codex(ev, typ) : null) ?? (str(ev, "event") ? agy(ev, state) : null);
        if (drafts !== "merged" && (!drafts || drafts.length === 0)) drafts = [{ kind: "unknown", title: labelOf(ev), text: pretty(ev) }];
      }
    }
    if (drafts === "merged") return;
    if (!drafts || drafts.length === 0) drafts = [{ kind: "raw", text: line, ...(clipped ? { clipped } : {}) }];
    const h = hash(line);
    const repeat = seen.get(h) ?? 0;
    seen.set(h, repeat + 1);
    drafts.forEach((d, n) => {
      if (d.kind !== "unknown") d.text = plainTerminal(d.text);
      const entry: TranscriptEntry = { key: `${h}.${repeat}.${n}`, line: index, ...d };
      // Later text deltas of the same step grow this entry, not the draft it was copied from.
      if (state.fresh?.draft === d) {
        state.deltas.set(state.fresh.index, entry);
        state.fresh = undefined;
      }
      if (entry.kind === "tool_call" && entry.callId) heads.set(entry.callId, entry);
      entries.push(entry);
    });
  });
  // A result names its tool from the call it answers; a call and a result with no partner say so.
  const answered = new Set<string>();
  for (const e of entries) {
    if (e.kind === "tool_result" && e.callId) {
      answered.add(e.callId);
      const head = heads.get(e.callId);
      if (head) e.tool = head.tool ?? e.tool;
      else e.orphan = true;
    }
  }
  for (const e of entries) if (e.kind === "tool_call" && e.callId) e.answered = answered.has(e.callId);
  return entries;
}
