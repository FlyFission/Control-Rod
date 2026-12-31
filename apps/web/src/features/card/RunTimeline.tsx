import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { PackageView, Run } from "../../api/types.js";
import { agentLabel } from "../../lib/council.js";
import { runtimeName } from "../../lib/runtimeName.js";
import { stalledRun } from "../../lib/next.js";
import { isVisible } from "../../lib/live.js";
import { intervalText, timeline } from "./timelineModel.js";
import "./run-timeline.css";

const roles: Record<Run["role"], string> = {
  intake: "Planning", author: "Author", "pre-check": "Check",
  "requirements-preparer": "Requirements", "technical-preparer": "Technical preparation",
};

function status(run: Run, view: PackageView) {
  if (run.outcome_unknown && !run.reconciliation) return "Outcome unknown";
  if (run.status === "queued") return run.waiting_reason || run.waiting_cause ? "Held" : "Queued";
  if (run.status === "running") return run.stop_requested_at ? "Stopping" : "Running";
  if (run.status === "failed" && run.label === "Not started") return "Not started";
  const unsuccessful = { failed: "Failed", stopped: "Stopped", lost: "Lost" };
  if (run.role === "pre-check") {
    const attempt = view.checker_attempts?.find(a => a.run_id === run.id && a.package_revision === run.package_revision);
    if (run.status === "succeeded" && attempt && ["pass", "fail", "inconclusive"].includes(attempt.outcome))
      return `Verdict · ${attempt.outcome}`;
    if (run.status !== "succeeded") return `${unsuccessful[run.status]} · No verdict`;
  }
  if (run.status === "succeeded") return run.tests?.outcome === "failed" ? "Tests failed" : "Finished";
  return unsuccessful[run.status];
}

function useVisibleClock(live: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return;
    let timer: number | undefined;
    function refresh() { tick(n => n + 1); }
    function schedule() {
      window.clearInterval(timer);
      if (isVisible()) {
        refresh();
        timer = window.setInterval(refresh, 1000);
      }
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [live]);
  return Date.now();
}

export function RunTimeline({ view, selected, choose }: {
  view: PackageView; selected: Run | undefined; choose: (id: string) => void;
}) {
  const pkg = view.package;
  const revision = selected?.package_revision ?? pkg.revision;
  const current = revision === pkg.revision;
  const dependencies = current ? pkg.depends_on ?? [] : [];
  const live = current && view.runs.some(r => r.package_revision === revision && (r.status === "queued" || r.status === "running"));
  const now = useVisibleClock(live);
  const { rows, elapsed, longest, longestWait } = timeline(view.runs, revision, now);
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? rows : rows.filter((r, i) => i >= rows.length - 4 || r.run.id === selected?.id);
  if (!rows.length && !dependencies.length) return null;
  const stalled = current && !live && (pkg.status === "in-work" || pkg.status === "in-verification")
    ? stalledRun(view.runs, revision) : undefined;
  const pct = (n: number) => `${elapsed ? n / elapsed * 100 : 0}%`;
  return (
    <section className="panel run-timeline" aria-label="Run timeline">
      <header>
        <h2>Run timeline</h2>
        <span className="small muted">{current ? "Revision" : "Historical revision"} {revision}</span>
        {elapsed !== null && <strong>{intervalText(elapsed)} elapsed</strong>}
      </header>
      {dependencies.length > 0 && (
        <div className="rt-deps small">
          <strong>Depends on</strong>
          {dependencies.map(d => (
            <span key={d.package_id}>
              <Link to="/packages/$id" params={{ id: d.package_id }}>{d.package_id}</Link>
              {d.reason && ` · ${d.reason}`}
            </span>
          ))}
        </div>
      )}
      {rows.length > 0 && <>
        {elapsed === null ? <p className="small muted">Timing incomplete. Only recorded durations are shown.</p> :
          <div className="rt-key small muted">
            <span><i className="rt-wait" />Queued</span><span><i className="rt-work" />Running</span>
            {rows.length > 1 && longestWait && <button type="button" onClick={() => choose(longestWait.run.id)}>
              Longest wait · {longestWait.run.id} · {intervalText(longestWait.wait!)}
            </button>}
            {rows.length > 1 && longest && <button type="button" onClick={() => choose(longest.run.id)}>
              Longest run · {longest.run.id} · {intervalText(longest.work!)}
            </button>}
          </div>}
        {(visible.length < rows.length || expanded) && rows.length > 4 && (
          <button type="button" className="btn small" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show recent runs" : `Show all ${rows.length} runs`}
          </button>
        )}
        <ol>
          {visible.map(({ run, offset, wait, work }) => (
            <li key={run.id}>
              <button type="button" aria-pressed={selected?.id === run.id} onClick={() => choose(run.id)}>
                <span className="rt-identity">
                  <strong>{roles[run.role]} · {agentLabel(runtimeName(run.runtime.provider))}</strong>
                  <span className="small muted">Round {run.round} · {run.id}{run.requeue_of && ` · Retry of ${run.requeue_of}`}</span>
                </span>
                {elapsed !== null && offset !== null && wait !== null && <span className="rt-track" aria-hidden="true">
                  <i className="rt-wait" style={{ marginLeft: pct(offset), width: pct(wait) }} />
                  {work !== null && <i className="rt-work" style={{ width: pct(work) }} />}
                </span>}
                <span className="rt-state">
                  <strong className={run.id === stalled?.id ? "error" : ""}>{status(run, view)}</strong>
                  <span className="small muted">{wait === null ? "Timing unavailable" :
                    `${intervalText(wait)} wait${work !== null ? ` · ${intervalText(work)} run` : ""}`}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
        {selected && <footer className="small">
          <span className="mono">{selected.id}</span>
          <Link to="/packages/$id" params={{ id: pkg.id }} hash={`run-${selected.id}`}>
            {selected.id === stalled?.id ? "Review recovery options" : "Open run details"}
          </Link>
        </footer>}
      </>}
    </section>
  );
}
