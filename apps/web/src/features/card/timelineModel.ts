import type { Run } from "../../api/types.js";

export function intervalText(ms: number): string {
  if (ms > 0 && ms < 1000) return "<1s";
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function measure(run: Run, now: number) {
  const queued = Date.parse(run.queued_at);
  const live = run.status === "running" || run.status === "queued";
  const end = live ? now : Date.parse(run.finished_at ?? "");
  // A run failed or stopped before dispatch is a completed queue interval without an execution.
  const waiting = run.status === "queued" || (run.status === "failed" && run.label === "Not started") || (run.status === "stopped" && !run.started_at);
  const start = waiting ? end : Date.parse(run.started_at ?? "");
  if (!(queued <= start && start <= end) || (live && run.finished_at) || (waiting && run.started_at))
    return { run, queued, end, wait: null, work: null };
  return { run, queued, end, wait: start - queued, work: waiting ? null : end - start };
}

/** Wall-clock span, including gaps and overlaps. Never rank a partial set of timings. */
export function timeline(runs: readonly Run[], revision: number, now: number) {
  const times = runs.filter(r => r.package_revision === revision).map(r => measure(r, now))
    .sort((a, b) => (Number.isFinite(a.queued) ? a.queued : Infinity) - (Number.isFinite(b.queued) ? b.queued : Infinity));
  const start = times[0]?.queued ?? 0;
  const complete = times.length > 0 && times.every(t => t.wait !== null);
  const elapsed = complete ? times.reduce((end, t) => Math.max(end, t.end), start) - start : null;
  const rows = times.map(t => ({ ...t, offset: complete ? t.queued - start : null }));
  function longestPart(part: "wait" | "work") {
    if (!complete) return undefined;
    let best: (typeof rows)[number] | undefined;
    for (const row of rows) if ((row[part] ?? 0) > (best?.[part] ?? 0)) best = row;
    return best;
  }
  return { rows, elapsed, longest: longestPart("work"), longestWait: longestPart("wait") };
}
