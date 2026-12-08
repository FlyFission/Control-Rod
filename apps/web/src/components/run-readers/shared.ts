import type { Draft, Rec } from "./types.js";

export const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
export const str = (r: Rec | undefined, k: string): string => (typeof r?.[k] === "string" ? (r[k] as string) : "");
export const num = (r: Rec | undefined, k: string): number | undefined => (typeof r?.[k] === "number" ? (r[k] as number) : undefined);
export const arr = (r: Rec | undefined, k: string): unknown[] => (Array.isArray(r?.[k]) ? (r![k] as unknown[]) : []);
export const pretty = (v: unknown): string => {
  try {
    return JSON.stringify(v, null, 2) ?? "";
  } catch {
    return String(v);
  }
};

export function tokens(input?: number, output?: number, cached?: number): string {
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

export function call(callId: string | undefined, tool: string, input: unknown): Draft {
  const { title, body, diff } = describeTool(tool, input);
  return { kind: "tool_call", callId, tool, title, text: body, ...(diff ? { diff } : {}) };
}

/** A tool_result's content: a string, or a list of blocks. */
export function resultText(content: unknown): string {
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

const SIMPLE_ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", '"': '"', "\\": "\\", "/": "/" };

/** Decode a JSON string body from index i (after the opening quote), as far as it is complete. */
export function readString(s: string, i: number): { value: string; end: boolean } {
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
export function field(s: string, key: string, from = 0): { value: string; end: boolean; at: number } | undefined {
  const marker = `"${key}":"`;
  const at = s.indexOf(marker, from);
  if (at < 0) return undefined;
  return { ...readString(s, at + marker.length), at };
}

/** The leading `"key":"string"` pairs of an object body that starts at i; stops at the first value that is not a string or number. */
export function leadingPairs(s: string, i: number): Rec {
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

export function labelOf(ev: Rec): string {
  return [str(ev, "type") || str(ev, "event") || "unrecognised line", str(ev, "subtype")].filter(Boolean).join(" · ");
}

/** The `"type":"..."` of a compact JSON line, if it is complete. */
export function typeOf(line: string): string | undefined {
  const t = field(line, "type");
  return t?.end ? t.value : undefined;
}
