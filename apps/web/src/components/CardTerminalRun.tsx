import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, explain } from "../api/client.js";
import type { Run } from "../api/types.js";
import { isVisible } from "../lib/live.js";
import { story } from "../features/case/story.js";
import { StoryLine } from "../features/case/StoryLine.js";
import { ROLE_WORDS } from "./AgentPanel.js";
import { runState, runStatusText } from "./RunLog.js";
import { StateMark } from "./StateMark.js";
import { type TranscriptEntry, SERVER_LINE_LIMIT, transcript } from "./run-transcript-model.js";
import { isLive, useRunEvents, useTailFollow } from "./run-tail.js";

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
  onChange: (next: T) => void;
  kind: "tabs" | "radio";
  /** For tabs: the id prefix of the panels, so each tab names the panel it shows. */
  panelId?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (to: number) => {
    const at = (to + options.length) % options.length;
    onChange(options[at]!.id);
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
            onClick={() => onChange(o.id)}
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
        <span className="muted">{runStatusText(run)}</span>
        <Switch label="Level of detail" kind="radio" value={detail} options={DETAILS} onChange={onDetail} />
      </div>
      {/* The run is the key, so a new run starts with its own scroll and window. */}
      {detail === "full" ? <FullBody key={run.id} packageId={packageId} run={run} /> : <CondensedBody key={run.id} packageId={packageId} run={run} />}
    </div>
  );
}

function Scroller({ label, live, tail, children, more }: { label: string; live: boolean; tail: unknown; children: React.ReactNode; more?: React.ReactNode }) {
  const { box, following, onScroll, jump } = useTailFollow(tail);
  return (
    <div className="ct-run-body">
      <div ref={box} className="ct-run-scroll" role="log" tabIndex={0} aria-label={label} aria-live="off" onScroll={(e) => onScroll(e.currentTarget)} data-live={live || undefined}>
        <div>
          {more}
          {children}
        </div>
      </div>
      {!following && (
        <button type="button" className="btn small ct-jump" onClick={jump}>
          Jump to latest
        </button>
      )}
    </div>
  );
}

function CondensedBody({ packageId, run }: { packageId: string; run: Run }) {
  const events = useRunEvents(packageId, run);
  const steps = useMemo(() => (events.data ? story(events.data) : []), [events.data]);
  const [size, setSize] = useState(RUN_WINDOW);
  const shown = steps.length > size ? steps.slice(-size) : steps;
  const hidden = steps.length - shown.length;
  return (
    <Scroller
      label="Run, condensed"
      live={isLive(run)}
      tail={steps.length}
      more={hidden > 0 && (
        <button type="button" className="btn ghost small ct-earlier" onClick={() => setSize((n) => n + RUN_WINDOW)}>
          Show earlier ({hidden} more)
        </button>
      )}>
      {events.isLoading ? (
        <p className="ct-run-empty small muted">Loading the run…</p>
      ) : events.isError && events.data === undefined ? (
        <p className="ct-run-empty small error" role="alert">
          {explain(events.error, "The run could not be loaded.")}
        </p>
      ) : shown.length === 0 ? (
        <p className="ct-run-empty small muted">{isLive(run) ? "Nothing yet; this updates as the agent works." : "No events were recorded for this run."}</p>
      ) : (
        <ol className="story ct-story">
          {shown.map((s) => (
            <StoryLine key={s.seq} step={s} />
          ))}
        </ol>
      )}
    </Scroller>
  );
}

function FullBody({ packageId, run }: { packageId: string; run: Run }) {
  const live = isLive(run);
  const log = useQuery({
    queryKey: ["runlog", packageId, run.id],
    queryFn: () => api.runLog(packageId, run.id),
    refetchInterval: () => (live && isVisible() ? 2000 : false),
  });
  // One last read when the run ends, so the closing lines are there.
  const prior = useRef(run.status);
  const { refetch } = log;
  useEffect(() => {
    if (prior.current !== run.status) void refetch();
    prior.current = run.status;
  }, [run.status, refetch]);
  const entries = useMemo(() => transcript(log.data?.lines ?? []), [log.data]);
  const [size, setSize] = useState(RUN_WINDOW);
  const shown = entries.length > size ? entries.slice(-size) : entries;
  const hidden = entries.length - shown.length;
  return (
    <Scroller
      label="Run, full log"
      live={live}
      tail={entries.length}
      more={hidden > 0 && (
        <button type="button" className="btn ghost small ct-earlier" onClick={() => setSize((n) => n + RUN_WINDOW)}>
          Show earlier ({hidden} more)
        </button>
      )}>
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
          {shown.map((e) => (
            <EntryRow key={e.key} entry={e} />
          ))}
        </ol>
      )}
    </Scroller>
  );
}

/** Long text starts at its first lines, with a button for the rest. */
export function Block({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const lines = useMemo(() => text.split("\n"), [text]);
  const long = lines.length > COLLAPSE_LINES;
  const shown = long && !all ? lines.slice(0, COLLAPSE_LINES).join("\n") : text;
  return (
    <>
      <pre className="ct-block">{shown}</pre>
      {long && (
        <button type="button" className="btn ghost small ct-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer lines" : `Show all ${lines.length} lines`}
        </button>
      )}
    </>
  );
}

const EntryRow = memo(function EntryRow({ entry: e }: { entry: TranscriptEntry }) {
  switch (e.kind) {
    case "text":
      return (
        <li className="ct-e ct-e-text">
          <pre className="ct-block">{e.text}</pre>
        </li>
      );
    case "thinking":
      return (
        <li className="ct-e ct-e-thinking">
          <div className="ct-e-head">Thinking</div>
          <Block text={e.text} />
        </li>
      );
    case "tool_call":
      return (
        <li className="ct-e ct-e-call">
          <div className="ct-e-head">
            <span aria-hidden="true">▸ </span>
            {e.title ?? e.tool ?? "Tool call"}
          </div>
          {e.text && <Block text={e.text} />}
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
          </div>
          {e.text ? <Block text={e.text} /> : <div className="ct-e-none">No output.</div>}
        </li>
      );
    case "file_change":
      return (
        <li className="ct-e ct-e-call">
          <div className="ct-e-head">Changed files</div>
          <Block text={e.text} />
        </li>
      );
    case "user":
      return (
        <li className="ct-e ct-e-user">
          <div className="ct-e-head">Sent to the agent</div>
          <Block text={e.text} />
        </li>
      );
    case "usage":
    case "notice":
      return <li className="ct-e ct-e-muted">{e.text}</li>;
    case "error":
      return (
        <li className="ct-e ct-e-error">
          <div className="ct-e-head">Error</div>
          <Block text={e.text} />
        </li>
      );
    case "raw":
      return (
        <li className="ct-e ct-e-raw">
          <pre className="ct-block">{e.text}</pre>
          {e.clipped && <div className="ct-e-none">This line was cut at {SERVER_LINE_LIMIT.toLocaleString("en-US")} characters when it was saved.</div>}
        </li>
      );
  }
});
