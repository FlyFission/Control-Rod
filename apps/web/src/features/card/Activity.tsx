import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, explain } from "../../api/client.js";
import type { PackageView, Run } from "../../api/types.js";
import { STATUS_LABEL, time } from "../../lib/format.js";
import { isVisible, liveFallback } from "../../lib/live.js";
import { attestationLines, readAllRunEvents, readNote, stopState, sumUsage, writeNote, type UsageTotals } from "../../lib/usage.js";
import { RunTimeline } from "./RunTimeline.js";
import { StoryLine } from "../case/StoryLine.js";
import { story } from "../case/story.js";

/** Steps shown at first; earlier ones open on request so a long run does not flood the page. */
export const FEED_WINDOW = 300;

const ROLE: Record<string, string> = { intake: "Intake", author: "Author", "pre-check": "Pre-check" };
const RUN_STATUS: Record<string, string> = { queued: "Queued", running: "Running", succeeded: "Succeeded", failed: "Did not finish", stopped: "Stopped", lost: "Lost" };

const isLiveRun = (r: Run) => r.status === "queued" || r.status === "running";

/** The run shown first: the live one if any, otherwise the latest queued. */
export function defaultRun(runs: readonly Run[]): Run | undefined {
  const sorted = [...runs].sort((a, b) => b.queued_at.localeCompare(a.queued_at));
  return sorted.find(isLiveRun) ?? sorted[0];
}

/**
 * The Activity tab (board redesign M5): one run's recorded events as a story, its token use with the
 * API's own settlement rules, the sandbox attestation per claim, Stop with the outcome the daemon
 * recorded, and a note for the next run. There is no steering: nothing typed here reaches a run.
 */
export function Activity({ view }: { view: PackageView }) {
  const pkg = view.package;
  const runs = useMemo(() => [...view.runs].sort((a, b) => b.queued_at.localeCompare(a.queued_at)), [view.runs]);
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const run = runs.find((r) => r.id === chosen) ?? defaultRun(runs);

  return (
    <div className="card-activity">
      <RunTimeline view={view} selected={run} choose={setChosen} />
      {runs.length === 0 ? (
        <section className="panel">
          <h2>Activity</h2>
          <p className="muted">No runs yet. A run starts when the package is released.</p>
        </section>
      ) : (
        <>
          {(runs.length > 4 || runs.some(r => r.package_revision !== pkg.revision)) && (
            <label className="field card-run-pick">
              <span>Run</span>
              <select value={run?.id} onChange={(e) => setChosen(e.target.value)}>
                {runs.map((r) => (
                  <option key={r.id} value={r.id}>
                    {ROLE[r.role] ?? r.role} · rev {r.package_revision} · round {r.round} · {RUN_STATUS[r.status] ?? r.status} · {time(r.queued_at)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {run && <RunActivity key={run.id} packageId={pkg.id} run={run} current={run.package_revision === pkg.revision} />}
        </>
      )}
      <NoteBox packageId={pkg.id} revision={pkg.revision} status={STATUS_LABEL[pkg.status] ?? pkg.status} />
    </div>
  );
}

function RunActivity({ packageId, run, current }: { packageId: string; run: Run; current: boolean }) {
  const qc = useQueryClient();
  const live = isLiveRun(run);
  const events = useQuery({
    queryKey: ["card-run-events", packageId, run.id, run.status],
    queryFn: () => readAllRunEvents(packageId, run.id),
    refetchInterval: () => (live && isVisible() ? liveFallback(5000) : false),
  });
  const stop = useMutation({
    mutationFn: () => api.stopRun(packageId, run.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["package", packageId] }),
  });
  const [showAll, setShowAll] = useState(false);
  const steps = useMemo(() => (events.data ? story(events.data.events) : []), [events.data]);
  const shown = showAll ? steps : steps.slice(-FEED_WINDOW);
  const usage: UsageTotals | undefined = events.data ? sumUsage(events.data.events, { failed: events.data.failed }) : events.isError ? sumUsage([], { failed: true }) : undefined;
  const stopping = stopState(run);
  const canStop = current && live && !run.stop_requested_at;
  const model = run.trace?.reported_model ?? run.runtime.model;

  return (
    <>
      <section className="panel" aria-labelledby="act-run-title">
        <div className="panel-head">
          <h2 id="act-run-title">
            {ROLE[run.role] ?? run.role} run <span className="mono small muted">{run.id}</span>
          </h2>
          {canStop && (
            <button type="button" className="btn small" disabled={stop.isPending} onClick={() => stop.mutate()}>
              Stop
            </button>
          )}
        </div>
        <p>
          <span className="tag">{RUN_STATUS[run.status] ?? run.status}</span>{" "}
          <span className="muted small">
            {run.runtime.provider}
            {model ? ` · ${model}` : ""} · revision {run.package_revision}, round {run.round}
            {run.started_at ? ` · started ${time(run.started_at)}` : ""}
            {run.finished_at ? ` · finished ${time(run.finished_at)}` : ""}
          </span>
        </p>
        {stopping && (
          <p role="status" className={stopping.final ? "small" : "small card-stopping"}>
            {stopping.label}
            {!stopping.final && run.stop_requested_at ? ` since ${time(run.stop_requested_at)}; the daemon has not confirmed the stop yet.` : "."}
            {run.outcome_unknown && !run.reconciliation ? ` ${run.outcome_unknown.reason}` : ""}
          </p>
        )}
        {run.waiting_reason && run.status === "queued" && <p className="small muted">Waiting: {run.waiting_reason}</p>}
        {run.error && <p className="small error">{run.error}</p>}
        {stop.error && (
          <p className="error small" role="alert">
            {explain(stop.error, "The stop was not recorded.")}
          </p>
        )}
      </section>

      <div className="card-facts">
        <section className="panel" aria-labelledby="act-usage-title">
          <h3 id="act-usage-title">Usage</h3>
          <UsageFacts usage={usage} loading={events.isPending} />
          <p className="muted small">Cost not reported: no runtime reports cost.</p>
          <Limits run={run} />
        </section>
        <section className="panel" aria-labelledby="act-attest-title">
          <h3 id="act-attest-title">Sandbox attestation</h3>
          <ul className="card-claims">
            {attestationLines(run).map((l) => (
              <li key={l.claim}>
                <span className={`tag claim-${l.result.replace(" ", "-")}`}>{l.result}</span> {l.claim}
              </li>
            ))}
          </ul>
          <p className="muted small">A claim is observed only when the daemon's probe recorded evidence for it.</p>
        </section>
      </div>

      <section className="panel" aria-labelledby="act-feed-title">
        <div className="panel-head">
          <h3 id="act-feed-title">What the agent did</h3>
          {live && <span className="muted small">Refreshes while the run is live</span>}
        </div>
        {events.isPending ? (
          <p className="muted" role="status">
            Loading events…
          </p>
        ) : events.isError ? (
          <p role="alert">
            Could not load this run's events.{" "}
            <button type="button" className="btn small" onClick={() => void events.refetch()}>
              Retry
            </button>
          </p>
        ) : steps.length === 0 ? (
          <p className="muted">No events recorded yet.</p>
        ) : (
          <>
            {events.data?.failed && <p className="small" role="status">Some pages of events could not be loaded; the story below is partial.</p>}
            {steps.length > shown.length && (
              <button type="button" className="btn ghost small" onClick={() => setShowAll(true)}>
                Show {steps.length - shown.length} earlier steps
              </button>
            )}
            <ol className="story card-feed">
              {shown.map((s) => (
                <StoryLine key={s.seq} step={s} />
              ))}
            </ol>
          </>
        )}
      </section>
    </>
  );
}

function UsageFacts({ usage, loading }: { usage: UsageTotals | undefined; loading: boolean }) {
  if (loading || usage === undefined) return <p className="muted small">Reading usage…</p>;
  if (usage.withheld) return <p className="small">{usage.withheld[0]!.toUpperCase() + usage.withheld.slice(1)}.</p>;
  if (!usage.reported) return <p className="small">Usage not reported.</p>;
  const row = (label: string, n: number | undefined) => (
    <div key={label}>
      <dt>{label}</dt>
      <dd>{n === undefined ? <span className="muted">not reported</span> : `${n.toLocaleString()} tokens`}</dd>
    </div>
  );
  return <dl className="card-usage">{[row("Input", usage.input), row("Output", usage.output), row("Cached", usage.cached)]}</dl>;
}

/** The hard limits that apply: the run time limit and any minutes reserved against a budget. */
function Limits({ run }: { run: Run }) {
  const lines: string[] = [];
  if (run.budget_ceiling_seconds) lines.push(`Run time limit: ${Math.round(run.budget_ceiling_seconds / 60)} minutes`);
  if (run.reserve_minutes) lines.push(`Minutes reserved against budgets: ${run.reserve_minutes}`);
  if (lines.length === 0) return null;
  return (
    <ul className="small card-limits">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

/** A note for the next run. It is kept in this tab only and goes with a Return decision as its reason. */
function NoteBox({ packageId, revision, status }: { packageId: string; revision: number; status: string }) {
  const [text, setText] = useState(() => readNote(packageId, revision));
  useEffect(() => setText(readNote(packageId, revision)), [packageId, revision]);
  return (
    <section className="panel" aria-labelledby="act-note-title">
      <h3 id="act-note-title">Note for the next run</h3>
      <p className="muted small" id="act-note-why">
        To change what a running agent does now, send it a note from the card on the board. A note written here is for after the work is done:
        when you return this revision ({status}), it is offered as the return reason.
      </p>
      <textarea
        aria-labelledby="act-note-title"
        aria-describedby="act-note-why"
        rows={3}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          writeNote(packageId, revision, e.target.value);
        }}
      />
    </section>
  );
}
