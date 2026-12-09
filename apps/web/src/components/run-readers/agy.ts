/** Antigravity's own `{"event": ...}` stream (daemon/internal/runner/adapter_agy.go). */
import { call, isRec, num, str, tokens } from "./shared.js";
import type { Draft, Rec, ReaderState, RunReader } from "./types.js";

function readAgy(ev: Rec, state: ReaderState): Draft[] | "merged" | null {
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

export const agyReader: RunReader = { runtime: "agy", read: readAgy };
