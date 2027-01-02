import { useRememberCard } from "../../lib/lastCard.js";
import { seatSwapLines } from "../../lib/seatSwap.js";
import { type ReactNode, type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { CloseX } from "../../components/CloseX.js";
import { PanelFullToggle, SidePanel } from "../../components/SidePanel.js";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, explain } from "../../api/client.js";
import { projectDisplayName, useProjects } from "../../lib/projects.js";
import { versionLabel } from "../../lib/format.js";
import type { AgentQuestion, DecisionKind, PackageView, Run, WorkPackage } from "../../api/types.js";
import { AgentPanel, pickRun } from "../../components/AgentPanel.js";
import { ReplacedLine } from "../../components/ReplacedLine.js";
import { Blocked, PasskeyHint, ReasonBox, useDecisionSigner, type DecisionSigner } from "../../components/DecisionBar.js";
import { DrawerOutputs } from "./DrawerOutputs.js";
import { LiveChanges } from "./LiveChanges.js";
import { TellAgent } from "./TellAgent.js";
import { AcceptanceReceiptAction } from "./AcceptanceReceipt.js";
import { PanelScreenContext, PanelScreenView, type PanelScreen, usePanelScreen } from "../../components/PanelScreen.js";
import { CardTerminal } from "../../components/CardTerminal.js";
import { PackageEgressLine } from "../../components/EgressNote.js";
import { AnswerQuestion } from "../../components/AnswerQuestion.js";

export { AnswerQuestion };
import { AgentBadge } from "../../components/AgentBadge.js";
import { RunCard, canStop, runLogScreen } from "../../components/RunLog.js";
import { projectContextDefault } from "../../lib/context-profile.js";
import { needsIndependentCheck } from "../../lib/board.js";
import { decisionLabel } from "../../lib/decide.js";
import { AGENTS } from "../../lib/agents.js";
import { MODE_COPY, type EngineeringMode } from "../../lib/mode.js";
import { stalledLine, stalledRun } from "../../lib/next.js";
import { plainStop } from "../../lib/plainError.js";
import { useActionLock } from "../../lib/scramLock.js";
import { ContextSwitch } from "./ContextSwitch.js";
import { EditControl, EditableTitle } from "./CardWords.js";
import { wordsPlan } from "./WordsPlan.js";
import { WorkflowSwitch } from "./WorkflowSwitch.js";
import { projectWorkflowDefault } from "../../lib/workflow.js";
import { ScopeDriftNote } from "../../components/FindingDetail";
import { TestsLine, latestTests, testsSentence } from "../../components/TestsLine.js";
import { WhereThisStands } from "./WhereThisStands.js";
import { OutcomeBlock } from "./OutcomeBlock.js";
import { AgentChoices } from "./AgentChoices.js";
import { DiffCommentsProvider, DiffCommentsTray } from "./DiffCommentsTray.js";
import { type DiffCommenting, DiffCommentContext } from "../../lib/diffComments.js";
import { PolicyAnswerNote } from "./PolicyAnswerNote.js";
import { ReadBack } from "./ReadBack.js";
import { FindingsList } from "./FindingsList.js";
import { DecisionHelpList, InconclusiveNote, isInconclusive } from "./DecisionHelp.js";
import { currentPre, isFinished, testsFailedLast } from "../../lib/cardOutcome.js";

interface BoardReviewDrawerProps {
  packageId: string;
  initialPkg?: WorkPackage;
  /** Opens this run's full log over the card once the card has loaded (from the runs list). */
  openRunLog?: string;
  /** Which ask to open it this is: a new number opens the log again, even the same run's. */
  openRunLogRequest?: number;
  mode: EngineeringMode;
  autoFocus?: boolean;
  /** Opens with the title and request already in the editor (from the card's menu). */
  startEditing?: boolean;
  onClose: () => void;
}

/** The one thing the drawer leads with: a plain sentence and, when there is one, the step to take. */
export type DrawerStep = {
  tone: "needs" | "wait" | "ok" | "block";
  text: string;
  /** The runner's error, kept for the "Show technical details" toggle. */
  raw?: string;
  /** The runner's error in plain words, with what to do about it. */
  plain?: { what: string; fix?: string };
  action?: { kind: "requeue"; runId: string } | { kind: "open-case"; label: string; hash?: string } | { kind: "decide"; decision: DecisionKind } | { kind: "answer"; runId: string };
};

const sentence = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/**
 * Why the step that moves this package on is refused: Release while it is a draft, Accept (then
 * Accept with findings) after. The server lists every decision for every state, so a refusal that
 * belongs to another lifecycle step (Release on work in verification) is never the one shown.
 */
export function refusalReason(status: string, refused: readonly { command: string; reason?: string; change?: string }[]): string | undefined {
  const forward = status === "draft" ? ["release"] : ["accept", "accept-with-findings"];
  const a = forward.map((k) => refused.find((x) => x.command === k && x.reason)).find(Boolean);
  if (!a?.reason) return undefined;
  return a.change ? `${sentence(a.reason)} ${sentence(a.change)}` : a.reason;
}

/** What a step offers, for resetting its notes and toggles only when that changes. */
export function stepKey(step: DrawerStep): string {
  const a = step.action;
  const what = !a ? "none" : a.kind === "requeue" ? `requeue:${a.runId}` : a.kind === "answer" ? `answer:${a.runId}` : a.kind === "decide" ? `decide:${a.decision}` : `open:${a.label}:${a.hash ?? ""}`;
  return `${step.tone}:${what}:${step.raw ?? ""}`;
}

/** The decisions that can be the drawer's one primary button, in order of preference. */
const PRIMARY: readonly DecisionKind[] = ["release", "accept", "accept-with-findings"];

const PRIMARY_TEXT: Partial<Record<DecisionKind, string>> = {
  release: "Here is what the agent heard. Start it if this is right.",
  accept: "Ready for your sign-off.",
  "accept-with-findings": "The check found issues. Accept with a note, or send it back.",
};

const runsForVersion = (view: PackageView) => (view.runs ?? []).filter((r) => r.package_revision === view.package.revision);

const isHeldForIndependence = (r: Run) =>
  r.role === "pre-check" && r.status === "queued" && (r.waiting_cause === "independent-runtime" || (r.waiting_cause === undefined && r.waiting_reason !== undefined && /independent runtime/i.test(r.waiting_reason)));

/**
 * What the drawer says first, from the same facts the card's next line uses (lib/next.ts): a run
 * that ended without a result comes before any decision, then a held check, then work in progress,
 * then the decision open to this person, then why nothing is.
 */
export function drawerStep(view: PackageView, allowed: readonly DecisionKind[], refusedReason: string | undefined): DrawerStep {
  const pkg = view.package;
  if (pkg.status === "accepted") return { tone: "ok", text: "Done. This work is accepted." };
  if (pkg.status === "closed") return { tone: "ok", text: "Closed." };
  const runs = runsForVersion(view);
  const active = runs.find((r) => r.status === "running") ?? runs.find((r) => r.status === "queued");
  const held = runs.find(isHeldForIndependence);
  if (held) {
    return {
      tone: "needs",
      text: "The check is waiting for a second agent, so it never checks its own work. Add another agent on Setup, or allow the same one to check.",
      action: { kind: "open-case", label: "Allow it", hash: `run-${held.id}` },
    };
  }
  // The author stopped to ask the owner: their answer is the step, and the question is the text.
  if (!active && view.question) return { tone: "needs", text: `An agent asked you: ${view.question.question}`, action: { kind: "answer", runId: view.question.run_id } };
  const stalled = active ? undefined : stalledRun(runs, view.package.revision);
  if (stalled) {
    const line = stalledLine(stalled, view.check_blocked);
    const raw = stalled.error?.trim() || undefined;
    const plain = plainStop(raw, stalled.failure_kind);
    const text = `${line.text}.`;
    if (line.command === "requeue") return { tone: "needs", text, ...(raw ? { raw } : {}), ...(plain ? { plain } : {}), action: { kind: "requeue", runId: stalled.id } };
    if (line.command === "open-run-log")
      return { tone: "needs", text, ...(raw ? { raw } : {}), ...(plain ? { plain } : {}), action: { kind: "open-case", label: "Open run log", hash: `run-${stalled.id}` } };
    return { tone: "needs", text, ...(raw ? { raw } : {}), ...(plain ? { plain } : {}), action: { kind: "open-case", label: "Open checks" } };
  }
  if (active) {
    const who = active.role === "pre-check" ? "The check" : "An agent";
    const label = active.label?.trim();
    if (active.status === "running") return { tone: "wait", text: label ? `${who} is working on it: ${label}.` : `${who} is working on it.` };
    if (active.waiting_reason) return { tone: "wait", text: `${who} is waiting: ${active.waiting_reason}` };
    return { tone: "wait", text: `${who} is queued and starts when a runner is free.` };
  }
  // The project's tests failed and nothing else is queued: say so before anything about signing.
  if (testsFailedLast(view)) {
    const canReturn = allowed.includes("return");
    const tests = latestTests(runs);
    return {
      tone: "needs",
      text: `The project's tests failed on the agent's work.${canReturn ? " Send it back with a note, or close the card." : ""}`,
      ...(tests ? { plain: { what: sentence(testsSentence(tests)) }, ...(tests.output_tail?.trim() ? { raw: tests.output_tail.trim() } : {}) } : {}),
      ...(canReturn ? { action: { kind: "decide" as const, decision: "return" as const } } : {}),
    };
  }
  // A check that found problems: sending it back is the usual step, accepting anyway the exception.
  if (currentPre(view)?.outcome === "fail" && allowed.includes("return")) {
    return { tone: "needs", text: "The check found problems. Send it back with a note on what to fix.", action: { kind: "decide", decision: "return" } };
  }
  const primary = PRIMARY.find((k) => allowed.includes(k));
  if (primary === "accept-with-findings" && currentPre(view)?.outcome === "inconclusive")
    return { tone: "needs", text: "The checker could not confirm this work.", action: { kind: "decide", decision: primary } };
  if (primary) return { tone: "needs", text: PRIMARY_TEXT[primary] ?? "Ready for you.", action: { kind: "decide", decision: primary } };
  return { tone: "wait", text: refusedReason ? sentence(refusedReason) : "Nothing for you to do yet." };
}

/**
 * The review drawer, calm by default (owner, 2026-11-25: "This is overwhelming and most info isn't
 * necessary"). It leads with the title, one plain sentence about where the work stands and one
 * primary step. Everything a decision rests on (what was asked, the check, outputs, runs, custody,
 * switches, the signing digest) is one click away under Details, and in full on the case page.
 */
export function BoardReviewDrawer({ packageId, initialPkg, mode, autoFocus = true, openRunLog, openRunLogRequest, startEditing = false, onClose }: BoardReviewDrawerProps) {
  useRememberCard(packageId);
  const [editing, setEditing] = useState(startEditing);
  // Line comments reach a diff opened full size too (DiffCommentsProvider hands its value up).
  const [commenting, setCommenting] = useState<DiffCommenting | null>(null);
  const asideRef = useRef<HTMLElement>(null);
  // Closing hands focus back to whatever opened the drawer (the card or button), if it is still on the page.
  const opener = useRef<Element | null>(null);
  if (opener.current === null && typeof document !== "undefined") opener.current = document.activeElement;
  useEffect(() => {
    return () => {
      const el = opener.current;
      if (el instanceof HTMLElement && el.isConnected && el !== document.body) el.focus();
    };
  }, []);
  const q = useQuery({
    queryKey: ["package", packageId],
    queryFn: () => api.packageView(packageId),
  });
  useEffect(() => {
    if (autoFocus) asideRef.current?.focus();
  }, [packageId, autoFocus]);


  const view = q.data;
  const pkg = view?.package ?? initialPkg;
  // An output or a full log opened at the panel's full size over the card (PanelScreen.tsx); back
  // returns focus to the card. Another card never inherits it.
  // A screen can open another over itself (a file named in a log): `under` holds the ones beneath,
  // and Back returns to the one below before it returns to the card.
  const [screenFor, setScreenFor] = useState<{ packageId: string; screen: PanelScreen; under?: PanelScreen[] } | undefined>(undefined);
  const openScreen = useCallback((s: PanelScreen) => setScreenFor({ packageId, screen: s }), [packageId]);
  const openOver = useCallback(
    (s: PanelScreen) =>
      setScreenFor((cur) => (cur && cur.packageId === packageId && cur.screen.key !== s.key ? { packageId, screen: s, under: [...(cur.under ?? []), cur.screen] } : { packageId, screen: s })),
    [packageId],
  );
  const closeScreen = useCallback(() => {
    setScreenFor((cur) => {
      const below = cur?.under?.at(-1);
      return cur && below ? { packageId: cur.packageId, screen: below, under: cur.under!.slice(0, -1) } : undefined;
    });
    asideRef.current?.focus();
  }, []);
  const backTo = screenFor?.packageId === packageId ? screenFor.under?.at(-1)?.title : undefined;
  const screen = screenFor?.packageId === packageId ? screenFor.screen : undefined;
  // Asked to open a run's log: once per ask, when the card's runs are known. A later ask for the same
  // run (Back to the card, then the run again from the Runs list) is a new ask and opens it again.
  const runLogDone = useRef<string | undefined>(undefined);
  useEffect(() => {
    const ask = `${packageId}:${openRunLog}:${openRunLogRequest ?? 0}`;
    if (!openRunLog || runLogDone.current === ask) return;
    const r = q.data?.runs?.find((x) => x.id === openRunLog);
    if (!r) return;
    runLogDone.current = ask;
    setScreenFor({ packageId, screen: runLogScreen(packageId, r) });
  }, [openRunLog, openRunLogRequest, packageId, q.data]);

  return (
    <SidePanel label={`Review ${packageId}`} onClose={onClose} autoFocus={autoFocus}>
    <aside ref={asideRef} tabIndex={-1} className="bd-drawer bd-cockpit bd-calm" aria-label={`Review ${packageId}`}>
      <div className="bd-calm-head">
        <div className="bd-calm-titles">
          {screen ? (
            // A file or log open over the card: it is the title, the card the line under it.
            <>
              <h2 className={screen.mono ? "bd-calm-title mono" : "bd-calm-title"}>{screen.title}</h2>
              <p className="bd-calm-meta small muted">From {pkg?.title ?? packageId}</p>
            </>
          ) : (
            <>
              {view ? (
                <EditableTitle view={view} editing={editing} setEditing={setEditing} />
              ) : pkg ? (
                <h2 className="bd-calm-title">{pkg.title}</h2>
              ) : (
                <h2 className="bd-calm-title mono">{packageId}</h2>
              )}
              <p className="bd-calm-meta small muted">
                <span className="mono">{packageId}</span>
                {pkg && <> {"·"} {columnWord(pkg.status, view ? currentPre(view)?.outcome : undefined, mode)}</>}
              </p>
            </>
          )}
        </div>
        <PanelFullToggle />
        <CloseX onClose={onClose} label="Close review drawer" />
      </div>

      <div className="bd-calm-body">
        {screen ? (
          <PanelScreenContext.Provider value={openOver}>
            <DiffCommentContext.Provider value={commenting}>
              <PanelScreenView key={screen.key} screen={screen} onBack={closeScreen} {...(backTo ? { backTo } : {})} />
            </DiffCommentContext.Provider>
          </PanelScreenContext.Provider>
        ) : null}
        {/* The card stays mounted under an open file, so going back keeps its open sections and notes. */}
        <div hidden={Boolean(screen)} className="bd-calm-card">
          <PanelScreenContext.Provider value={openScreen}>
            {view ? (
              <CalmBody key={view.package.id} view={view} mode={mode} onEdit={() => setEditing(true)} onCommenting={setCommenting} />
            ) : q.isLoading ? (
              <p className="muted">Loading…</p>
            ) : null}
          </PanelScreenContext.Provider>
        </div>

        {q.isError && (
          <div role="alert" className="error">
            <p>{explain(q.error, "Could not load this card.")}</p>
            <button type="button" className="btn small" onClick={() => void q.refetch()}>
              Try again
            </button>
          </div>
        )}
      </div>
    </aside>
    </SidePanel>
  );
}

function CalmBody({
  view,
  mode,
  onEdit,
  onCommenting,
}: {
  view: PackageView;
  mode: EngineeringMode;
  onEdit: () => void;
  onCommenting?: (v: DiffCommenting | null) => void;
}) {
  const d = useDecisionSigner(view);
  const step = stepFor(view, d);
  const showCheck = useRef<() => void>(null);
  const pkg = view.package;
  return (
    <DiffCommentsProvider view={view} d={d} {...(onCommenting ? { onValue: onCommenting } : {})}>
      {/* Keyed by the step it offers (not its wording, which a running label changes): when that
          changes, the old notes and toggles go, and the live region stays mounted otherwise. */}
      {isFinished(pkg) ? (
        <>
          <OutcomeBlock view={view} />
          <WhereThisStands view={view} mode={mode} />
        </>
      ) : (
        <WhereThisStands view={view} mode={mode} onReview={() => showCheck.current?.()} />
      )}
      {/* A finished card says its result once, in the outcome block above. */}
      {!isFinished(pkg) && <NextStep key={stepKey(step)} view={view} step={step} d={d} onEdit={onEdit} />}
      <PolicyAnswerNote view={view} d={d} />
      <AgentChoices view={view} d={d} />
      <DiffCommentsTray view={view} d={d} />
      <DrawerDetails showCheck={showCheck} view={view} mode={mode} d={d} onEdit={onEdit} />
      <div className="bd-calm-foot small">
        <Link to="/packages/$id" params={{ id: pkg.id }}>
          Open the full case {"↗"}
        </Link>
        <AcceptanceReceiptAction view={view} />
      </div>
    </DiffCommentsProvider>
  );
}

/** The step for a card and the person looking at it, from what they may do on it now. */
export function stepFor(view: PackageView, d: DecisionSigner): DrawerStep {
  // Why the step that moves the work forward (Release, Accept) is closed, even when Send back or
  // Reject are open: that reason is what the person needs to act on.
  // A failed read of the person verifications is not a missing verification: say it could not be read.
  const refusedReason = d.actions.verificationsFailed
    ? "The person verifications could not be read, so Accept is not offered yet."
    : d.actions.isSuccess
      ? refusalReason(view.package.status, d.refused)
      : undefined;
  return drawerStep(view, d.allowed, refusedReason);
}

/**
 * The sentence, the one primary step, and the quieter choices one click away. The card's own page
 * leads with it too (`onPage`), where the live run and notes to the agent have their own tab.
 */
export function NextStep({ view, step, d, onEdit, onPage = false }: { view: PackageView; step: DrawerStep; d: DecisionSigner; onEdit: () => void; onPage?: boolean }) {
  const pkg = view.package;
  const qc = useQueryClient();
  const scramLock = useActionLock(pkg.project);
  const [showRaw, setShowRaw] = useState(false);
  // An inconclusive check opens the other choices at once: what each one does is the point.
  const [more, setMore] = useState(() => isInconclusive(view));
  const refresh = () => {
    for (const key of ["packages", "office", "inbox", "active-runs"]) void qc.invalidateQueries({ queryKey: [key] });
    void qc.invalidateQueries({ queryKey: ["package", pkg.id] });
    void qc.invalidateQueries({ queryKey: ["actions", pkg.id] });
  };
  const requeue = useMutation({ mutationFn: (runId: string) => api.requeueRun(pkg.id, runId), onSuccess: refresh });
  const runs = runsForVersion(view);
  const active = runs.find(canStop);
  const writing = runs.find((r) => r.role === "author" && r.status === "running");
  // The newest author run, while it works or waits to start, can take a note (issue #383).
  const listening = runs.find((r) => r.role === "author" && (r.status === "running" || r.status === "queued") && !r.preparation_manifest_digest);
  const stop = useMutation({ mutationFn: (runId: string) => api.stopRun(pkg.id, runId), onSuccess: refresh });
  // Choices other than the primary one, shown only when asked for: send back and reject.
  const primaryDecision = step.action?.kind === "decide" ? step.action.decision : undefined;
  const others = (["return", "reject", "accept-with-findings"] as DecisionKind[]).filter((k) => d.allowed.includes(k) && k !== primaryDecision);
  const disabled = d.busy || !d.current || d.scramLock.locked;
  const otherLabel = (k: DecisionKind) => (k === "return" ? "Send back with a note" : decisionLabel(k));
  const helpKinds = [...(primaryDecision ? [primaryDecision] : []), ...(more ? others : [])];
  // Three-way communication: a draft waiting to start reads itself back for one confirming press.
  const readBack = primaryDecision === "release";
  const askedPlan = wordsPlan(view, d.actions.data);

  return (
    <section className={`bd-step bd-step-${step.tone}`} aria-labelledby="bd-step-text">
      <p id="bd-step-text" className="bd-step-text" role="status">
        <span className="bd-step-dot" aria-hidden="true" />
        {step.text}
      </p>
      <ReplacedLine packageId={pkg.id} />
      {writing && !onPage && <LiveChanges packageId={pkg.id} run={writing} />}
      {listening && !onPage && <TellAgent key={listening.id} packageId={pkg.id} run={listening} />}
      {step.plain && (
        <div className="bd-step-why">
          <p className="small">
            {step.plain.what}
            {step.plain.fix && <> {step.plain.fix}</>}
          </p>
          {step.raw && step.raw !== step.plain.what && (
            <>
              <button type="button" className="bd-link small" aria-expanded={showRaw} onClick={() => setShowRaw((v) => !v)}>
                {showRaw ? "Hide technical details" : "Show technical details"}
              </button>
              {showRaw && <pre className="bd-step-raw small">{step.raw}</pre>}
            </>
          )}
        </div>
      )}

      {scramLock.locked && scramLock.why && step.action && (
        <p className="lock-note small" role="status">
          {scramLock.why}
        </p>
      )}

      <InconclusiveNote view={view} />

      {readBack && <ReadBack pkg={pkg} {...(askedPlan.kind === "refused" ? {} : { onFix: onEdit })} />}

      <div className="bd-step-actions">
        {step.action?.kind === "requeue" && (
          <button type="button" className="btn primary" disabled={requeue.isPending || scramLock.locked} title={scramLock.why} onClick={() => requeue.mutate((step.action as { runId: string }).runId)}>
            {requeue.isPending ? "Starting…" : "Run again"}
          </button>
        )}
        {step.action?.kind === "answer" && view.question && <AnswerQuestion packageId={pkg.id} question={view.question} onDone={refresh} />}
        {step.action?.kind === "open-case" && (
          <Link to="/packages/$id" params={{ id: pkg.id }} {...(step.action.hash ? { hash: step.action.hash } : onPage ? { hash: "runs" } : {})} className="btn primary">
            {step.action.label}
          </Link>
        )}
        {step.action?.kind === "decide" && (
          <button type="button" className="btn primary" disabled={disabled} title={d.scramLock.why} aria-describedby={`co-help-${step.action.decision}`} onClick={() => d.choose((step.action as { decision: DecisionKind }).decision)}>
            {step.action.decision === "return" ? "Send back with a note" : step.action.decision === "release" ? "Yes, start it" : decisionLabel(step.action.decision)}
          </button>
        )}
        {!step.action && active && (
          <button type="button" className="btn ghost" disabled={stop.isPending} onClick={() => stop.mutate(active.id)}>
            {stop.isPending ? "Stopping…" : onPage ? "Stop run" : "Stop"}
          </button>
        )}
        {others.length > 0 && (
          <button type="button" className="bd-link small" aria-expanded={more} aria-controls="bd-step-more" onClick={() => setMore((v) => !v)}>
            {more ? "Fewer choices" : "Other choices"}
          </button>
        )}
      </div>

      {others.length > 0 && more && (
        <div id="bd-step-more" className="bd-step-more" role="group" aria-label="Other choices">
          {others.map((k) => (
            <button key={k} type="button" className={k === "reject" ? "btn ghost small bd-danger-text" : "btn ghost small"} disabled={disabled} title={d.scramLock.why} aria-describedby={`co-help-${k}`} onClick={() => d.choose(k)} aria-pressed={d.pending === k}>
              {otherLabel(k)}
            </button>
          ))}
        </div>
      )}

      <DecisionHelpList kinds={helpKinds} labelOf={otherLabel} findingCount={currentPre(view)?.findings.length ?? 0} />

      <ReasonBox d={d} compact />
      <PasskeyHint d={d} />

      {d.busy && <p className="muted small">{d.signsWithPasskey ? "Waiting for your passkey…" : "Recording…"}</p>}
      {(d.error ?? requeue.error ?? stop.error) && (
        <p role="alert" className="error small">
          {d.error ?? explain(requeue.error ?? stop.error, "That did not go through.")}
        </p>
      )}
      {d.done !== null && (
        <p role="status" className="ok small">
          {d.done}
        </p>
      )}
      {requeue.isSuccess && (
        <p role="status" className="ok small">
          Queued again. This updates when an agent picks it up.
        </p>
      )}
      {d.actions.isError && (
        <p role="alert" className="error small">
          Could not check what you may sign.{" "}
          <button type="button" className="bd-link small" onClick={d.actions.refetch}>
            Try again
          </button>
        </p>
      )}
      {d.actions.verificationsFailed && (
        <p role="alert" className="error small">
          The person verifications could not be read.{" "}
          <button type="button" className="bd-link small" onClick={d.actions.refetchVerifications}>
            Try again
          </button>
        </p>
      )}
    </section>
  );
}

type Section = "asked" | "check" | "outputs" | "runs" | "settings" | "signing";

/** Everything else, folded: one disclosure, then one short row per topic. */
function DrawerDetails({ view, mode, d, onEdit, showCheck }: { showCheck: Ref<() => void>; view: PackageView; mode: EngineeringMode; d: DecisionSigner; onEdit: () => void }) {
  const pkg = view.package;
  const copy = MODE_COPY[mode];
  const projects = useProjects();
  const admin = useQuery({ queryKey: ["admin"], queryFn: api.admin });
  // A check that could not decide opens its findings at once, and work ready to accept opens on the
  // change being accepted; every other fold starts closed.
  const startOpen: Section | null = isInconclusive(view) ? "check" : d.allowed.includes("accept") && view.outputs.length > 0 ? "outputs" : null;
  const [open, setOpen] = useState<Section | null>(startOpen);
  const checkButton = useRef<HTMLButtonElement>(null);
  useImperativeHandle(showCheck, () => () => {
    setOpen("check");
    checkButton.current?.focus();
    checkButton.current?.scrollIntoView?.({ block: "start" });
  }, []);
  useEffect(() => setOpen(startOpen), [pkg.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // What may be done is read a moment after the card: open the change then, unless the person has
  // already opened something else to read.
  useEffect(() => setOpen((now) => now ?? startOpen), [startOpen]);
  const pre = currentPre(view);
  const previous = !pre ? view.pre_check : undefined;
  const runs = [...(view.runs ?? [])].sort((a, b) => (Date.parse(b.finished_at ?? b.started_at ?? b.queued_at) || 0) - (Date.parse(a.finished_at ?? a.started_at ?? a.queued_at) || 0));
  const currentRuns = runsForVersion(view);
  const latest = pickRun(currentRuns);
  const latestAuthor = currentRuns.filter((r) => r.role === "author").sort((a, b) => Date.parse(b.queued_at) - Date.parse(a.queued_at))[0];
  const author = latestAuthor?.runtime?.provider;
  const checkRun = currentRuns.filter((r) => r.role === "pre-check").sort((a, b) => Date.parse(b.queued_at) - Date.parse(a.queued_at))[0];
  const checker = checkRun?.runtime?.provider;
  const checkSummary = pre
    ? `${pre.outcome === "pass" ? "Passed" : pre.outcome === "fail" ? "Found problems" : pre.outcome}${pre.findings.length > 0 ? `, ${pre.findings.length} ${pre.findings.length === 1 ? "finding" : "findings"}` : ""}`
    : checkRun?.status === "running" || checkRun?.status === "queued"
      ? "Running"
      : checkRun?.status === "failed" || checkRun?.status === "lost"
        ? "Did not finish"
        : "Not run yet";
  const liveRun = latest?.status === "running" || latest?.status === "queued" ? latest : undefined;
  const outputCount = view.outputs.length;
  const askedPlan = wordsPlan(view, d.actions.data);

  const row = (id: Section, label: string, summary: string, body: ReactNode) => (
    <div className="bd-fold">
      <button type="button" ref={id === "check" ? checkButton : null} className="bd-fold-head" aria-expanded={open === id} aria-controls={`bd-fold-${id}`} onClick={() => setOpen((cur) => (cur === id ? null : id))}>
        <span className="bd-fold-chev" aria-hidden="true">
          {open === id ? "▾" : "▸"}
        </span>
        <span className="bd-fold-label">{label}</span>
        <span className="bd-fold-sum small muted">{summary}</span>
      </button>
      {open === id && (
        <div id={`bd-fold-${id}`} className="bd-fold-body">
          {body}
        </div>
      )}
    </div>
  );

  return (
    <section className="bd-details" aria-label="Details">
      <h3 className="bd-details-title small muted">Details</h3>
      {seatSwapLines(view).map((line) => (
        // Flagged, never silent: the chosen author or checker could not run, so another agent did.
        <p key={line} className="small bd-checker-switch" role="note">
          {line}
        </p>
      ))}
      {row(
        "asked",
        "What was asked",
        `${pkg.acceptance_criteria.length} ${pkg.acceptance_criteria.length === 1 ? "criterion" : "criteria"}`,
        <>
          {pkg.objective && <p className="small">{pkg.objective}</p>}
          <div className="bd-asked-edit small">
            <EditControl plan={askedPlan} onOpen={onEdit} {...(askedPlan.kind === "refused" ? { describedBy: "bd-asked-why" } : {})} />
            {askedPlan.kind === "refused" && (
              <span id="bd-asked-why" className="muted">
                {askedPlan.why}
              </span>
            )}
          </div>
          {pkg.acceptance_criteria.length > 0 ? (
            <ol className="bd-drawer-list">
              {pkg.acceptance_criteria.map((c, idx) => (
                <li key={idx} className="small">
                  {c}
                </li>
              ))}
            </ol>
          ) : (
            <p className="small muted">No acceptance criteria recorded yet.</p>
          )}
          {(pkg.assumptions ?? []).length > 0 && (
            <>
              <h4 className="small">{mode === "capital-projects" ? "Design basis" : "Assumptions"}</h4>
              <ul className="bd-drawer-list">
                {(pkg.assumptions ?? []).map((a) => (
                  <li key={a.id} className="small">
                    {a.statement}
                  </li>
                ))}
              </ul>
            </>
          )}
          {(pkg.depends_on ?? []).length > 0 && (
            <>
              <h4 className="small">Depends on</h4>
              <ul className="bd-drawer-list">
                {(pkg.depends_on ?? []).map((dep) => (
                  <li key={dep.package_id} className="small">
                    <span className="mono">{dep.package_id}</span>
                    {dep.reason ? ` · ${dep.reason}` : ""}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>,
      )}
      {row(
        "check",
        "Check result",
        checkSummary,
        <>
          <TestsLine runs={currentRuns} findings={pre?.findings} />
          <ScopeDriftNote drift={view.scope_drift} />
          {pre ? (
            <FindingsList view={view} />
          ) : (
            <p className="small muted">
              {checkSummary === "Did not finish"
                ? "The checker stopped before it gave a verdict, so nothing was judged yet. Its run log, under Agent runs, says why."
                : "The check runs after an agent finishes the work."}
            </p>
          )}
          {previous && (
            <details className="co-tech">
              <summary>Earlier check · Version {previous.package_revision + 1}</summary>
              <FindingsList view={view} />
            </details>
          )}
        </>,
      )}
      {row(
        "outputs",
        "Outputs",
        outputCount === 0 ? "None yet" : `${outputCount} ${outputCount === 1 ? "file" : "files"}`,
        <>
          <DrawerOutputs packageId={pkg.id} outputs={view.outputs} loading={false} />
          {pkg.deliverables.length > 0 && (
            <p className="small muted bd-requested">
              Asked for:{" "}
              {pkg.deliverables.map((x, i) => (
                <span key={x.id}>
                  {i > 0 ? ", " : ""}
                  {x.type}
                  {x.format && x.format.length > 0 ? ` (${x.format.join(", ")})` : ""}
                </span>
              ))}
            </p>
          )}
        </>,
      )}
      {row(
        "runs",
        "Agent runs",
        runs.length === 0 ? "Starts after release" : `${runs.length} ${runs.length === 1 ? "run" : "runs"}${liveRun ? ` · ${liveRun.status}` : ""}`,
        runs.length > 0 ? (
          <>
            {liveRun && <AgentPanel packageId={pkg.id} runId={liveRun.id} showStop={false} />}
            {runs.map((run) => (
              <RunCard key={run.id} packageId={pkg.id} run={run} />
            ))}
          </>
        ) : (
          <p className="small muted">The agent that wrote this draft already ran, during intake. Runs on this card start after you release it.</p>
        ),
      )}
      {row(
        "settings",
        "Who and how",
        `${author ? agentName(author) : "No one yet"} writes, ${checker ? agentName(checker) : "no one yet"} checks`,
        <>
          <dl className="bd-custody" role="group" aria-label="Custody chain">
            <div>
              <dt>{copy.custodyRoles[0]}</dt>
              <dd>
                {author && <AgentBadge runtime={author} />}
                {author ? agentName(author) : "Not started yet"}
                {author && view.author_switch?.to === author ? ` (in place of ${agentName(view.author_switch.from)})` : ""}
              </dd>
            </div>
            <div>
              <dt>{copy.custodyRoles[1]}</dt>
              <dd>
                {checker && <AgentBadge runtime={checker} />}
                {checker ? agentName(checker) : "Not checked yet"}
                {checker && view.checker_switch?.to === checker ? ` (in place of ${agentName(view.checker_switch.from)})` : ""}
                {needsIndependentCheck(pkg) ? " (a different agent from the author)" : ""}
              </dd>
            </div>
            <div>
              <dt>{copy.custodyRoles[2]}</dt>
              <dd>You, or your signing settings</dd>
            </div>
          </dl>
          <div className="bd-fold-switches">
            <ContextSwitch pkg={pkg} view={view} projectDefault={projectContextDefault(admin.data?.projects, pkg.project)} />
            <WorkflowSwitch pkg={pkg} view={view} projectDefault={projectWorkflowDefault(admin.data?.projects, pkg.project)} />
          </div>
          <p className="small muted">
            {pkg.project ? `${projectDisplayName(pkg.project, projects)} · ` : ""}
            {pkg.grade ?? "general-service"} {"·"} lane {view.effective_lane ?? pkg.data_lane}
            {pkg.discipline ? ` · ${pkg.discipline}` : ""}
          </p>
          <PackageEgressLine packageId={pkg.id} runs={view.runs ?? []} />
        </>,
      )}
      {row(
        "signing",
        "Signing record",
        `Version ${pkg.revision + 1}`,
        <>
          <p className="small">{view.binds ?? `A decision here signs ${versionLabel(pkg.revision)}, its output and its pre-check, bound by this digest.`}</p>
          <p className="small muted">
            Digest <span className="mono wrap">{view.subject_digest.algorithm}:{view.subject_digest.value}</span>
          </p>
          {d.refused.length > 0 && (
            <>
              <h4 className="small">Why some decisions are not open to you</h4>
              <Blocked refused={d.refused} label={decisionLabel} />
            </>
          )}
        </>,
      )}
      <TerminalRow packageId={pkg.id} title={pkg.title} />
    </section>
  );
}

/**
 * Opens a live shell in the card's own folder over the card (CardTerminal.tsx). Shown only for a card
 * that has a folder: cards made on a repository get their own worktree.
 */
function TerminalRow({ packageId, title }: { packageId: string; title: string }) {
  const openScreen = usePanelScreen();
  const q = useQuery({ queryKey: ["card-terminal", packageId], queryFn: () => api.terminalFor(packageId), retry: false });
  if (!openScreen || !q.data?.folder) return null;
  const running = q.data.terminal?.running === true;
  const folderName = q.data.folder.split(/[\\/]/).filter(Boolean).pop() ?? q.data.folder;
  return (
    <div className="bd-fold">
      <button
        type="button"
        className="bd-fold-head"
        onClick={() =>
          openScreen({
            key: `terminal:${packageId}`,
            title: "Terminal",
            body: <CardTerminal packageId={packageId} />,
          })
        }
        aria-label={running ? `Terminal, running, for ${title}` : `Terminal, opens in ${folderName}, for ${title}`}
      >
        <span className="bd-fold-chev" aria-hidden="true">
          {">_"}
        </span>
        <span className="bd-fold-label">Terminal</span>{" "}
        <span className="bd-fold-sum small muted">{running ? "Running" : <>Opens in <span className="mono">{folderName}</span></>}</span>
      </button>
    </div>
  );
}

/** The board column a card sits in, so the drawer and the board use the same words. */
function columnWord(status: WorkPackage["status"], preOutcome: string | undefined, mode: EngineeringMode): string {
  const cols = MODE_COPY[mode].boardColumns;
  if (status === "draft") return cols.ready;
  if (status === "released" || status === "in-work") return cols.drafting;
  if (status === "in-verification") return preOutcome === "pass" ? cols["needs-signature"] : cols["agent-check"];
  if (status === "accepted") return cols.reached;
  return "Closed";
}

/** An agent's short name, as the column pickers say it. */
function agentName(provider: string): string {
  return AGENTS.find((a) => a.id === provider)?.name.replace(/ (Code|CLI)$/, "") ?? provider;
}
