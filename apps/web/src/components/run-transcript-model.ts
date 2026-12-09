/**
 * The unabridged run, read from the raw log (the card terminal's "Full" view).
 *
 * Each raw log line is one line of the agent CLI's output: Claude Code `stream-json`, Codex
 * `exec --json`, Antigravity's `{"event": ...}`, Grok's bridge, omp's RPC events, or plain text and
 * stderr. The daemon's normalizers (daemon/internal/runner/) keep only a clipped summary of each
 * event; the readers in ./run-readers/ read the same shapes but keep everything the line holds: the
 * whole assistant text, every tool call's whole input, every tool result in full. One reader per CLI,
 * chosen by the run's runtime; this file holds only what is the same for all of them.
 *
 * Pure and total: any line becomes at least one entry, and a line that is not recognised is kept
 * verbatim as a "raw" entry. Nothing is dropped silently. The result is plain data; the view draws
 * it as text nodes only, because agent output is untrusted.
 */
import { runtimeName } from "../lib/runtimeName.js";
import { readersFor } from "./run-readers/index.js";
import { describeTool, labelOf, pretty } from "./run-readers/shared.js";
import type { Draft, ReaderState, TranscriptEntry } from "./run-readers/types.js";

export type { EntryKind, TranscriptEntry } from "./run-readers/types.js";
export { describeTool };

/** The API keeps at most this many UTF-8 bytes of each log line (MAX_RUN_LOG_LINE_BYTES in services/api/src/work.ts). */
export const SERVER_LINE_LIMIT = 256 * 1024;
/** Logs saved before that limit rose were cut at this many characters. */
export const LEGACY_LINE_LIMIT = 4000;

/** How a cut line's size reads in the note under it. */
export const LINE_LIMIT_WORDS = `${SERVER_LINE_LIMIT / 1024} KB`;
const LEGACY_LIMIT_WORDS = `${LEGACY_LINE_LIMIT.toLocaleString("en-US")} characters`;
const utf8 = new TextEncoder();

/**
 * Whether the API cut this line when it saved it, and at what size. It cuts at 256 KiB of UTF-8 on
 * a character boundary, so a cut line holds 3 to 0 bytes fewer than the limit; an older log was cut
 * at exactly 4,000 characters, which counts only for a line that starts like JSON and does not parse.
 */
function parses(line: string): boolean {
  try {
    JSON.parse(line);
    return true;
  } catch {
    return false;
  }
}

export function cutSize(line: string): string | null {
  // An older cut line is JSON that stops short; a plain 4,000-character line is just a line.
  if (line.length === LEGACY_LINE_LIMIT && line.trimStart().startsWith("{") && !parses(line)) return LEGACY_LIMIT_WORDS;
  // A UTF-16 unit is at most three bytes, so a short line cannot reach the limit.
  if (line.length * 3 < SERVER_LINE_LIMIT - 3) return null;
  return utf8.encode(line).length >= SERVER_LINE_LIMIT - 3 ? LINE_LIMIT_WORDS : null;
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

/**
 * Turn the raw log into transcript entries, in order. Every line gives at least one.
 * `provider` is the run's runtime provider (any spelling `runtimeName` knows); its reader is tried
 * first, then the others by shape, then the generic reader.
 */
export function transcript(lines: readonly string[], provider?: string): TranscriptEntry[] {
  const readers = readersFor(provider ? runtimeName(provider) : undefined);
  const entries: TranscriptEntry[] = [];
  const state: ReaderState = { deltas: new Map(), items: new Map() };
  const heads = new Map<string, TranscriptEntry>();
  const seen = new Map<string, number>();
  lines.forEach((line, index) => {
    let drafts: Draft[] | "merged" | null = null;
    let clipped = false;
    let cutAt = "";
    const trimmed = line.trim();
    if (trimmed.startsWith("{")) {
      let ev: unknown;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        const size = cutSize(line);
        clipped = size !== null;
        cutAt = size ?? "";
        if (clipped) for (const r of readers) if ((drafts = r.salvage?.(trimmed, state) ?? null)) break;
      }
      if (typeof ev === "object" && ev !== null && !Array.isArray(ev)) {
        const rec = ev as Record<string, unknown>;
        for (const r of readers) if ((drafts = r.read(rec, state))) break;
        if (drafts !== "merged" && (!drafts || drafts.length === 0)) drafts = [{ kind: "unknown", title: labelOf(rec), text: pretty(rec) }];
      }
    }
    if (drafts === "merged") return;
    if (!drafts || drafts.length === 0) drafts = [{ kind: "raw", text: line, ...(clipped ? { clipped, cutAt } : {}) }];
    for (const d of drafts) if (d.clipped && !d.cutAt) d.cutAt = cutAt || LINE_LIMIT_WORDS;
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
      if (state.freshItem?.draft === d) {
        state.items.set(state.freshItem.id, entry);
        state.freshItem = undefined;
      }
      if (entry.kind === "tool_call" && entry.callId) heads.set(entry.callId, entry);
      entries.push(entry);
    });
  });
  // A muted line that folds into the next entry of its kind (a thinking estimate before its thinking) does so; the latest one wins.
  // One with no such entry after it stays as a line of its own.
  const folded: TranscriptEntry[] = [];
  let pending: TranscriptEntry[] = [];
  for (const e of entries) {
    if (e.foldsInto) {
      pending.push(e);
      continue;
    }
    const target = pending.at(-1);
    if (target && e.kind === target.foldsInto) {
      e.detail = [target.detail, e.detail].filter(Boolean).join(" · ") || undefined;
      pending = [];
      folded.push(e);
      continue;
    }
    folded.push(...pending.slice(-1), e);
    pending = [];
  }
  folded.push(...pending.slice(-1));
  entries.splice(0, entries.length, ...folded);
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
