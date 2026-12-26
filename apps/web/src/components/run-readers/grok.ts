/**
 * Grok, through the daemon's bridge (daemon/internal/runner/adapter_grok.go, grok_bridge_unix.go).
 * Every line is `{"grok_bridge": "<kind>", ...}`; kinds are init, tool, message and result.
 * A kind not listed is left to the generic reader.
 */
import { call, isRec, num, str, tokens } from "./shared.js";
import type { Draft, Rec, RunReader } from "./types.js";

function readGrok(ev: Rec): Draft[] | null {
  const kind = str(ev, "grok_bridge");
  if (!kind) return null;
  switch (kind) {
    case "init":
      return [{ kind: "notice", text: `Started${str(ev, "model") ? ` (${str(ev, "model")})` : ""}` }];
    case "message":
      return str(ev, "text").trim() ? [{ kind: "text", text: str(ev, "text") }] : [];
    case "tool": {
      const id = str(ev, "id") || undefined;
      const name = str(ev, "name");
      const state = str(ev, "state");
      if (state === "start") return [call(id, name, ev["input"])];
      if (state === "done" || state === "error") return [{ kind: "tool_result", callId: id, tool: name || undefined, ok: state === "done", text: str(ev, "text") }];
      return null;
    }
    case "result": {
      const out: Draft[] = [];
      const failed = ev["ok"] !== true;
      if (failed) out.push({ kind: "error", text: str(ev, "reason") || "Grok stopped before finishing" });
      const u = isRec(ev["usage"]) ? ev["usage"] : undefined;
      out.push({ kind: "usage", text: `${failed ? "Failed" : "Finished"}${u ? ` · in all, ${tokens(num(u, "input_tokens"), num(u, "output_tokens"), num(u, "cache_read_tokens"))}` : ""}` });
      return out;
    }
  }
  return null;
}

export const grokReader: RunReader = { runtime: "grok", read: readGrok };
