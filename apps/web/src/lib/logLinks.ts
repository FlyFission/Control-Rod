import { CODE_LANG } from "./format.js";

/**
 * The parts of one run log line a reader can press: web addresses, and file:line places such as
 * `src/app.ts:42` or `/work/card/src/app.ts:42:7` that compilers, test runners and agents print.
 */
export type LogPart =
  | { kind: "text"; text: string }
  | { kind: "url"; text: string; url: string }
  | { kind: "file"; text: string; path: string; line: number; column?: number };

/** Plain-text files an agent's log points at, beside the code files that are coloured. */
const TEXT_EXT = new Set(["md", "markdown", "mdx", "txt", "json", "jsonc", "csv", "tsv", "lock", "env", "log", "rst", "adoc", "cfg", "conf", "gradle", "ex", "exs", "zig", "dart", "scala", "clj", "erl", "hs", "ml", "r", "jl", "m", "mm", "vb", "pl", "cmake", "mk", "nix"]);

const URL_RE = /https?:\/\/[^\s"'<>`\\\])}]+/g;
// A path with a dot extension, then :line and an optional :column. A leading drive letter is allowed.
// Name runs are separated by one "/", "\\" or "." each, and a match starts only where a name run
// starts, so a long run with no colon fails in one pass instead of backtracking.
const FILE_RE = /(?<![\w/.\\@+~-])((?:[A-Za-z]:)?[/\\]?(?:[\w@+~-]+[./\\])*?[\w@+~-]+\.([A-Za-z][A-Za-z0-9]{0,9})):(\d{1,7})(?::(\d{1,5}))?(?![\w/])/g;

/** Lines longer than this are left plain: a log's long lines are encoded data, not places. */
export const LINK_MAX_CHARS = 2000;

/** Punctuation that ends a sentence around an address, not part of it. */
function trimUrl(u: string): string {
  return u.replace(/[.,;:!?'"]+$/, "");
}

/**
 * Whether a match names a file rather than a host and port (`example.com:443`): it has a folder in
 * it, or its extension is one a source file uses.
 */
function looksLikeFile(path: string, ext: string): boolean {
  const e = ext.toLowerCase();
  if (CODE_LANG[e] || TEXT_EXT.has(e)) return true;
  return /[/\\]/.test(path) && !/^(?:com|org|net|io|dev|app|ai|co|edu|gov)$/i.test(e);
}

/** Splits a line into text and pressable parts, in order. Text is never altered. */
export function logParts(line: string): LogPart[] {
  if (line.length > LINK_MAX_CHARS || !/https?:\/\/|:\d/.test(line)) return [{ kind: "text", text: line }];
  type Hit = { start: number; end: number; part: LogPart };
  const hits: Hit[] = [];
  for (const m of line.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    if (url.length > "https://".length) hits.push({ start: m.index!, end: m.index! + url.length, part: { kind: "url", text: url, url } });
  }
  for (const m of line.matchAll(FILE_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (hits.some((h) => start < h.end && end > h.start)) continue; // inside an address
    const path = m[1]!;
    if (!looksLikeFile(path, m[2]!)) continue;
    const ln = Number(m[3]);
    if (ln < 1) continue;
    hits.push({ start, end, part: { kind: "file", text: m[0], path: path.replace(/\\/g, "/"), line: ln, ...(m[4] ? { column: Number(m[4]) } : {}) } });
  }
  hits.sort((a, b) => a.start - b.start);
  const out: LogPart[] = [];
  let at = 0;
  for (const h of hits) {
    if (h.start > at) out.push({ kind: "text", text: line.slice(at, h.start) });
    out.push(h.part);
    at = h.end;
  }
  if (at < line.length) out.push({ kind: "text", text: line.slice(at) });
  return out;
}
