import { memo, useContext, useEffect, useId, useLayoutEffect, useMemo, useState } from "react";
import type { Run } from "../api/types.js";
import { STORY_TEXT_CAP } from "../features/case/StoryLine.js";
import { runStatusText } from "./RunLog.js";
import { TailContext } from "./run-tail.js";
import {
  type Group,
  type RunStory,
  type TickRow,
  type Totals,
  SKIPPED_NOTICE,
  SKIPPED_NOTICE_AT,
  clockOfDay,
  closingUsageText,
  durationText,
  groupHeading,
  groupSummary,
  liveTick,
  liveText,
  mergeRepeats,
} from "./run-story.js";

/**
 * The Condensed Run view's body: a summary strip, then the run as the agent's sentences with the
 * tool steps after each folded into one summary row that opens to the ticks. All text nodes.
 */

export const EVERY_KEY = "controlrod.terminal.runEveryStep";

export function readEvery(): boolean {
  try {
    return localStorage.getItem(EVERY_KEY) === "on";
  } catch {
    return false;
  }
}

export function writeEvery(on: boolean) {
  try {
    if (on) localStorage.setItem(EVERY_KEY, "on");
    else localStorage.removeItem(EVERY_KEY);
  } catch {
    /* storage off */
  }
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A clock that moves on while a run is going: the run's length is re-read every 30 seconds. */
function useNow(live: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [live]);
  return now;
}

/** "Running for 26 min", "Finished in 14 min", "Failed after 3 min". */
export function stateText(run: Pick<Run, "status" | "started_at" | "finished_at" | "waiting_reason" | "waiting_cause" | "label" | "stop_requested_at">, now: number): string {
  const start = run.started_at ? Date.parse(run.started_at) : NaN;
  const end = run.status === "running" ? now : run.finished_at ? Date.parse(run.finished_at) : NaN;
  const span = Number.isNaN(start) || Number.isNaN(end) ? undefined : durationText(end - start);
  switch (run.status) {
    case "running":
      return run.stop_requested_at !== undefined ? "Stopping: waiting for the daemon to confirm" : span ? `Running for ${span}` : "Running";
    case "succeeded":
      return span ? `Finished in ${span}` : "Finished";
    case "failed":
      return span ? `Did not finish, after ${span}` : "Did not finish";
    default:
      return capital(runStatusText(run));
  }
}

/** Where the run stands, in a line or two, and the controls for reading it. */
export function RunSummary({ run, live, story, totals, filtered, onFiltered, every, onEvery }: {
  run: Run;
  live: boolean;
  story: RunStory;
  totals: Totals;
  filtered: boolean;
  onFiltered: (on: boolean) => void;
  every: boolean;
  onEvery: (on: boolean) => void;
}) {
  const now = useNow(run.status === "running");
  const noticeId = useId();
  const counts = [
    `${totals.steps} ${totals.steps === 1 ? "step" : "steps"}`,
    ...(totals.failed ? [`${totals.failed} failed`] : []),
    ...(totals.skipped ? [`${totals.skipped} skipped (needed permission)`] : []),
  ].join(" · ");
  return (
    <div className="rs-strip small" role="region" aria-label="Run summary">
      <div className="rs-strip-line">
        <strong data-state={run.status}>{stateText(run, now)}</strong>
        <span className="muted">{counts}</span>
        <label className="rs-every">
          <input type="checkbox" checked={every} onChange={(e) => onEvery(e.target.checked)} /> Show every step
        </label>
      </div>
      {story.latest !== undefined && (
        <div className="rs-now" title={story.latest}>
          <span className="muted">{live ? "Now: " : "Last said: "}</span>
          {story.latest}
        </div>
      )}
      {(totals.skipped > SKIPPED_NOTICE_AT || filtered) && (
        <div className="rs-skipnote" id={noticeId}>
          <span>{SKIPPED_NOTICE}</span>{" "}
          <button type="button" className="btn ghost small" aria-pressed={filtered} aria-describedby={noticeId} onClick={() => onFiltered(!filtered)}>
            {filtered ? "Show everything" : "Show them"}
          </button>
        </div>
      )}
    </div>
  );
}

const MARKS = { ok: "✓", failed: "✕", skipped: "✕", running: "…", unknown: "…" } as const;
const MARK_NAMES = { ok: "succeeded", failed: "failed", skipped: "skipped, needed permission", running: "running", unknown: "no result reported" } as const;

const Row = memo(function Row({ row }: { row: TickRow }) {
  return (
    <li className="rs-tick" data-status={row.status}>
      <span className="story-mark" role="img" aria-label={MARK_NAMES[row.status]}>
        {MARKS[row.status]}
      </span>
      <span className="rs-tick-text">{row.text}</span>
      {row.count > 1 && <span className="rs-count"> ×{row.count}</span>}
      {row.status === "unknown" && <span className="muted"> No result: the run ended first.</span>}
      {row.error && <div className="rs-error">{row.error}</div>}
    </li>
  );
});

/** The agent's sentence. A long one starts at its first words, with a button for the rest. */
function Said({ text, at }: { text: string; at: number | undefined }) {
  const [all, setAll] = useState(false);
  const long = text.length > STORY_TEXT_CAP;
  return (
    <div className="rs-said">
      <span className="rs-time muted" aria-hidden={at === undefined || undefined}>
        {at === undefined ? "" : <time dateTime={new Date(at).toISOString()}>{clockOfDay(at)}</time>}
      </span>
      <p className="rs-said-text">
        {long && !all ? `${text.slice(0, STORY_TEXT_CAP).trimEnd()}…` : text}
        {long && (
          <>
            {" "}
            <button type="button" className="btn ghost small" aria-expanded={all} onClick={() => setAll((v) => !v)}>
              {all ? "Show less" : "Show more"}
            </button>
          </>
        )}
      </p>
    </div>
  );
}

interface GroupProps {
  group: Group;
  /** The run is going and this is its newest group. */
  current: boolean;
  runEnded: boolean;
  every: boolean;
  /** Held open (the permission filter). */
  pinned: boolean;
}

const GroupView = memo(
  function GroupView({ group, current, runEnded, every, pinned }: GroupProps) {
    const [user, setUser] = useState<boolean | null>(null);
    const open = pinned || every || (user ?? current);
    const tail = useContext(TailContext);
    const listId = useId();
    useLayoutEffect(() => tail.restore(), [open, tail]);
    const rows = useMemo(() => (open ? mergeRepeats(group.ticks, runEnded) : []), [open, group.ticks, runEnded]);
    const live = current ? liveTick(group) : undefined;
    const summary = groupSummary(group.ticks, { live: current, runEnded });
    return (
      <li className="rs-group" data-current={current || undefined}>
        {group.said ? <Said text={group.said.text} at={group.said.at} /> : <div className="rs-start muted">{groupHeading(group)}</div>}
        {group.ticks.length > 0 && (
          <div className="rs-activity">
            <button
              type="button"
              className="rs-toggle"
              aria-expanded={open}
              aria-controls={listId}
              disabled={pinned || every}
              onClick={(e) => {
                tail.anchor(e.currentTarget);
                if (!open) tail.pause();
                setUser(!open);
              }}
            >
              <span className="rs-chevron" aria-hidden="true">
                {open ? "▾" : "▸"}
              </span>
              <span className="rs-summary">{summary}</span>
            </button>
            {live && <div className="rs-live">{liveText(live)}</div>}
            <ul id={listId} className="rs-ticks" hidden={!open}>
              {rows.map((r) => (
                <Row key={r.key} row={r} />
              ))}
            </ul>
          </div>
        )}
        {group.notes.map((n) => (
          <div key={n.seq} className="rs-note" data-kind={n.kind}>
            {n.text}
          </div>
        ))}
      </li>
    );
  },
  (a, b) => a.group.sig === b.group.sig && a.current === b.current && a.runEnded === b.runEnded && a.every === b.every && a.pinned === b.pinned,
);

/** The groups, newest last, with the run's close under them. */
export function StoryList({ story, live, every, pinned }: { story: RunStory; live: boolean; every: boolean; pinned: boolean }) {
  const lastKey = story.groups.at(-1)?.key;
  return (
    <>
      <ol className="story ct-story rs-list">
        {story.groups.map((g) => (
          <GroupView key={g.key} group={g} current={live && g.key === lastKey} runEnded={!live} every={every} pinned={pinned} />
        ))}
      </ol>
      {!pinned && story.usage && <p className="rs-end muted">{closingUsageText(story.usage)}</p>}
      {!pinned && story.ended && <p className="rs-end muted">{story.ended}</p>}
    </>
  );
}
