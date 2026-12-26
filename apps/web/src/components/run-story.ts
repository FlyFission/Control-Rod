import type { NormalizedEvent } from "../api/types.js";
import { compactCount } from "./run-usage.js";

/**
 * The Condensed view of a run, told for a person: the agent's own sentences are the spine, and the
 * tool steps between two sentences are that sentence's activity, kept to one summary row that opens
 * to the individual ticks. Built from the daemon's normalised events (the same ones `story()` reads;
 * `story()` itself is unchanged because the case page and the agent panel still use it).
 *
 * Pure and total: any event list gives a story. Everything here is plain data; the view draws it as
 * text nodes only, because agent output is untrusted.
 */

export type TickStatus = "ok" | "failed" | "running" | "skipped" | "unknown";

/** One tool step: a call and its result, or a refusal nobody ran. */
export interface Tick {
  seq: number;
  /** The daemon's label for the step, as recorded ("Run: node", "Edit: run.mjs"). */
  label: string;
  tool: string | undefined;
  /** Whether the call finished: undefined while it runs or when the run ended before it reported. */
  ok: boolean | undefined;
  /** Why it failed, when the event carries that. */
  error: string | undefined;
  /** The agent asked permission for this step and an agent running on its own cannot get it. */
  refused: boolean;
}

/** What the reader sees for a tick: its status, with a refusal counted apart from a failure. */
export function statusOf(t: Tick, runEnded = false): TickStatus {
  if (t.refused && t.ok !== true) return "skipped";
  if (t.ok === false) return "failed";
  if (t.ok === true) return "ok";
  return runEnded ? "unknown" : "running";
}

/** Consecutive identical ticks shown once, with how many there were. */
export interface TickRow {
  key: number;
  text: string;
  status: TickStatus;
  count: number;
  error: string | undefined;
}

export interface Note {
  seq: number;
  kind: "problem" | "notice" | "dropped";
  text: string;
}

export interface Group {
  /** The seq of the group's first event: stable while the run grows. */
  key: number;
  /** The agent's sentence this activity follows; undefined for the steps before the first one. */
  said: { seq: number; text: string; at: number | undefined } | undefined;
  ticks: Tick[];
  notes: Note[];
  /** Changes whenever anything the group draws changes. */
  sig: string;
}

export interface RunStory {
  groups: Group[];
  /** How the run closed, when it did. */
  ended: string | undefined;
  /** The run's own whole-run token count, when it reported one. */
  usage: { total: number; cached: number } | undefined;
  /** The latest thing the agent said. */
  latest: string | undefined;
  /** Seq of the last event, to follow the tail by. */
  last: number;
  /** Events the daemon had to drop, so the story has holes. */
  dropped: number;
}

export interface Totals {
  steps: number;
  failed: number;
  skipped: number;
}

/** A program name a reader can use, or null when the label's word is junk (a variable, a dot, null). */
export function commandName(label: string): string | null {
  const word = label.replace(/^Run:\s*/, "").trim();
  if (word === "" || word === "." || word === ".." || /^(null|undefined|none)$/i.test(word)) return null;
  if (word.includes("=")) return null;
  // An env-style token such as GOTELEMETRYoff: it starts with a run of capitals, which no program name does.
  if (/^[A-Z][A-Z0-9_]{3,}/.test(word)) return null;
  if (!/^[A-Za-z0-9]/.test(word) && !/^\.\.?\//.test(word)) return null;
  return word;
}

const isRun = (label: string) => /^Run:/.test(label);
const A_SHELL_COMMAND = "a shell command";

/** What a tick says in its row: the daemon's label, except that a command it could not name says so. */
export function tickText(t: Pick<Tick, "label">): string {
  if (!isRun(t.label)) return t.label;
  const name = commandName(t.label);
  return name === null ? `Run ${A_SHELL_COMMAND}` : `Run: ${name}`;
}

/** The sentence for a refused step, in one line. */
export function skippedText(t: Pick<Tick, "label">): string {
  const what = isRun(t.label) ? (commandName(t.label) ?? A_SHELL_COMMAND) : t.label;
  return `Skipped: ${what}. It needed your permission, and an agent running on its own cannot ask.`;
}

/** The line a step wears right now, for the live step ("Running node…"). */
export function liveText(t: Pick<Tick, "label">): string {
  const l = t.label;
  if (isRun(l)) {
    const name = commandName(l);
    return name === null ? "Running a shell command…" : `Running ${name}…`;
  }
  if (/^Read:/.test(l)) return `Reading ${l.replace(/^Read:\s*/, "") || "a file"}…`;
  if (/^Edit:/.test(l)) return `Editing ${l.replace(/^Edit:\s*/, "") || "a file"}…`;
  if (/^Search/.test(l)) return "Searching…";
  if (/^Fetch:/.test(l)) return `Fetching ${l.replace(/^Fetch:\s*/, "") || "a page"}…`;
  if (l === "Planning") return "Planning…";
  return `${l}…`;
}

const ERROR_CAP = 240;

const parseAt = (s: unknown) => {
  const t = typeof s === "string" ? Date.parse(s) : NaN;
  return Number.isNaN(t) ? undefined : t;
};

type EventLike = { seq: number; event: NormalizedEvent };

/**
 * Group a run's events. A permission request is folded into the failed (or still running) step with
 * the same label that it belongs to, looking back over the last few steps; with no such step it
 * stands as a skipped step of its own.
 */
export function buildRunStory(events: readonly EventLike[]): RunStory {
  const groups: Group[] = [];
  const open = new Map<string, Tick>();
  const recent: Tick[] = [];
  let cur: Group | undefined;
  let latest: string | undefined;
  let ended: string | undefined;
  let usage: RunStory["usage"];
  let dropped = 0;
  let last = 0;
  const group = (seq: number, said?: Group["said"]) => {
    cur = { key: seq, said, ticks: [], notes: [], sig: "" };
    groups.push(cur);
    return cur;
  };
  const here = (seq: number) => cur ?? group(seq);
  const addTick = (seq: number, label: string, tool: string | undefined, refused = false): Tick => {
    const t: Tick = { seq, label, tool, ok: undefined, error: undefined, refused };
    here(seq).ticks.push(t);
    recent.push(t);
    if (recent.length > 16) recent.shift();
    return t;
  };
  for (const { seq, event: e } of events) {
    last = seq;
    switch (e.kind) {
      case "message": {
        const text = (e.text ?? "").trim();
        if (text === "") break;
        group(seq, { seq, text, at: parseAt(e.at) });
        latest = text;
        break;
      }
      case "tool_start": {
        const t = addTick(seq, e.summary ?? e.tool ?? "Tool call", e.tool);
        if (e.call_id) open.set(e.call_id, t);
        break;
      }
      case "tool_end": {
        const t = e.call_id ? open.get(e.call_id) : undefined;
        if (t) {
          if (e.ok !== undefined) t.ok = e.ok;
          if (e.ok === false && e.text) t.error = e.text.length > ERROR_CAP ? `${e.text.slice(0, ERROR_CAP).trimEnd()}…` : e.text;
          open.delete(e.call_id!);
        } else {
          const done = addTick(seq, `${e.tool ?? "A tool call"} finished`, e.tool);
          if (e.ok !== undefined) done.ok = e.ok;
        }
        break;
      }
      case "file_change":
        addTick(seq, `Edit: ${(e.path ?? "a file").split("/").pop() || "a file"}`, "file_change").ok = true;
        break;
      case "permission_request": {
        const label = e.summary ?? e.tool ?? "A tool";
        const match = [...recent].reverse().find((t) => !t.refused && t.label === label && t.ok !== true);
        if (match) match.refused = true;
        else {
          const t = addTick(seq, label, e.tool, true);
          t.ok = false;
        }
        break;
      }
      case "usage":
        // One per assistant block, so the same count repeats; only the run's own closing total is kept.
        if (e.cumulative) usage = closingUsage(e);
        break;
      case "error":
        here(seq).notes.push({ seq, kind: "problem", text: e.text ?? "An error" });
        break;
      case "notice":
        if (e.text) here(seq).notes.push({ seq, kind: "notice", text: e.text });
        break;
      case "dropped":
        dropped += e.dropped ?? 0;
        here(seq).notes.push({ seq, kind: "dropped", text: `${e.dropped ?? "Some"} events were not kept. The raw log has everything.` });
        break;
      case "exit":
        ended = e.text === "exited" || !e.text ? "The run ended." : `The run ended: ${e.text}`;
        break;
    }
  }
  for (const g of groups) g.sig = `${g.key}:${g.said?.text.length ?? 0}:${g.ticks.length}:${g.notes.length}:${g.ticks.map((t) => (t.refused ? "s" : t.ok === true ? "o" : t.ok === false ? "f" : "r")).join("")}`;
  return { groups, ended, usage, latest, last, dropped };
}

/** Consecutive ticks that read the same become one row with a count. */
export function mergeRepeats(ticks: readonly Tick[], runEnded = false): TickRow[] {
  const rows: TickRow[] = [];
  for (const t of ticks) {
    const status = statusOf(t, runEnded);
    const text = status === "skipped" ? skippedText(t) : tickText(t);
    const error = status === "failed" ? t.error : undefined;
    const prev = rows.at(-1);
    // A failure keeps its own row: its error text is the point.
    if (prev && prev.text === text && prev.status === status && prev.error === error && (status === "ok" || status === "skipped" || status === "running" || status === "unknown")) prev.count++;
    else rows.push({ key: t.seq, text, status, count: 1, error });
  }
  return rows;
}

export function totalsOf(ticks: readonly Tick[]): Totals {
  let failed = 0;
  let skipped = 0;
  for (const t of ticks) {
    const s = statusOf(t);
    if (s === "failed") failed++;
    else if (s === "skipped") skipped++;
  }
  return { steps: ticks.length, failed, skipped };
}

export function storyTotals(s: RunStory): Totals {
  const sum: Totals = { steps: 0, failed: 0, skipped: 0 };
  for (const g of s.groups) {
    const t = totalsOf(g.ticks);
    sum.steps += t.steps;
    sum.failed += t.failed;
    sum.skipped += t.skipped;
  }
  return sum;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);
const base = (label: string) => label.replace(/^[A-Za-z ]+:\s*/, "");

/**
 * "8 steps: read 2 files, searched 3 times, edited run.mjs, ran node ×2 · 1 failed · 2 skipped
 * (needed permission)". Skipped steps are counted apart and left out of what was done.
 */
export function groupSummary(ticks: readonly Tick[], opts: { live?: boolean; runEnded?: boolean } = {}): string {
  const live = opts.live === true;
  const t = totalsOf(ticks);
  if (t.steps === 0) return "No steps";
  const reads: string[] = [];
  const edits = new Set<string>();
  let searches = 0;
  let fetches = 0;
  const runs = new Map<string, number>();
  let shell = 0;
  const other = new Map<string, number>();
  for (const k of ticks) {
    if (statusOf(k) === "skipped") continue;
    const l = k.label;
    if (/^Read:/.test(l)) reads.push(base(l));
    else if (/^Edit:/.test(l)) edits.add(base(l));
    else if (/^Search/.test(l)) searches++;
    else if (/^Fetch:/.test(l)) fetches++;
    else if (isRun(l)) {
      const name = commandName(l);
      if (name === null) shell++;
      else runs.set(name, (runs.get(name) ?? 0) + 1);
    } else other.set(l, (other.get(l) ?? 0) + 1);
  }
  const parts: string[] = [];
  const distinctReads = new Set(reads);
  if (reads.length) parts.push(distinctReads.size === 1 && reads.length === 1 ? `read ${reads[0]}` : `read ${reads.length} ${plural(reads.length, "file", "files")}`);
  if (searches) parts.push(`searched ${times(searches)}`);
  if (fetches) parts.push(`fetched ${fetches} ${plural(fetches, "page", "pages")}`);
  if (edits.size) parts.push(edits.size <= 2 ? `edited ${[...edits].join(" and ")}` : `edited ${edits.size} files`);
  for (const [name, n] of runs) parts.push(n === 1 ? `ran ${name}` : `ran ${name} ×${n}`);
  if (shell) parts.push(shell === 1 ? "ran a shell command" : `ran ${shell} shell commands`);
  for (const [l, n] of other) parts.push(n === 1 ? l.toLowerCase() : `${l.toLowerCase()} ×${n}`);
  const shownParts = parts.length > 5 ? [...parts.slice(0, 5), `and ${parts.length - 5} other ${plural(parts.length - 5, "kind", "kinds")} of step`] : parts;
  let text = `${t.steps} ${plural(t.steps, "step", "steps")}${live ? " so far" : ""}`;
  if (shownParts.length) text += `: ${shownParts.join(", ")}`;
  if (t.failed) text += ` · ${t.failed} failed`;
  if (t.skipped) text += ` · ${t.skipped} skipped (needed permission)`;
  if (opts.runEnded) {
    const lost = ticks.filter((k) => k.ok === undefined && !k.refused).length;
    if (lost) text += ` · ${lost} had no result`;
  }
  return text;
}

/** Above this many refused steps the summary strip explains them. */
export const SKIPPED_NOTICE_AT = 3;

export const SKIPPED_NOTICE = "The agent was blocked from some commands and worked around them. That is normal in the sandbox, but it slows the run.";

/** How long a run took or has taken, in words: under a minute, 14 min, 1 h 5 min. */
export function durationText(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return "under a minute";
  if (min < 60) return `${min} min`;
  const m = min % 60;
  return m === 0 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 60)} h ${m} min`;
}

/**
 * A run's closing count. Input includes what came from the cache; a run recorded before that was so
 * reported the two apart, which shows as more cached than input, and there they are added.
 */
function closingUsage(e: { input_tokens?: number; output_tokens?: number; cached_tokens?: number }): { total: number; cached: number } {
  const input = e.input_tokens ?? 0;
  const cached = e.cached_tokens ?? 0;
  return { total: (cached > input ? input + cached : input) + (e.output_tokens ?? 0), cached };
}

export function closingUsageText(u: { total: number; cached: number }): string {
  return `Used ${compactCount(u.total)} tokens in all${u.cached * 2 > u.total ? ", most of them cached" : ""}.`;
}

/** The story with only its refused steps, for "Show them". */
export function onlySkipped(s: RunStory): RunStory {
  const groups: Group[] = [];
  for (const g of s.groups) {
    const ticks = g.ticks.filter((t) => statusOf(t) === "skipped");
    if (ticks.length) groups.push({ ...g, ticks, notes: [], sig: `${g.sig}:skipped` });
  }
  return { ...s, groups };
}

/** The live step of a group: the latest tick still waiting for its result. */
export function liveTick(g: Group): Tick | undefined {
  for (let i = g.ticks.length - 1; i >= 0; i--) if (g.ticks[i]!.ok === undefined && !g.ticks[i]!.refused) return g.ticks[i];
  return undefined;
}

export function groupHeading(g: Group): string {
  return g.said ? g.said.text : "Getting started";
}

/** A time of day for a sentence's gutter: 14:03. */
export function clockOfDay(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
