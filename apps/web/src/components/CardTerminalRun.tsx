import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, explain } from "../api/client.js";
import type { Run } from "../api/types.js";
import { isVisible, liveFallback } from "../lib/live.js";
import { ROLE_WORDS } from "./AgentPanel.js";
import { runState, runStatusText } from "./RunLog.js";
import { StateMark } from "./StateMark.js";
import { type TranscriptEntry, transcript } from "./run-transcript-model.js";
import { ClippedText, SHOW_CHARS, headOf, moreName, sizeWords } from "./ClippedText.js";
import { runtimeName } from "../lib/runtimeName.js";
import { runTokens, tokensText } from "./run-usage.js";
import { TailContext, isLive, useRunEvents, useTailFollow } from "./run-tail.js";
import { buildRunStory, onlySkipped, storyTotals } from "./run-story.js";
import { RunSummary, StoryList, readEvery, writeEvery } from "./RunStoryView.js";

/**
 * The Run view of the card terminal: what the card's agent is doing now (or did last), as a
 * terminal-style transcript. Condensed is the run's story from its recorded events; Full is every
 * line of the agent's own output, read from the raw log. Everything is drawn as text nodes: agent
 * output is untrusted.
 */

export type RunDetail = "condensed" | "full";

/** Entries (Full) and steps (Condensed) drawn at once; earlier ones load on request. */
export const RUN_WINDOW = 300;
/** A tool result or input longer than this many lines starts collapsed. */
export const COLLAPSE_LINES = 40;

export const DETAIL_KEY = "controlrod.terminal.runDetail";

export function readDetail(): RunDetail {
  try {
    return localStorage.getItem(DETAIL_KEY) === "full" ? "full" : "condensed";
  } catch {
    return "condensed";
  }
}

export function writeDetail(d: RunDetail) {
  try {
    localStorage.setItem(DETAIL_KEY, d);
  } catch {
    /* storage off */
  }
}

/**
 * A short row of choices that works from the keyboard: arrows move and choose, Home and End jump.
 * As "tabs" it switches between panels; as "radio" it picks one setting of the same panel.
 */
export function Switch<T extends string>({ label, value, options, onChange, kind, panelId }: {
  label: string;
  value: T | null;
  options: readonly { id: T; label: string }[];
  onChange: (next: T, byPointer: boolean) => void;
  kind: "tabs" | "radio";
  /** For tabs: the id prefix of the panels, so each tab names the panel it shows. */
  panelId?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (to: number) => {
    const at = (to + options.length) % options.length;
    onChange(options[at]!.id, false);
    refs.current[at]?.focus();
  };
  return (
    <span className="ct-switch" role={kind === "tabs" ? "tablist" : "radiogroup"} aria-label={label}>
      {options.map((o, i) => {
        const on = o.id === value;
        return (
          <button
            key={o.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            id={panelId ? `${panelId}-tab-${o.id}` : undefined}
            role={kind === "tabs" ? "tab" : "radio"}
            {...(kind === "tabs" ? { "aria-selected": on, ...(panelId ? { "aria-controls": `${panelId}-${o.id}` } : {}) } : { "aria-checked": on })}
            tabIndex={on || (value === null && i === 0) ? 0 : -1}
            data-on={on || undefined}
            onClick={(e) => onChange(o.id, e.detail > 0)}
            onKeyDown={(e) => {
              const at = Math.max(0, options.findIndex((x) => x.id === value));
              if (e.key === "ArrowRight" || e.key === "ArrowDown") move(at + 1);
              else if (e.key === "ArrowLeft" || e.key === "ArrowUp") move(at - 1);
              else if (e.key === "Home") move(0);
              else if (e.key === "End") move(options.length - 1);
              else return;
              e.preventDefault();
            }}
          >
            {o.label}
          </button>
        );
      })}
    </span>
  );
}

const DETAILS = [
  { id: "condensed", label: "Condensed" },
  { id: "full", label: "Full" },
] as const;

/** A running clock as people read one: 0:42, 12:05, 1:02:09. Never negative. */
export function clockText(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** Time on the run: since it started while it works (ticking each second), its whole length once finished. */
function Elapsed({ run }: { run: Run }) {
  const live = isLive(run);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live || run.status !== "running") return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live, run.status]);
  if (!run.started_at) return null;
  const start = Date.parse(run.started_at);
  const end = run.status === "running" ? now : run.finished_at ? Date.parse(run.finished_at) : undefined;
  if (end === undefined || Number.isNaN(start) || Number.isNaN(end)) return null;
  return (
    <span className="muted mono" title={run.status === "running" ? "Time since the run started" : "How long the run took"}>
      {clockText(end - start)}
    </span>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The run's token total, from the same recorded events Condensed reads; nothing when they cannot give a trustworthy one. */
function Tokens({ packageId, run }: { packageId: string; run: Run }) {
  const events = useRunEvents(packageId, run);
  const total = events.data ? runTokens(events.data, runtimeName(run.runtime.provider)) : null;
  return total ? <span className="muted mono" title="Tokens the agent reported for this run">{tokensText(total)}</span> : null;
}

/** The Run view: a header naming the run, the Condensed or Full switch, and the transcript. */
export function RunPane({ packageId, run, detail, onDetail }: { packageId: string; run: Run | undefined; detail: RunDetail; onDetail: (d: RunDetail) => void }) {
  if (!run) {
    return (
      <div className="ct-run">
        <p className="ct-run-empty small muted">No agent has run on this card yet.</p>
      </div>
    );
  }
  const role = ROLE_WORDS[run.role] ?? run.role;
  return (
    <div className="ct-run">
      <div className="ct-run-head small">
        <StateMark kind={runState(run)} />
        <span className="tag">{role}</span>
        <span className="mono">{run.runtime.provider}</span>
        <span className="muted">{capital(runStatusText(run))}</span>
        <Elapsed run={run} />
        <Tokens packageId={packageId} run={run} />
        <Switch label="Level of detail" kind="radio" value={detail} options={DETAILS} onChange={(d) => onDetail(d)} />
      </div>
      {/* The run is the key, so a new run starts with its own scroll and window. */}
      {detail === "full" ? <FullBody key={run.id} packageId={packageId} run={run} /> : <CondensedBody key={run.id} packageId={packageId} run={run} />}
    </div>
  );
}

function Scroller({ label, live, tail, shown, hidden, onEarlier, children }: {
  label: string;
  live: boolean;
  /** Changes when new content arrives; that alone follows the tail. */
  tail: unknown;
  /** How many rows are drawn: when it grows the reader's place is kept. */
  shown: number;
  hidden: number;
  onEarlier: () => void;
  children: React.ReactNode;
}) {
  const { box, following, handlers, jump, control } = useTailFollow(tail);
  // Earlier rows go in above the reader: put the view back where it was.
  useLayoutEffect(() => control.restore(), [shown, control]);
  return (
    <div className="ct-run-body">
      <div ref={box} className="ct-run-scroll" role="log" tabIndex={0} aria-label={label} aria-live="off" {...handlers} data-live={live || undefined}>
        <TailContext.Provider value={control}>
          <div>
            {hidden > 0 && (
              <button
                type="button"
                className="btn ghost small ct-earlier"
                onClick={() => {
                  control.anchor(box.current?.querySelector("li") ?? null);
                  onEarlier();
                }}
              >
                Show earlier ({hidden} more)
              </button>
            )}
            {children}
          </div>
        </TailContext.Provider>
      </div>
      {!following && (
        <button type="button" className="btn small ct-jump" onClick={jump}>
          Jump to latest
        </button>
      )}
    </div>
  );
}

/** Groups drawn at once in Condensed; earlier ones load on request. */
export const RUN_GROUPS = 80;

function CondensedBody({ packageId, run }: { packageId: string; run: Run }) {
  const events = useRunEvents(packageId, run);
  const live = isLive(run);
  const whole = useMemo(() => buildRunStory(events.data ?? []), [events.data]);
  const totals = useMemo(() => storyTotals(whole), [whole]);
  const [every, setEvery] = useState(readEvery);
  const [filtered, setFiltered] = useState(false);
  const story = useMemo(() => (filtered ? onlySkipped(whole) : whole), [whole, filtered]);
  const [size, setSize] = useState(RUN_GROUPS);
  const shownGroups = story.groups.length > size ? story.groups.slice(-size) : story.groups;
  const hidden = story.groups.length - shownGroups.length;
  const shown = useMemo(() => (shownGroups === story.groups ? story : { ...story, groups: shownGroups }), [story, shownGroups]);
  const empty = whole.groups.length === 0;
  return (
    <>
      {!empty && (
        <RunSummary
          run={run}
          live={live}
          story={whole}
          totals={totals}
          filtered={filtered}
          onFiltered={setFiltered}
          every={every}
          onEvery={(on) => {
            setEvery(on);
            writeEvery(on);
          }}
        />
      )}
      <Scroller label="Run, condensed" live={live} tail={`${whole.last}:${filtered}:${whole.groups.at(-1)?.sig}`} shown={shownGroups.length} hidden={hidden} onEarlier={() => setSize((n) => n + RUN_GROUPS)}>
        {events.isLoading ? (
          <p className="ct-run-empty small muted">Loading the run…</p>
        ) : events.isError && events.data === undefined ? (
          <p className="ct-run-empty small error" role="alert">
            {explain(events.error, "The run could not be loaded.")}
          </p>
        ) : empty ? (
          <p className="ct-run-empty small muted">{live ? "Nothing yet; this updates as the agent works." : "No events were recorded for this run."}</p>
        ) : (
          <StoryList story={shown} live={live} every={every} pinned={filtered} />
        )}
      </Scroller>
    </>
  );
}

function FullBody({ packageId, run }: { packageId: string; run: Run }) {
  const live = isLive(run);
  const log = useQuery({
    queryKey: ["runlog", packageId, run.id],
    queryFn: () => api.runLog(packageId, run.id),
    refetchInterval: () => (live && isVisible() ? liveFallback(2000) : false),
  });
  // One last read when the run ends, so the closing lines are there.
  const prior = useRef(run.status);
  const { refetch } = log;
  useEffect(() => {
    if (prior.current !== run.status) void refetch();
    prior.current = run.status;
  }, [run.status, refetch]);
  const entries = useMemo(() => transcript(log.data?.lines ?? [], run.runtime.provider), [log.data, run.runtime.provider]);
  const [size, setSize] = useState(RUN_WINDOW);
  const shown = entries.length > size ? entries.slice(-size) : entries;
  const hidden = entries.length - shown.length;
  return (
    <Scroller label="Run, full log" live={live} tail={`${entries.length}:${entries.at(-1)?.text.length ?? 0}`} shown={shown.length} hidden={hidden} onEarlier={() => setSize((n) => n + RUN_WINDOW)}>
      {log.isLoading ? (
        <p className="ct-run-empty small muted">Loading the log…</p>
      ) : log.isError && log.data === undefined ? (
        <p className="ct-run-empty small error" role="alert">
          {explain(log.error, "The log could not be loaded.")}
        </p>
      ) : shown.length === 0 ? (
        <p className="ct-run-empty small muted">{live ? "No log lines yet; this updates as the agent works." : "No log lines were kept for this run."}</p>
      ) : (
        <ol className="ct-entries">
          {rowsOf(shown).map((r) => (r.entries.length === 1 && r.entries[0]!.kind !== "unknown" ? <EntryRow key={r.key} entry={r.entries[0]!} live={live} /> : <UnknownRow key={r.key} label={r.label} entries={r.entries} />))}
        </ol>
      )}
    </Scroller>
  );
}

/** Long text starts at its first lines, with a button for the rest. Opening it keeps the reader's place. */
export function Block({ text, diff = false, collapseLines = true, what = "of this text" }: { text: string; diff?: boolean; collapseLines?: boolean; what?: string }) {
  const [all, setAll] = useState(false);
  const tail = useContext(TailContext);
  const lines = useMemo(() => (collapseLines ? text.split("\n") : [text]), [text, collapseLines]);
  const longByLines = collapseLines && lines.length > COLLAPSE_LINES;
  // One enormous line has no newline to collapse at, so it is held to its first characters too.
  const long = longByLines || text.length > SHOW_CHARS;
  const shown = long && !all ? headOf(longByLines ? lines.slice(0, COLLAPSE_LINES).join("\n") : text) : text;
  useLayoutEffect(() => tail.restore(), [all, tail]);
  return (
    <>
      <pre className="ct-block">{diff ? <DiffLines text={shown} /> : shown}</pre>
      {long && (
        <button
          type="button"
          className="btn ghost small ct-more"
          aria-expanded={all}
          {...(!longByLines ? { "aria-label": moreName(all, text.length, what) } : {})}
          onClick={(e) => {
            tail.anchor(e.currentTarget);
            // Looking at something opened: stay with it, and offer the way back to the tail.
            if (!all) tail.pause();
            setAll((v) => !v);
          }}
        >
          {all ? (longByLines ? "Show fewer lines" : "Show less") : longByLines ? `Show all ${lines.length} lines` : `Show all ${sizeWords(text.length)}`}
        </button>
      )}
    </>
  );
}

/** How a line of a diff reads: added, removed, or a header. Only used where the model marked the body a diff. */
export function diffLineKind(line: string): "add" | "del" | "head" | "ctx" {
  if (/^(\+\+\+|---|@@|\*\*\*)/.test(line)) return "head";
  if (line === "+" || line.startsWith("+ ") || line.startsWith("+\t") || (line.startsWith("+") && !line.startsWith("++"))) return "add";
  if (line === "-" || line.startsWith("- ") || line.startsWith("-\t") || (line.startsWith("-") && !line.startsWith("--"))) return "del";
  return "ctx";
}

function DiffLines({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i, all) => (
        <span key={i} className={`ct-d-${diffLineKind(line)}`}>
          {line}
          {i < all.length - 1 ? "\n" : ""}
        </span>
      ))}
    </>
  );
}

interface Row {
  key: string;
  label: string;
  entries: TranscriptEntry[];
}

/** One row per entry, except that a run of unknown lines of the same kind shares one row. */
export function rowsOf(entries: readonly TranscriptEntry[]): Row[] {
  const rows: Row[] = [];
  for (const e of entries) {
    const last = rows.at(-1);
    if (e.kind === "unknown" && last && last.entries[0]!.kind === "unknown" && last.label === e.title) last.entries.push(e);
    else rows.push({ key: e.key, label: e.title ?? "", entries: [e] });
  }
  return rows;
}

/** Valid JSON this view does not read: one muted line naming it, with the JSON behind a button. */
const UnknownRow = memo(function UnknownRow({ label, entries }: { label: string; entries: TranscriptEntry[] }) {
  const [open, setOpen] = useState(false);
  const tail = useContext(TailContext);
  useLayoutEffect(() => tail.restore(), [open, tail]);
  return (
    <li className="ct-e ct-e-muted">
      {label}
      {entries.length > 1 ? ` × ${entries.length}` : ""}{" "}
      <button
        type="button"
        className="btn ghost small ct-more"
        aria-expanded={open}
        onClick={(e) => {
          tail.anchor(e.currentTarget);
          if (!open) tail.pause();
          setOpen((v) => !v);
        }}
      >
        {open ? "Hide" : "Show"}
      </button>
      {open && entries.map((e) => <Block key={e.key} text={e.text} what="of this step" />)}
    </li>
  );
});

/** Something the log said, kept a click away: the line's JSON, or a command as it was logged. */
function Reveal({ label, text, lead }: { label: string; text: string; lead?: string }) {
  const [open, setOpen] = useState(false);
  const tail = useContext(TailContext);
  useLayoutEffect(() => tail.restore(), [open, tail]);
  return (
    <div className="ct-e-none">
      {lead}
      {lead ? " " : ""}
      <button
        type="button"
        className="btn ghost small ct-more"
        aria-expanded={open}
        onClick={(e) => {
          tail.anchor(e.currentTarget);
          if (!open) tail.pause();
          setOpen((v) => !v);
        }}
      >
        {open ? "Hide" : "Show"} {label}
      </button>
      {open && <Block text={text} what={`of this ${label} text`} />}
    </div>
  );
}

const EntryRow = memo(function EntryRow({ entry: e, live }: { entry: TranscriptEntry; live: boolean }) {
  const cut = (
    <>
      {e.clipped && <div className="ct-e-none">This line was cut at {e.cutAt ?? "its limit"} when it was saved.</div>}
      {e.raw && <Reveal label="JSON" text={e.raw} {...(e.guessed ? { lead: "Read by guesswork; this CLI has no reader of its own." } : {})} />}
    </>
  );
  switch (e.kind) {
    case "text":
      return (
        <li className="ct-e ct-e-text">
          <Block text={e.text} collapseLines={false} what="of this message" />
          {cut}
        </li>
      );
    case "thinking":
      return (
        <li className="ct-e ct-e-thinking">
          <div className="ct-e-head">Thinking{e.detail ? ` · ${e.detail}` : ""}</div>
          {e.text ? <Block text={e.text} what="of this reasoning" /> : <div className="ct-e-none">Its reasoning text is not in the log.</div>}
          {cut}
        </li>
      );
    case "tool_call":
      return (
        <li className="ct-e ct-e-call">
          <div className="ct-e-head" {...(e.fullTitle ? { title: e.fullTitle } : {})}>
            <span aria-hidden="true">▸ </span>
            {e.title ?? e.tool ?? "Tool call"}
            {e.via && <span className="muted"> · via {e.via}</span>}
          </div>
          {e.text && <Block text={e.text} diff={e.diff === true} what={e.tool === "Bash" || e.tool === "command" ? "of this command" : `of this ${e.tool ?? "tool"} call`} />}
          {e.original && <Reveal label="original command" text={e.original} />}
          {e.answered === false && <div className="ct-e-none">{live ? "Waiting for the result…" : "No result: the run ended first."}</div>}
          {cut}
        </li>
      );
    case "tool_result":
      return (
        <li className="ct-e ct-e-result" data-ok={e.ok === false ? "no" : undefined}>
          <div className="ct-e-head">
            <span aria-label={e.ok === false ? "failed" : e.ok === true ? "succeeded" : "no result reported"}>{e.ok === false ? "✕" : e.ok === true ? "✓" : "…"}</span>{" "}
            {e.ok === false ? "Failed" : "Result"}
            {e.tool ? ` · ${e.tool}` : ""}
            {e.detail ? ` · ${e.detail}` : ""}
            {e.orphan ? " · its call is not in this log" : ""}
          </div>
          {e.text ? <Block text={e.text} what={e.tool ? `of this ${e.tool} result` : "of this result"} /> : <div className="ct-e-none">No output.</div>}
          {cut}
        </li>
      );
    case "file_change":
      return (
        <li className="ct-e ct-e-call">
          <div className="ct-e-head">Changed files</div>
          <Block text={e.text} what="of this change" />
          {cut}
        </li>
      );
    case "user":
      return (
        <li className="ct-e ct-e-user">
          <div className="ct-e-head">Sent to the agent</div>
          <Block text={e.text} what="of what was sent" />
          {cut}
        </li>
      );
    case "usage":
    case "notice":
    case "unknown":
      return (
        <li className="ct-e ct-e-muted">
          <ClippedText text={e.text} what="of this note" />
          {cut}
        </li>
      );
    case "error":
      return (
        <li className="ct-e ct-e-error">
          <div className="ct-e-head">Error</div>
          <Block text={e.text} what="of this error" />
          {cut}
        </li>
      );
    case "raw":
      return (
        <li className="ct-e ct-e-raw">
          <Block text={e.text} collapseLines={false} what="of this line" />
          {cut}
        </li>
      );
  }
});
