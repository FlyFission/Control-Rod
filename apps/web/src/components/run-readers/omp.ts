/**
 * omp (Oh My Pi) RPC events (daemon/internal/runner/adapter_omp.go): message_end,
 * tool_execution_start, tool_execution_end, turn_end and error. The daemon accepts several spellings
 * of the same field (toolName / tool / name, isError / is_error); so does this.
 */
import { call, isRec, num, resultText, str, tokens, wholeInput } from "./shared.js";
import type { Draft, Rec, RunReader } from "./types.js";

const first = (r: Rec | undefined, ...keys: string[]): string => {
  for (const k of keys) {
    const v = str(r, k);
    if (v) return v;
  }
  return "";
};
const firstPresent = (r: Rec, ...keys: string[]): unknown => {
  for (const k of keys) if (k in r) return r[k];
  return undefined;
};
const flag = (r: Rec | undefined, ...keys: string[]): boolean => keys.some((k) => r?.[k] === true);
const errorText = (v: unknown): string => (typeof v === "string" ? v : isRec(v) ? str(v, "message") : "");

/** omp names its tools in lower case; these three read like Claude's, so they get the same headline. */
const TOOL_NAMES: Record<string, string> = { bash: "Bash", read: "Read", write: "Write" };

function usageLine(msg: Rec | undefined, ev: Rec, failed: boolean): Draft | null {
  const u = isRec(msg?.["usage"]) ? msg["usage"] : isRec(ev["usage"]) ? ev["usage"] : undefined;
  if (!u) return null;
  const input = wholeInput(num(u, "input"), num(u, "cacheRead"), num(u, "cacheWrite")) ?? num(u, "input_tokens") ?? num(u, "inputTokens");
  const output = num(u, "output") ?? num(u, "output_tokens") ?? num(u, "outputTokens");
  const cached = num(u, "cacheRead") ?? num(u, "cache_read_input_tokens") ?? num(u, "cached_input_tokens");
  if (input === undefined && output === undefined && cached === undefined) return null;
  return { kind: "usage", text: `${failed ? "Turn failed" : "Turn finished"} · ${tokens(input, output, cached)}` };
}

function readOmp(ev: Rec): Draft[] | null {
  const msg = isRec(ev["message"]) ? ev["message"] : undefined;
  switch (str(ev, "type")) {
    case "message_end": {
      const role = str(msg, "role").toLowerCase();
      if (role !== "" && role !== "assistant" && role !== "user") return null; // tool results are shown from tool_execution_end
      const text = (msg ? resultText(msg["content"]) : "") || str(msg, "text") || str(ev, "text");
      const out: Draft[] = [];
      if (text.trim()) out.push({ kind: role === "user" ? "user" : "text", text });
      const u = usageLine(msg, ev, false);
      if (u) out.push(u);
      return out;
    }
    case "tool_execution_start": {
      const name = first(ev, "toolName", "tool", "name");
      return [call(first(ev, "toolCallId", "callId", "call_id", "id") || undefined, TOOL_NAMES[name.toLowerCase()] ?? name, firstPresent(ev, "args", "input", "arguments"))];
    }
    case "tool_execution_end": {
      const name = first(ev, "toolName", "tool", "name");
      const failed = flag(ev, "isError", "is_error");
      const body = failed ? errorText(ev["error"]) || resultText(ev["result"]) || str(ev, "message") : ev["result"] === undefined ? "" : resultText(ev["result"]);
      return [{ kind: "tool_result", callId: first(ev, "toolCallId", "callId", "call_id", "id") || undefined, tool: TOOL_NAMES[name.toLowerCase()] ?? (name || undefined), ok: !failed, text: body }];
    }
    case "turn_end": {
      const failed = flag(ev, "isError", "is_error") || str(ev, "stopReason") === "error" || str(msg, "stopReason") === "error";
      const why = errorText(ev["error"]) || str(msg, "errorMessage");
      const out: Draft[] = [];
      if (failed || why) out.push({ kind: "error", text: why || "The turn failed." });
      const closing = usageLine(msg, ev, failed || !!why) ?? (failed || why ? null : ({ kind: "notice", text: "Turn finished" } as const));
      if (closing) out.push(closing);
      return out;
    }
    case "error":
      return [{ kind: "error", text: errorText(ev["error"]) || str(ev, "message") || "An error" }];
  }
  return null;
}

export const ompReader: RunReader = { runtime: "omp", read: readOmp };
