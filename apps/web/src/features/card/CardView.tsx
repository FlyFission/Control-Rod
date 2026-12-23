import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import { api } from "../../api/client.js";
import type { PackageView, WorkPackage } from "../../api/types.js";
import { CheckerHistory } from "../../components/CheckerHistory.js";
import { DaemonNotice } from "../../components/DaemonNotice.js";
import { DecisionBar } from "../../components/DecisionBar.js";
import { ScopeDriftNote } from "../../components/FindingDetail";
import { TestsLine } from "../../components/TestsLine.js";
import { OutputItem } from "../../components/OutputPreview.js";
import { PackageLoadError } from "../../components/PackageLoadError.js";
import { PullRequestLine } from "../../components/PullRequestLine.js";
import { RunCard } from "../../components/RunLog.js";
import { CriterionCoverage } from "../../components/preparation/CriterionCoverage.js";
import { needsIndependentCheck } from "../../lib/board.js";
import { STATUS_LABEL } from "../../lib/format.js";
import { useOfferedActions } from "../../lib/offered.js";
import { projectDisplayName, useProjects } from "../../lib/projects.js";
import { menuItems } from "../board/actions.js";
import { AnswerQuestion } from "../board/BoardReviewDrawer.js";
import { Criteria, Decisions, Objective, PackagePage, PreCheck, Preparation } from "../../pages/PackagePage.js";
import { Activity } from "./Activity.js";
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
 * (back to the board, identifier, title, state, grade, independent check, and the decisions open now
 * as buttons) and four tabs. The package page's content moves under Plan and basis, Review and
 * Evidence unchanged; a link to one run (`#run-<id>`) still opens that run's focused view.
 */
export function CardView({ id }: { id: string }) {
  const hash = useRouterState({ select: (st) => st.location.hash });
  if (hash.startsWith("run-")) return <PackagePage id={id} />;
  return <CardBody id={id} hash={hash} />;
}

function CardBody({ id, hash }: { id: string; hash: string }) {
  const q = useQuery({ queryKey: ["package", id], queryFn: () => api.packageView(id) });
  const [tab, setTab] = useState<CardTab>(() => tabForHash(hash) ?? "activity");
  useEffect(() => {
    const t = tabForHash(hash);
    if (t) setTab(t);
  }, [hash]);
  const loaded = q.data !== undefined && !q.isError;
  useEffect(() => {
    if (!loaded || !hash || hash === "activity") return;
    document.getElementById(hash)?.scrollIntoView?.({ block: "start" });
  }, [loaded, hash, tab]);

  if (q.isLoading) return <p className="muted">Loading</p>;
  if (q.isError || q.data === undefined) return <PackageLoadError id={id} error={q.error} retry={() => void q.refetch()} />;
  const view = q.data;
  return (
    <div className="package card-view">
      <CardHeader view={view} onAct={(t) => setTab(t)} />
      {view.question && (
        <section id="question" className="card-question" aria-labelledby="card-question-h">
          <h2 id="card-question-h">An agent asked you</h2>
          <p>{view.question.question}</p>
          <AnswerQuestion packageId={view.package.id} question={view.question} onDone={() => void q.refetch()} />
        </section>
      )}
      <Tabs tab={tab} onChange={setTab} />
      <div role="tabpanel" id={`card-panel-${tab}`} aria-labelledby={`card-tab-${tab}`} tabIndex={0} className="card-panel">
        {tab === "activity" && <Activity view={view} />}
        {tab === "plan" && <PlanTab view={view} />}
        {tab === "review" && <ReviewTab view={view} />}
        {tab === "evidence" && <EvidenceTab view={view} />}
      </div>
    </div>
  );
}

function CardHeader({ view, onAct }: { view: PackageView; onAct: (tab: CardTab) => void }) {
  const projects = useProjects();
  const pkg = view.package;
  const offered = useOfferedActions(pkg);
  const runActive = view.runs.some((r) => r.package_revision === pkg.revision && (r.status === "queued" || r.status === "running") && !r.stop_requested_at);
  // Only what is lawful now is a button; refused decisions and their reasons are on the Review tab.
  const open = menuItems(offered.data ?? [], runActive).filter((i) => i.enabled);
  const grade = pkg.grade ?? "general-service";
  return (
    <header className="panel pkg-head card-head">
      <nav aria-label="Card navigation" className="small">
        <Link to="/">← Board</Link>
      </nav>
      <p className="mono small muted">
        {pkg.id} · rev {pkg.revision} · {projectDisplayName(pkg.project, projects)}
      </p>
      <h1>{pkg.title}</h1>
      <PullRequestLine pr={view.pull_request} packageId={pkg.id} />
      <div className="pkg-tags">
        <span className="tag">{STATUS_LABEL[pkg.status] ?? pkg.status}</span>
        <span className="tag">{GRADE_LABEL[grade] ?? grade} grade</span>
        {needsIndependentCheck(pkg) && <span className="tag">Independent check</span>}
        <span className="tag">{pkg.rigor_mode}</span>
        <span className="tag" title="Data lane: the package's own lane, raised by anything it was derived from">
          {view.effective_lane ?? pkg.data_lane} lane
        </span>
      </div>
      {open.length > 0 && (
        <div className="card-head-actions" role="group" aria-label="Open now">
          {open.map((i) => (
            <button
              key={i.id}
              type="button"
              className={i.id === "release" || i.id === "accept" ? "btn primary small" : "btn small"}
              onClick={() => {
                const t: CardTab = i.id === "stop" ? "activity" : "review";
                onAct(t);
                // The decision is signed where its evidence is shown: the decision bar on Review.
                requestAnimationFrame(() => document.getElementById(t === "review" ? "decide" : "act-run-title")?.scrollIntoView?.({ block: "start" }));
              }}
            >
              {i.label}
            </button>
          ))}
        </div>
      )}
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
        <DecisionBar view={view} />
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
