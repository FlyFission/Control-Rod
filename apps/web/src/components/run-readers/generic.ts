/**
 * The reader for any JSON line no CLI-specific reader recognised: a CLI added since, a new event of
 * a known one, or a runtime with no reader (see GENERIC_RUNTIMES in index.ts).
 *
 * It guesses from common field names, and every guess is marked `guessed` and keeps the line's JSON in
 * `raw`, so the view can say "guessed" and show what the line said. It never claims more than a field
 * plainly holds: an error field is an error, a tool name beside an input is a call, a text field is
 * text. A line with none of these is an `unknown` entry: one muted line, the JSON behind a button.
 */
import { call, isRec, labelOf, pretty, str } from "./shared.js";
import type { Draft, Rec, RunReader } from "./types.js";

const TEXT_KEYS = ["text", "message", "content", "delta", "response", "output"] as const;
const TOOL_KEYS = ["toolName", "tool_name", "tool", "name"] as const;
const INPUT_KEYS = ["input", "args", "arguments", "parameters"] as const;

function firstString(ev: Rec, keys: readonly string[]): string {
  for (const k of keys) {
    const v = ev[k];
    if (typeof v === "string" && v.trim()) return v;
  }
  return "";
}

export function guess(ev: Rec): Draft | null {
  const err = ev["error"];
  const errText = typeof err === "string" ? err : isRec(err) ? str(err, "message") : "";
  if (errText.trim()) return { kind: "error", text: errText };
  const kindWord = `${str(ev, "type")} ${str(ev, "event")} ${str(ev, "level")}`.toLowerCase();
  const text = firstString(ev, TEXT_KEYS);
  if (/\berror\b/.test(kindWord) && text) return { kind: "error", text };
  const tool = firstString(ev, TOOL_KEYS);
  const inputKey = INPUT_KEYS.find((k) => k in ev);
  if (tool && inputKey) return call(firstString(ev, ["toolCallId", "tool_call_id", "callId", "call_id", "id"]) || undefined, tool, ev[inputKey]);
  if (text) return { kind: "text", text };
  return null;
}

export const genericReader: RunReader = {
  runtime: "generic",
  read(ev) {
    const g = guess(ev);
    if (g) return [{ ...g, guessed: true, raw: pretty(ev) }];
    return [{ kind: "unknown", title: labelOf(ev), text: pretty(ev) }];
  },
};
