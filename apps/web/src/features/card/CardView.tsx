import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import { api } from "../../api/client.js";
import type { PackageView, WorkPackage } from "../../api/types.js";
import { CheckerHistory } from "../../components/CheckerHistory.js";
import { DaemonNotice } from "../../components/DaemonNotice.js";
import { Blocked, SigningReadout, useDecisionSigner, type DecisionSigner } from "../../components/DecisionBar.js";
import { ScopeDriftNote } from "../../components/FindingDetail";
import { TestsLine } from "../../components/TestsLine.js";
import { OutputItem } from "../../components/OutputPreview.js";
import { PackageLoadError } from "../../components/PackageLoadError.js";
import { PullRequestLine } from "../../components/PullRequestLine.js";
import { RunCard } from "../../components/RunLog.js";
import { CriterionCoverage } from "../../components/preparation/CriterionCoverage.js";
import { needsIndependentCheck } from "../../lib/board.js";
import { STATUS_LABEL } from "../../lib/format.js";
import { decidedLine, isFinished, stageSentence } from "../../lib/cardOutcome.js";
import { decisionLabel } from "../../lib/decide.js";
import { projectDisplayName, useProjects } from "../../lib/projects.js";
import { NextStep, stepFor, stepKey } from "../board/BoardReviewDrawer.js";
import { Criteria, Decisions, Objective, PackagePage, PreCheck, Preparation } from "../../pages/PackagePage.js";
import { useDestinationMemory } from "../chat/session.js";
import { Activity } from "./Activity.js";
import { ResumeCard, resumeNote } from "./ResumeCard.js";
import "./card.css";

export type CardTab = "activity" | "plan" | "review" | "evidence";

export const TABS: readonly { id: CardTab; label: string }[] = [
  { id: "activity", label: "Activity" },
  { id: "plan", label: "Plan and basis" },
  { id: "review", label: "Review" },
  { id: "evidence", label: "Evidence" },
];

/** Which tab holds a section that a link names by its hash (links from elsewhere keep working). */
export function tabForHash(hash: string): CardTab | undefined {
  if (hash === "decide") return "review";
  if (hash === "criteria" || hash === "obj-title") return "plan";
  if (hash === "runs") return "evidence";
  if (hash === "activity") return "activity";
  return undefined;
}

export const GRADE_LABEL: Record<string, string> = { safety: "Safety", material: "Material", "general-service": "General service" };

/**
 * The card view (board redesign M5): `/packages/:id` opens one card full height, with its header
 * (back to the board, title, and the card's facts one click away), what happened with the one step to
 * take, and four tabs. The package page's content moves under Plan and basis, Review and
 * Evidence unchanged; a link to one run (`#run-<id>`) still opens that run's focused view.
 */
export function CardView({ id }: { id: string }) {
  const hash = useRouterState({ select: (st) => st.location.hash });
  if (hash.startsWith("run-")) return <PackagePage id={id} />;
  return <CardBody key={hash.startsWith("resume-") ? hash : ""} id={id} hash={hash} />;
}

function CardBody({ id, hash }: { id: string; hash: string }) {
  const resuming = hash.startsWith("resume-");
  const q = useQuery({ queryKey: ["package", id], queryFn: () => api.packageView(id),
    ...(resuming ? { refetchOnMount: "always" as const } : {}) });
  const chat = useDestinationMemory();
  const [tab, setTab] = useState<CardTab>(() => tabForHash(hash) ??
    TABS.find(t => t.id === chat?.memory.cardTabs.get(id))?.id ?? "activity");
  useEffect(() => {
    if (chat?.caps?.enabled) chat.memory.cardTabs.set(id, tab);
  }, [chat, id, tab]);
  useEffect(() => {
    const t = tabForHash(hash);
    if (t) setTab(t);
  }, [hash]);
  const loaded = q.data !== undefined && !q.isError;
  useEffect(() => {
    if (!loaded || !hash || hash === "activity") return;
    document.getElementById(hash)?.scrollIntoView?.({ block: "start" });
  }, [loaded, hash, tab]);

  if (resuming && q.isPaused) return <p role="status">Reconnect to check the current card.</p>;
  if (q.isLoading || (resuming && !q.isFetchedAfterMount && !q.isError)) return <p className="muted">Loading</p>;
  if (q.isError || q.data === undefined) return <PackageLoadError id={id} error={q.error} retry={() => void q.refetch()} />;
  const note = resumeNote(hash, q.data.package.revision);
  return <>
    {note && <p className="panel small" role="status">{note}</p>}
    <LoadedCard key={id} view={q.data} tab={tab} onTab={setTab} />
  </>;
}

function LoadedCard({ view, tab, onTab }: { view: PackageView; tab: CardTab; onTab: (t: CardTab) => void }) {
  const d = useDecisionSigner(view);
  return (
    <div className="package card-view">
      <CardHeader view={view} />
      <CardStep view={view} d={d} onEdit={() => onTab("plan")} />
      <Tabs tab={tab} onChange={onTab} />
      <div role="tabpanel" id={`card-panel-${tab}`} aria-labelledby={`card-tab-${tab}`} tabIndex={0} className="card-panel">
        {tab === "activity" && <Activity view={view} />}
        {tab === "plan" && <PlanTab view={view} />}
        {tab === "review" && <ReviewTab view={view} />}
        {tab === "evidence" && <EvidenceTab view={view} />}
      </div>
    </div>
  );
}

/**
 * What the page leads with (owner, 2026-12-26: "i have no idea what [...] is going on, we need to
 * simplify and communicate better"): what happened, in one sentence, why, and the one step to take.
 * The same block as the side panel's. What a decision signs is folded under it, open when this person
 * signs with a passkey, so it is still read before they do.
 */
function CardStep({ view, d, onEdit }: { view: PackageView; d: DecisionSigner; onEdit: () => void }) {
  const pkg = view.package;
  const step = stepFor(view, d);
  if (isFinished(pkg)) {
    return (
      <section id="decide" className="panel card-step" aria-labelledby="card-step-title">
        <h2 id="card-step-title">Where this stands</h2>
        <p>{decidedLine(view) ?? stageSentence(view)}</p>
      </section>
    );
  }
  return (
    <section id="decide" className="panel card-step" aria-labelledby="card-step-title">
      <h2 id="card-step-title">{step.tone === "needs" ? "What needs you" : "Where this stands"}</h2>
      <div id="question">
        <NextStep key={stepKey(step)} view={view} step={step} d={d} onEdit={onEdit} onPage />
      </div>
      <details className="small" open={d.signsWithPasskey}>
        <summary className="muted">What a decision here records</summary>
        <SigningReadout view={view} />
        {d.actions.isSuccess && d.refused.length > 0 && (
          <>
            <p className="muted">Not open to you now:</p>
            <Blocked refused={d.refused} label={decisionLabel} />
          </>
        )}
      </details>
    </section>
  );
}

function CardHeader({ view }: { view: PackageView }) {
  const chat = useDestinationMemory();
  const projects = useProjects();
  const pkg = view.package;
  const grade = pkg.grade ?? "general-service";
  return (
    <header className="panel pkg-head card-head">
      <nav aria-label="Card navigation" className="small">
        <Link to="/">← Board</Link>
        {chat?.caps?.enabled && <> · <Link to="/chat" title="Opens Chat without attaching this card">Ask in Chat</Link></>}
      </nav>
      <h1>{pkg.title}</h1>
      <PullRequestLine pr={view.pull_request} packageId={pkg.id} />
      <details className="case-about">
        <summary className="small muted">About this card</summary>
        <dl className="case-about-list small">
          <dt>Card</dt>
          <dd className="mono">{pkg.id}</dd>
          <dt>Continue elsewhere</dt>
          <dd><ResumeCard key={pkg.revision} id={pkg.id} revision={pkg.revision} /></dd>
          <dt>Project</dt>
          <dd>{projectDisplayName(pkg.project, projects)}</dd>
          <dt>Version</dt>
          <dd>{pkg.revision + 1}</dd>
          <dt>Step</dt>
          <dd>{STATUS_LABEL[pkg.status] ?? pkg.status}</dd>
          <dt>Grade</dt>
          <dd>
            {GRADE_LABEL[grade] ?? grade}
            {needsIndependentCheck(pkg) && ", with an independent check by a person"}
          </dd>
          <dt>Rigor</dt>
          <dd>{pkg.rigor_mode}</dd>
          <dt>Data lane</dt>
          <dd>{view.effective_lane ?? pkg.data_lane}</dd>
        </dl>
      </details>
    </header>
  );
}

/** WAI-ARIA tabs: arrow keys, Home and End move between them; the selected tab is the only tab stop. */
function Tabs({ tab, onChange }: { tab: CardTab; onChange: (t: CardTab) => void }) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const move = (e: KeyboardEvent, i: number) => {
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = TABS.length - 1;
    if (next === null) return;
    e.preventDefault();
    const t = TABS[next]!.id;
    onChange(t);
    refs.current[t]?.focus();
  };
  return (
    <div role="tablist" aria-label="Card" className="card-tabs">
      {TABS.map((t, i) => (
        <button
          key={t.id}
          ref={(el) => {
            refs.current[t.id] = el;
          }}
          type="button"
          role="tab"
          id={`card-tab-${t.id}`}
          aria-selected={tab === t.id}
          aria-controls={`card-panel-${t.id}`}
          tabIndex={tab === t.id ? 0 : -1}
          className={tab === t.id ? "card-tab selected" : "card-tab"}
          onClick={() => onChange(t.id)}
          onKeyDown={(e) => move(e, i)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Whether this revision follows an earlier one: a Return closed a revision and opened this draft. */
export function laterRevision(view: PackageView): boolean {
  return view.decisions.some((d) => d.kind === "return" && d.package_revision < view.package.revision);
}

function PlanTab({ view }: { view: PackageView }) {
  const pkg = view.package;
  return (
    <div className="pkg-grid">
      <div className="pkg-col">
        <Objective pkg={pkg} />
        <Criteria pkg={pkg} etag={view.draft_etag} enrolled={view.preparation_enrolled ?? false} />
      </div>
      <div className="pkg-col">
        <GradeField pkg={pkg} later={laterRevision(view)} />
        <Preparation pkg={pkg} view={view} />
      </div>
    </div>
  );
}

function GradeField({ pkg, later }: { pkg: WorkPackage; later: boolean }) {
  const grade = pkg.grade ?? "general-service";
  return (
    <section className="panel" aria-labelledby="grade-title">
      <h2 id="grade-title">Grade</h2>
      <p>
        <strong>{GRADE_LABEL[grade] ?? grade}</strong>
        {needsIndependentCheck(pkg) ? ": a qualified person who did not originate the work verifies it before acceptance." : ": light review."}
      </p>
      {later ? (
        <p className="muted small">Grade is fixed once work has started. This is a screen rule until the kernel enforces it.</p>
      ) : (
        <p className="muted small">Set when the work is drafted and fixed at release.</p>
      )}
    </section>
  );
}

function ReviewTab({ view }: { view: PackageView }) {
  return (
    <div className="pkg-grid">
      <div className="pkg-col">
        <Decisions view={view} />
      </div>
      <div className="pkg-col">
        <TestsLine runs={view.runs} findings={view.pre_check?.findings} />
        <PreCheck record={view.pre_check} />
        <ScopeDriftNote drift={view.scope_drift} />
        <CriterionCoverage view={view} />
      </div>
    </div>
  );
}

function EvidenceTab({ view }: { view: PackageView }) {
  const pkg = view.package;
  return (
    <div className="pkg-grid">
      <div className="pkg-col">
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
        <section className="panel" aria-labelledby="out-title">
          <h2 id="out-title">Outputs</h2>
          {view.outputs.length === 0 && <p className="muted">No outputs yet.</p>}
          <ul className="outputs">
            {view.outputs.map((a) => (
              <OutputItem key={a.path} packageId={pkg.id} artifact={a} />
            ))}
          </ul>
        </section>
        <CheckerHistory blocked={view.check_blocked} warning={view.check_warning} attempts={view.checker_attempts} overrides={view.recheck_overrides} />
        <p className="small">
          <Link to="/packages/$id/case" params={{ id: pkg.id }}>
            Open the case view (preview)
          </Link>
        </p>
      </div>
    </div>
  );
}
