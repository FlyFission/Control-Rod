import { useRememberCard } from "../lib/lastCard.js";
import { useEffect, useState } from "react";
import { PullRequestLine } from "../components/PullRequestLine.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import { ApiError, api } from "../api/client.js";
import type { PackageView, VerificationRecord, WorkPackage } from "../api/types.js";
import { CheckerHistory } from "../components/CheckerHistory.js";
import { CriterionCoverage } from "../components/preparation/CriterionCoverage.js";
import { PreparationPanel } from "../components/preparation/PreparationPanel.js";
import { DecisionBar } from "../components/DecisionBar.js";
import { OutputItem } from "../components/OutputPreview.js";
import { RunTranscript } from "../components/AgentPanel.js";
import { RunOutputs } from "../components/RunOutputs.js";
import { RunCard } from "../components/RunLog.js";
import { STATUS_LABEL, independenceText, shortDigest, time } from "../lib/format.js";
import { DECISION_LABEL } from "../lib/decide.js";
import { projectDisplayName, useProjects } from "../lib/projects.js";
import { sessionGeneration, sessionIdentity } from "../lib/session.js";
import { PackageLoadError } from "../components/PackageLoadError.js";
import { recentRuns, rememberRun } from "../lib/runPreferences.js";
import { isVisible, liveFallback } from "../lib/live.js";
import { DaemonNotice } from "../components/DaemonNotice.js";
import { FindingDetail, ScopeDriftNote } from "../components/FindingDetail";

const RUNGS: WorkPackage["status"][] = ["draft", "released", "in-work", "in-verification", "accepted"];

export function PackagePage({ id }: { id: string }) {
  useRememberCard(id);
  const projects = useProjects();
  const q = useQuery({ queryKey: ["package", id], queryFn: () => api.packageView(id) });

  const hash = useRouterState({ select: (st) => st.location.hash });
  const focusedRunId = hash.startsWith("run-") ? hash.slice(4) : null;
  const exact = useQuery({
    queryKey: ["run", id, focusedRunId],
    queryFn: () => api.exactRun(id, focusedRunId!),
    enabled: Boolean(focusedRunId),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return isVisible() && (status === "running" || status === "queued") ? liveFallback(5000) : false;
    },
  });
  const session = useQuery({ queryKey: ["session"], queryFn: api.session, enabled: false });
  const viewer = sessionIdentity(session.data);
  const runAvailable = exact.isSuccess && q.isSuccess;
  useEffect(() => {
    if (runAvailable && focusedRunId) rememberRun(viewer, id, focusedRunId);
  }, [runAvailable, viewer, id, focusedRunId]);
  const hasPackage = q.data !== undefined && !q.isError;
  useEffect(() => {
    if (!hasPackage || !hash) return;
    const target = document.getElementById(hash);
    target?.scrollIntoView?.({ block: "start" });
    if (focusedRunId) target?.focus({ preventScroll: true });
  }, [id, hasPackage, hash, focusedRunId]);

  if (q.isLoading) return <p className="muted">Loading</p>;
  if (q.isError || q.data === undefined) {
    return <PackageLoadError id={id} error={q.error} retry={() => void q.refetch()} />;
  }
  const view = q.data;
  const pkg = view.package;
  if (focusedRunId) {
    const run = exact.data;
    const historical = run !== undefined && run.package_revision !== pkg.revision;
    const remembered = recentRuns(viewer).find((entry) => entry.packageId === id && entry.runId === focusedRunId);
    return (
      <div className="package">
        <header className="panel pkg-head">
          <p className="mono small muted">{pkg.id} · {focusedRunId}</p>
          <h1>{pkg.title}</h1>
          <nav className="focused-run-head" aria-label="Run navigation">
            <Link to="/packages/$id" params={{ id }} hash="runs">All runs</Link>
            <Link to="/packages/$id" params={{ id }} hash="decide">Review current revision</Link>
          </nav>
        </header>
        <section id={hash} tabIndex={-1} className="panel focused-run" aria-label="Selected run">
          {exact.isPending ? <p className="muted" role="status">Loading run…</p> : exact.isError ? (
            <p className="muted" role="alert">
              {exact.error instanceof ApiError && exact.error.status === 404
                ? "This run is unavailable for this package."
                : "Could not refresh this run."}
              {!(exact.error instanceof ApiError && exact.error.status === 404) && (
                <button type="button" className="btn small" onClick={() => void exact.refetch()}>Retry</button>
              )}
            </p>
          ) : run && (
            <div key={run.id}>
              <p className="mono small muted">Run revision {run.package_revision}</p>
              {historical && <p className="small muted">Historical run. Current package revision is {pkg.revision}.</p>}
              <div className="run-workbench">
                <RunTranscript
                  packageId={pkg.id}
                  run={run}
                  showStop={!historical && !q.isFetching}
                  bounded
                  initialScroll={remembered?.scroll ?? 0}
                  initialAnchor={remembered?.anchorSeq}
                  onScroll={(scroll, anchorSeq) => rememberRun(viewer, pkg.id, run.id, { scroll, anchorSeq })}
                />
                {run.role === "author" && (
                  <RunOutputs
                    packageId={pkg.id}
                    runId={run.id}
                    succeeded={run.status === "succeeded"}
                    initialOutput={remembered?.outputIndex}
                    onSelect={(outputIndex) => rememberRun(viewer, pkg.id, run.id, { outputIndex })}
                  />
                )}
              </div>
              <RunCard packageId={pkg.id} run={run} readOnly={historical || q.isFetching} focused />
            </div>
          )}
        </section>
      </div>
    );
  }
  return (
    <div className="package">
      <header className="panel pkg-head">
        <p className="mono small muted">
          {pkg.id} · rev {pkg.revision} · {projectDisplayName(pkg.project, projects)}
        </p>
        <h1>{pkg.title}</h1>
        <PullRequestLine pr={view.pull_request} />
        <p className="small">
          <Link to="/packages/$id/case" params={{ id: pkg.id }}>
            Open the case view (preview)
          </Link>
        </p>
        <div className="pkg-tags">
          <span className="tag">{pkg.mode}</span>
          <span className="tag">{pkg.rigor_mode}</span>
          <span className="tag" title="Data lane: the package's own lane, raised by anything it was derived from">
            {view.effective_lane ?? pkg.data_lane} lane
          </span>
          {pkg.discipline !== undefined && <span className="tag">{pkg.discipline}</span>}
        </div>
        <ol className="rungs" aria-label="Status">
          {RUNGS.map((r) => (
            <li key={r} className={r === pkg.status ? "rung current" : RUNGS.indexOf(r) < RUNGS.indexOf(pkg.status) ? "rung past" : "rung"} aria-current={r === pkg.status ? "step" : undefined}>
              {STATUS_LABEL[r]}
            </li>
          ))}
          {pkg.status === "closed" && <li className="rung current">Closed</li>}
        </ol>
      </header>

      <div className="pkg-grid">
        <div className="pkg-col">
          <Objective pkg={pkg} />
          <Preparation pkg={pkg} view={view} />
          <Criteria pkg={pkg} etag={view.draft_etag} enrolled={view.preparation_enrolled ?? false} />
          <section id="runs" className="panel" aria-labelledby="runs-title">
            <h2 id="runs-title">Runs</h2>
            <DaemonNotice running={view.runs.filter((r) => r.status === "running").length} />
            {view.runs.length === 0 && <p className="muted">No runs yet.</p>}
            {view.runs.map((run) => (
              <RunCard key={run.id} packageId={pkg.id} run={run} />
            ))}
          </section>
        </div>
        <div className="pkg-col">
          <DecisionBar view={view} />
          <section className="panel" aria-labelledby="out-title">
            <h2 id="out-title">Outputs</h2>
            {view.outputs.length === 0 && <p className="muted">No outputs yet.</p>}
            <ul className="outputs">
              {view.outputs.map((a) => (
                <OutputItem key={a.path} packageId={pkg.id} artifact={a} />
              ))}
            </ul>
          </section>
          <PreCheck record={view.pre_check} />
          <ScopeDriftNote drift={view.scope_drift} />
          <CheckerHistory blocked={view.check_blocked} warning={view.check_warning} attempts={view.checker_attempts} overrides={view.recheck_overrides} />
          <CriterionCoverage view={view} />
          <Decisions view={view} />
        </div>
      </div>
    </div>
  );
}

/** What the package asks for: its objective, deliverables and assumptions. */
export function Objective({ pkg }: { pkg: WorkPackage }) {
  return (
    <section className="panel" aria-labelledby="obj-title">
      <h2 id="obj-title">Objective</h2>
      <p>{pkg.objective}</p>
      <h3>Deliverables</h3>
      <ul>
        {pkg.deliverables.map((d) => (
          <li key={d.id}>
            <span className="mono small">{d.id}</span> {d.type}
            {d.format !== undefined && d.format.length > 0 && <span className="muted small"> ({d.format.join(", ")})</span>}
          </li>
        ))}
      </ul>
      {(pkg.assumptions ?? []).length > 0 && (
        <>
          <h3>Assumptions</h3>
          <ul>
            {(pkg.assumptions ?? []).map((a) => (
              <li key={a.id}>
                <span className="mono small">{a.id}</span> {a.statement}
                {a.requires_confirmation && <span className="tag small-tag">confirm</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/**
 * Acceptance criteria. Editable while the package is a draft; fixed once released. Editing works on
 * the draft as it was when editing began: background refreshes never replace what is being typed, and
 * a save that finds the draft changed says so and keeps the text, instead of losing it.
 */
/**
 * The package's preparation panel, keyed by package: moving to another package mounts a fresh
 * panel, so an unsaved draft of one package never carries over to the next.
 */
export function Preparation({ pkg, view }: { pkg: WorkPackage; view: PackageView }) {
  return <PreparationPanel key={pkg.id} pkg={pkg} enabled={view.preparation_enabled ?? false} enrolled={view.preparation_enrolled ?? false} />;
}

export function Criteria({ pkg, etag, enrolled }: { pkg: WorkPackage; etag?: string | undefined; enrolled:boolean }) {
  const qc = useQueryClient();
  const editable = pkg.status === "draft" && !enrolled && etag !== undefined;
  const [text, setText] = useState(pkg.acceptance_criteria.join("\n"));
  const [editing, setEditing] = useState(false);
  const [base, setBase] = useState<{ pkg: WorkPackage; etag: string } | null>(null);
  useEffect(() => {
    if (!editing) setText(pkg.acceptance_criteria.join("\n"));
  }, [pkg.acceptance_criteria, editing]);
  const startEditing = () => {
    setBase({ pkg, etag: etag! });
    setText(pkg.acceptance_criteria.join("\n"));
    setEditing(true);
  };
  // The page's copy may itself be stale (the refresh not in yet, or the event stream down), so the
  // latest draft is read from the server. Only once that read succeeds does it replace the text and
  // the tag the next save sends; if it fails, the person's text stays and the stale notice stays.
  const latest = useMutation({
    mutationFn: () => api.packageView(pkg.id),
    onSuccess: (fresh) => {
      qc.setQueryData<PackageView>(["package", pkg.id], fresh);
      if (fresh.package.status !== "draft" || fresh.draft_etag === undefined) {
        setEditing(false);
        setBase(null);
        save.reset();
        return;
      }
      setBase({ pkg: fresh.package, etag: fresh.draft_etag });
      setText(fresh.package.acceptance_criteria.join("\n"));
      save.reset();
    },
  });
  const loadLatest = () => latest.mutate();
  const save = useMutation({
    mutationFn: (criteria: string[]) => api.updatePackage({ ...base!.pkg, acceptance_criteria: criteria }, base!.etag),
    onMutate: () => ({ startedUnder: sessionGeneration() }),
    onSuccess: ({ data, etag: saved }, _criteria, context) => {
      // A save that finishes after a sign-out must not write the earlier person's draft back.
      if (context?.startedUnder !== sessionGeneration()) return;
      // The save answers with the draft as stored and its new tag; the page shows them at once, so a
      // later edit never starts from the old tag, even if the background refresh fails.
      qc.setQueryData<PackageView>(["package", pkg.id], (old) =>
        old ? { ...old, package: data, ...(saved ? { draft_etag: saved } : {}) } : old);
      setEditing(false);
      setBase(null);
      void qc.invalidateQueries({ queryKey: ["package", pkg.id] });
    },
  });
  const stale = save.error instanceof ApiError && save.error.code === "stale";
  const criteria = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  return (
    <section id="criteria" className="panel" aria-labelledby="crit-title">
      <div className="panel-head">
        <h2 id="crit-title">Acceptance criteria</h2>
        {editable && !editing && (
          <button type="button" className="btn ghost small" onClick={startEditing}>
            Edit
          </button>
        )}
      </div>
      {editing ? (
        <>
          <label className="field">
            <span>One criterion per line</span>
            <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="decide-buttons">
            <button
              type="button"
              className="btn primary small"
              disabled={criteria.length === 0 || save.isPending}
              onClick={() => save.mutate(criteria)}
            >
              Save
            </button>
            <button type="button" className="btn ghost small" onClick={() => { setEditing(false); setBase(null); save.reset(); latest.reset(); }}>
              Cancel
            </button>
          </div>
          {stale ? (
            <div role="alert" className="error">
              <p>These criteria changed since you started editing. Your text is still here.</p>
              <button type="button" className="btn ghost small" disabled={latest.isPending} onClick={loadLatest}>
                Load the latest criteria
              </button>
              {latest.isError && <p>Could not load the latest criteria. Your text is still here; try again.</p>}
            </div>
          ) : save.isError && (
            <p role="alert" className="error">
              {save.error instanceof Error ? save.error.message : "Could not save."}
            </p>
          )}
        </>
      ) : (
        <ol className="criteria">
          {pkg.acceptance_criteria.map((c, i) => (
            <li key={i}>{c}</li>
          ))}
        </ol>
      )}
      {!editable && <p className="muted small">{enrolled && pkg.status === "draft" ? "Edit these criteria in guided preparation." : "Fixed at release. Return the package to change them."}</p>}
    </section>
  );
}

export function PreCheck({ record }: { record: VerificationRecord | undefined }) {
  return (
    <section className="panel" aria-labelledby="pc-title">
      <h2 id="pc-title">Pre-check</h2>
      {record === undefined ? (
        <p className="muted">Not done yet. An agent with a fresh context checks the output against the criteria.</p>
      ) : (
        <>
          <p>
            <span className={`tag outcome-${record.outcome}`}>{record.outcome}</span>{" "}
            <span className="muted small">
              by {record.verifier} · {record.method}
            </span>
          </p>
          {independenceText(record) !== null && (
            <p className={record.independence?.runtime === "shared" ? "error small" : "muted small"}>{independenceText(record)}</p>
          )}
          {record.findings.length === 0 ? (
            <p className="muted">No findings.</p>
          ) : (
            <ul className="findings">
              {record.findings.map((f) => (
                <li key={f.id}>
                  <span className={`tag sev-${f.severity}`}>{f.severity}</span> <span className="mono small">{f.id}</span> {f.text}
                  <FindingDetail finding={f} />
                  {f.resolution !== undefined && <p className="muted small">Resolution: {f.resolution}</p>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

export function Decisions({ view }: { view: PackageView }) {
  return (
    <section className="panel" aria-labelledby="dec-title">
      <h2 id="dec-title">Decisions</h2>
      {view.decisions.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <ul className="decisions">
          {view.decisions.map((d) => (
            <li key={d.id}>
              <strong>{DECISION_LABEL[d.kind]}</strong>, version {d.package_revision + 1}, by {d.actor.id.startsWith("policy:") ? "your signing settings" : d.actor.id}{" "}
              <span className="muted small" title={`Signed over ${shortDigest(d.subject_digest)}`}>{time(d.decided_at)}</span>
              {d.reason !== undefined && <p className="small">{d.reason}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
