import { useRememberCard } from "../../lib/lastCard.js";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client.js";
import type { ActionDescriptor, DecisionKind, PackageView, Run, VerificationRecord, WorkPackage } from "../../api/types.js";
import { decisionLabel } from "../../lib/decide.js";
import { decidedLine, isFinished, stageSentence } from "../../lib/cardOutcome.js";
import { CheckerHistory } from "../../components/CheckerHistory.js";
import { DecisionBar } from "../../components/DecisionBar.js";
import { useOfferedActions } from "../../lib/offered.js";
import { StateMark } from "../../components/StateMark.js";
import { RunActions, outcomeUnknown, runState, runStatusText } from "../../components/RunLog.js";
import { isVisible, liveFallback } from "../../lib/live.js";
import { shortDigest } from "../../lib/format.js";
import { type Presentation, TIER_LABEL, presentation } from "./scaling.js";
import { story, traceFacts } from "./story.js";
import { EgressNote } from "../../components/EgressNote.js";
import { StoryLine, allRunEvents } from "./StoryLine.js";
import { PackageLoadError } from "../../components/PackageLoadError.js";
import { DaemonNotice } from "../../components/DaemonNotice.js";
import { FindingDetail } from "../../components/FindingDetail";

const ROLE_WORDS: Record<string, string> = { intake: "Intake", author: "Author", "pre-check": "Pre-check" };

/**
 * The case view (specification 14; plan tasks 3.4 to 3.7), beside the package page. One
 * column in PROVE order: Asked, Ran, Checked, Open, then Sign, with the decision bar never absent.
 * Presentation scales with rigor and grade; floors do not, and the pre-check is shown in every tier.
 */
export function CasePage({ id }: { id: string }) {
  useRememberCard(id);
  const q = useQuery({ queryKey: ["package", id], queryFn: () => api.packageView(id) });
  const actions = useQuery({ queryKey: ["actions", id], queryFn: () => api.packageActions(id) });
  const [everything, setEverything] = useState(false);
  if (q.isLoading) return <p className="muted">Loading</p>;
  if (q.isError || q.data === undefined)
    return <PackageLoadError id={id} error={q.error} retry={() => void q.refetch()} />;
  const view = q.data;
  const pkg = view.package;
  const base = presentation(pkg);
  // "Show everything" opens every section fully; it never changes what the floors require.
  const p: Presentation = everything ? { ...base, asked: "full-inputs", ran: "full", checked: "criteria", criteriaShown: Infinity } : base;
  return (
    <div className="case">
      <header className="panel case-head">
        <Link to="/packages/$id" params={{ id: pkg.id }} className="small case-back">
          ← Back to the card
        </Link>
        <h1>{pkg.title}</h1>
        <p className="case-status">{decidedLine(view) ?? stageSentence(view)}</p>
        <DaemonNotice running={view.runs.filter((r) => r.status === "running").length} />
        <details className="case-about">
          <summary className="small muted">About this card</summary>
          <dl className="case-about-list small">
            <dt>Card</dt>
            <dd className="mono">{pkg.id}</dd>
            <dt>Version</dt>
            <dd>{pkg.revision + 1}</dd>
            <dt>Rigor</dt>
            <dd>{TIER_LABEL[base.tier]}</dd>
            {pkg.grade !== undefined && (
              <>
                <dt>Grade</dt>
                <dd>{pkg.grade}</dd>
              </>
            )}
            {pkg.discipline !== undefined && (
              <>
                <dt>Kind of work</dt>
                <dd>{pkg.discipline}</dd>
              </>
            )}
            <dt>Data lane</dt>
            <dd>{view.effective_lane ?? pkg.data_lane}</dd>
            <dt>Project</dt>
            <dd className="mono">{pkg.project}</dd>
            {view.subject_digest !== undefined && (
              <>
                <dt>Fingerprint of this version</dt>
                <dd className="mono">{shortDigest(view.subject_digest)}</dd>
              </>
            )}
          </dl>
        </details>
        <button type="button" className="btn ghost small" aria-pressed={everything} onClick={() => setEverything((v) => !v)}>
          {everything ? `Show the ${TIER_LABEL[base.tier].toLowerCase()} view` : "Show everything"}
        </button>
      </header>
      <ol className="case-steps">
        <Step n={1} title="Asked" id="asked">
          <Asked pkg={pkg} view={view} p={p} />
        </Step>
        <Step n={2} title="Ran" id="ran">
          <Ran packageId={pkg.id} runs={view.runs} p={p} />
        </Step>
        <Step n={3} title="Checked" id="checked">
          <Checked pkg={pkg} view={view} p={p} />
        </Step>
        <Step n={4} title="Open" id="open">
          <Open view={view} actions={actions.data} actionsFailed={actions.isError} />
        </Step>
        <Step n={5} title="Sign" id="sign">
          {base.personVerification && <p className="small">This grade treats agent checks as pre-checks: a person must verify before the work is accepted.</p>}
          {base.hardwareSigner && <p className="small">This grade needs a credentialed signer with an attested hardware key.</p>}
          <DecisionBar view={view} />
        </Step>
      </ol>
      {/* A finished card has nothing left to sign, so the strip that points at Sign goes away. */}
      {!isFinished(pkg) && <SignStrip view={view} />}
    </div>
  );
}

function Step({ n, title, id, children }: { n: number; title: string; id: string; children: React.ReactNode }) {
  return (
    <li className="case-step" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="case-step-title">
        <span className="case-step-n" aria-hidden="true">
          {n}
        </span>
        {title}
      </h2>
      <div id={id} className="panel">
        {children}
      </div>
    </li>
  );
}

function Asked({ pkg, view, p }: { pkg: WorkPackage; view: PackageView; p: Presentation }) {
  const criteria = pkg.acceptance_criteria;
  const shown = criteria.slice(0, p.criteriaShown);
  const prep = useQuery({ queryKey: ["preparation", pkg.id], queryFn: () => api.preparation(pkg.id), enabled: view.preparation_enrolled === true });
  return (
    <>
      <p className="case-objective">{pkg.objective}</p>
      {p.asked === "line" ? (
        <p className="muted small">
          {criteria.length} acceptance {criteria.length === 1 ? "criterion" : "criteria"}, {pkg.deliverables.length} deliverable
          {pkg.deliverables.length === 1 ? "" : "s"}.
        </p>
      ) : (
        <>
          <h3>Acceptance criteria</h3>
          <ol className="criteria">
            {shown.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ol>
          {shown.length < criteria.length && <p className="muted small">and {criteria.length - shown.length} more, under Show everything.</p>}
          <h3>Deliverables</h3>
          <ul className="plain-list">
            {pkg.deliverables.map((d) => (
              <li key={d.id}>
                <span className="mono small">{d.id}</span> {d.type}
                {d.format !== undefined && d.format.length > 0 && <span className="muted small"> ({d.format.join(", ")})</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {(p.asked === "full" || p.asked === "full-inputs") && (
        <>
          {(pkg.assumptions ?? []).length > 0 && (
            <>
              <h3>Assumptions</h3>
              <ul className="plain-list">
                {(pkg.assumptions ?? []).map((a) => (
                  <li key={a.id}>
                    <span className="mono small">{a.id}</span> {a.statement}
                    {a.requires_confirmation && <span className="tag small-tag">to confirm</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
          <h3>Requirements</h3>
          {view.preparation_enrolled ? (
            prep.data === undefined ? (
              <p className="muted small">{prep.isError ? "The preparation record could not be loaded." : "Loading"}</p>
            ) : (
              <p className="small">
                Guided preparation: requirements {prep.data.confirmed ? "confirmed" : <strong>not yet confirmed</strong>}, digest{" "}
                <span className="mono">{shortDigest(prep.data.requirements_digest)}</span>.
              </p>
            )
          ) : (
            <p className="muted small">Written on the package itself; this package does not use guided preparation, so there is no separate confirmation.</p>
          )}
        </>
      )}
      {p.asked === "full-inputs" && (
        <>
          <h3>Design inputs</h3>
          {pkg.design_inputs.length === 0 ? (
            <p className="muted small">None listed.</p>
          ) : (
            <ul className="plain-list">
              {pkg.design_inputs.map((d) => (
                <li key={`${d.doc}-${d.revision}`}>
                  <span className="mono small">
                    {d.doc} rev {d.revision}
                  </span>{" "}
                  {d.title ?? ""} <span className="muted small">({d.use})</span>
                </li>
              ))}
            </ul>
          )}
          <h3>Methodology</h3>
          {pkg.methodology === undefined ? (
            <p className="muted small">None stated.</p>
          ) : (
            <p className="small">
              {pkg.methodology.method}, {pkg.methodology.status === "approved" ? `approved by ${pkg.methodology.approved_by ?? "a person"}` : <strong>proposed, not approved</strong>}
              {(pkg.methodology.tools ?? []).length > 0 &&
                `; tools: ${(pkg.methodology.tools ?? []).map((t) => `${t.name}${t.qualification ? ` (${t.qualification.replaceAll("-", " ")})` : ""}`).join(", ")}`}
              .
            </p>
          )}
          <p className="muted small">A signed methodology decision arrives with the separate decision kinds; none is recorded here yet.</p>
        </>
      )}
    </>
  );
}

function Ran({ packageId, runs, p }: { packageId: string; runs: Run[]; p: Presentation }) {
  if (runs.length === 0) return <p className="muted">No runs yet.</p>;
  return (
    <ol className="case-runs">
      {runs.map((run, i) => (
        <RunStory key={run.id} packageId={packageId} run={run} p={p} open={p.ran === "full" || (p.ran === "story" && i === runs.length - 1)} />
      ))}
    </ol>
  );
}

/** How many steps of a long story show before "Show all". */
const STORY_SHOWN = 200;

function RunStory({ packageId, run, p, open }: { packageId: string; run: Run; p: Presentation; open: boolean }) {
  const [expanded, setExpanded] = useState(open);
  const [all, setAll] = useState(false);
  const live = run.status === "running" || run.status === "queued";
  const events = useQuery({
    // The status is part of the key, so a run that finishes is read once more in full.
    queryKey: ["run-events", packageId, run.id, run.status],
    queryFn: () => allRunEvents(packageId, run.id),
    enabled: expanded,
    refetchInterval: () => (live && isVisible() ? liveFallback(3000) : false),
  });
  const steps = events.data ? story(events.data) : [];
  const shown = all ? steps : steps.slice(-STORY_SHOWN);
  const facts = traceFacts(run, { attestationRequired: p.attestationRequired });
  const flagged = facts.filter((f) => f.flag !== undefined).length;
  return (
    <li className="case-run">
      <details open={expanded} onToggle={(e) => setExpanded((e.target as HTMLDetailsElement).open)}>
        <summary>
          <StateMark kind={runState(run)} />
          <span className="tag">{ROLE_WORDS[run.role] ?? run.role}</span>
          <span>round {run.round}</span>
          <span className="muted small">{runStatusText(run)}</span>
        </summary>
        {/* How the run was recorded: closed by default, so the story reads first. */}
        <details className="case-facts">
          <summary className="small muted">
            How it ran{flagged > 0 ? `: ${flagged} ${flagged === 1 ? "thing" : "things"} the record cannot show` : ""}
          </summary>
          <dl className="facts">
            {facts.map((f) => (
              <div key={f.label} className={f.flag ? "fact flagged" : "fact"}>
                <dt>{f.label}</dt>
                <dd>
                  <span className="mono">{f.value}</span>
                  {f.flag && <span className="fact-flag">{f.flag}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </details>
        {run.error !== undefined && (
          <p className="error small" role="note">
            {run.error}
          </p>
        )}
        <EgressNote packageId={packageId} run={run} full />
        {/* A lost or failed run can be run again from its case, not only from the package page. */}
        <RunActions packageId={packageId} run={run} />
        {outcomeUnknown(run) && (
          <p className="muted small">
            Its process may still be running, so it cannot be run again until it is reconciled.{" "}
            <Link to="/packages/$id" params={{ id: packageId }} hash="runs">Reconcile it on the package page</Link>
          </p>
        )}
        {p.ran === "summary" && !all ? (
          <p className="muted small">
            {events.data ? `${steps.length} steps.` : ""}{" "}
            <button type="button" className="btn ghost small" onClick={() => setAll(true)}>
              Read the story
            </button>
          </p>
        ) : events.isLoading ? (
          <p className="muted small">Loading the story</p>
        ) : events.isError && events.data === undefined ? (
          <p className="error small">The story could not be loaded; the raw log on the package page has everything.</p>
        ) : steps.length === 0 ? (
          <p className={events.isError ? "error small" : "muted small"}>
            {events.isError
              ? "The story could not be refreshed, and no events had been read yet."
              : live
                ? "No events yet; the story updates as the run goes."
                : "No events were recorded for this run."}
          </p>
        ) : (
          <>
            {events.isError && <p className="error small" role="status">The story could not be refreshed; it may be missing the latest steps.</p>}
            {live && !events.isError && <p className="muted small">Still running; the story updates as it goes.</p>}
            {shown.length < steps.length && (
              <button type="button" className="btn ghost small" onClick={() => setAll(true)}>
                Show all {steps.length} steps
              </button>
            )}
            <ol className="story">
              {shown.map((s) => (
                <StoryLine key={s.seq} step={s} />
              ))}
            </ol>
          </>
        )}
      </details>
    </li>
  );
}

function Checked({ pkg, view, p }: { pkg: WorkPackage; view: PackageView; p: Presentation }) {
  const record = view.pre_check;
  const prep = useQuery({ queryKey: ["preparation", pkg.id], queryFn: () => api.preparation(pkg.id), enabled: view.preparation_enrolled === true && p.checked === "criteria" });
  return (
    <>
      <PreCheckFloor record={record} compact={p.checked === "compact"} />
      <CheckerHistory blocked={view.check_blocked} warning={view.check_warning} attempts={view.checker_attempts} overrides={view.recheck_overrides} />
      {record !== undefined && p.checked !== "compact" && (
        <>
          <h3>Findings</h3>
          {record.findings.length === 0 ? (
            <p className="muted small">None.</p>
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
      {p.checked === "criteria" && (
        <>
          <h3>Per criterion</h3>
          {view.criterion_results === undefined ? (
            <p className="muted small">
              {view.preparation_enrolled ? "No admitted criterion results yet." : "This package has no per criterion results; the pre-check covers its criteria as a whole."}
            </p>
          ) : (
            <>
              {view.criterion_results_integrity === "changed" && <p className="error small">The evidence behind these results changed since the checker reported them; they do not count.</p>}
              <ul className="criterion-results">
                {view.criterion_results.results.map((r) => (
                  <li key={r.criterion_id}>
                    <span className={`tag outcome-${r.outcome === "pass" ? "pass" : r.outcome === "fail" ? "fail" : "inconclusive"}`}>{r.outcome}</span>{" "}
                    <span className="mono small">{r.criterion_id}</span>{" "}
                    {prep.data?.snapshot.criteria.find((c) => c.id === r.criterion_id)?.statement ?? ""}
                    <span className="muted small">
                      {" "}
                      ({r.check_results.map((c) => `${c.check_id} ${c.outcome}`).join(", ") || "no checks"})
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <h3>Evidence custody</h3>
          {record === undefined ? <p className="muted small">No evidence until the pre-check runs.</p> : <EvidenceCustody record={record} />}
          <h3>Custody required</h3>
          <p className="small">
            Decisive evidence must come from the {pkg.verification.required_custody.decisive_evidence_generated_by};{" "}
            {pkg.verification.required_custody.preparer_may_present ? "the preparer may present it." : "the preparer may not present it."}
          </p>
        </>
      )}
    </>
  );
}

const AXES = ["actor", "context", "mechanism", "authority", "resource"] as const;

/** Evidence axes the record shows are not separated from the author: shared, coupled or unknown. */
export function unseparated(record: VerificationRecord): { claim: string; axes: string[] }[] {
  return record.evidence
    .map((e) => ({ claim: e.claim, axes: AXES.filter((a) => e.custody.coupling[a] !== "independent").map((a) => `${a} ${e.custody.coupling[a]}`) }))
    .filter((e) => e.axes.length > 0);
}

/** Who generated, selected and presented each piece of evidence, and which axes are not separated. */
function EvidenceCustody({ record }: { record: VerificationRecord }) {
  if (record.evidence.length === 0) return <p className="muted small">The pre-check recorded no evidence items.</p>;
  return (
    <ul className="criterion-results">
      {record.evidence.map((e, i) => {
        const shared = AXES.filter((a) => e.custody.coupling[a] !== "independent");
        return (
          <li key={i}>
            <span className={`tag outcome-${e.status === "pass" ? "pass" : "inconclusive"}`}>{e.status}</span> {e.claim}
            <p className="muted small">
              Generated by {e.custody.generated_by}, selected by {e.custody.selected_by}, presented by {e.custody.presented_by}.
            </p>
            {shared.length > 0 && (
              <p className="fact-flag small">Not separated: {shared.map((a) => `${a} ${e.custody.coupling[a]}`).join(", ")}.</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The pre-check is required by the kernel in every tier, so it is shown in every tier. */
function PreCheckFloor({ record, compact }: { record: VerificationRecord | undefined; compact: boolean }) {
  if (record === undefined)
    return (
      <p>
        <strong>Pre-check: not done yet.</strong> <span className="muted small">Required before acceptance in every tier.</span>
      </p>
    );
  const shared = record.independence?.runtime === "shared";
  return (
    <>
      <p>
        <span className={`tag outcome-${record.outcome}`}>{record.outcome}</span> <strong>Pre-check</strong>{" "}
        <span className="muted small">
          by {record.verifier} · {record.method}
          {compact && ` · ${record.findings.length} finding${record.findings.length === 1 ? "" : "s"}`}
        </span>
      </p>
      {unseparated(record).length > 0 && (
        <p className="fact-flag small">
          Evidence not fully separated from the author on{" "}
          {[...new Set(unseparated(record).flatMap((e) => e.axes.map((a) => a.split(" ")[0])))].join(", ")}; details under Checked, with Show everything.
        </p>
      )}
      {shared && (
        <p className="error small">
          The pre-check ran on the same runtime as the author, so it is not independent on that axis.
          {record.independence?.owner_override !== undefined &&
            ` Owner override by ${record.independence.owner_override.by}: ${record.independence.owner_override.reason}`}
        </p>
      )}
    </>
  );
}

function Open({ view, actions, actionsFailed }: { view: PackageView; actions: ActionDescriptor[] | undefined; actionsFailed: boolean }) {
  const items: string[] = [];
  for (const f of view.pre_check?.findings ?? []) if (f.resolution === undefined && f.severity !== "info") items.push(`Finding ${f.id} (${f.severity}) is unresolved: ${f.text}`);
  if (view.deliverable_integrity === "changed") items.push("The deliverable changed after it was checked; the check no longer covers it.");
  if (view.criterion_results_integrity === "changed") items.push("The evidence behind the criterion results changed; those results do not count.");
  for (const a of view.package.assumptions ?? []) if (a.requires_confirmation) items.push(`Assumption ${a.id} still needs confirmation: ${a.statement}`);
  for (const r of view.runs) if (r.outcome_unknown !== undefined && r.reconciliation === undefined) items.push(`The ${ROLE_WORDS[r.role]?.toLowerCase() ?? r.role} run of round ${r.round} has an unknown outcome.`);
  const floors = (actions ?? []).filter((a) => !a.allowed && a.floor);
  return (
    <>
      {items.length === 0 && floors.length === 0 ? (
        <p className="muted">Nothing open.</p>
      ) : (
        <ul className="open-items">
          {items.map((t) => (
            <li key={t}>{t}</li>
          ))}
          {floors.map((a) => (
            <li key={a.command}>
              <strong>Floor</strong> on {a.label.toLowerCase()}: {a.reason}
            </li>
          ))}
        </ul>
      )}
      {actionsFailed && <p className="muted small">Floors could not be checked just now; the decision bar says what is open to you.</p>}
    </>
  );
}

/** Always on screen: what a signature here would bind and whether one is open to you. */
function SignStrip({ view }: { view: PackageView }) {
  // The same actions and words as the decision bar's buttons, with the same acceptance rule (ruling 16).
  const offered = useOfferedActions(view.package);
  const loading = offered.isLoading;
  const failed = offered.isError;
  const decisions = (offered.data ?? []).filter((a) => ["release", "accept", "accept-with-findings", "return", "reject"].includes(a.command));
  const allowed = decisions.filter((a) => a.allowed);
  const first = decisions.find((a) => !a.allowed);
  return (
    <div className="sign-strip" role="region" aria-label="Decision">
      <span className="mono small">{shortDigest(view.subject_digest)}</span>
      <span className="small">
        {loading
          ? "Checking what you may sign"
          : failed
            ? "What you may sign could not be checked"
            : allowed.length > 0
              ? `You may ${allowed.map((a) => decisionLabel(a.command as DecisionKind).toLowerCase()).join(", ")}`
              : (first?.reason ?? "No decision is open on this revision")}
      </span>
      <a href="#sign" className={allowed.length > 0 ? "btn primary small" : "btn ghost small"}>
        Go to Sign
      </a>
    </div>
  );
}

