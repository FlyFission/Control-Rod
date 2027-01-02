import { useEffect, useRef, useState } from "react";
import { canStop } from "../../components/RunLog.js";
import { useQueries, useQuery } from "@tanstack/react-query";
import { ApiError, api } from "../../api/client.js";
import type { ActionDescriptor, CaptureView, Digest, PersonVerificationEntry, ReplacedCard, Run, WorkPackage } from "../../api/types.js";
import { type ColumnId, acceptVerified, blockUnverifiedAccept, boardColumn, needsIndependentCheck, preCheckState, verificationRead } from "../../lib/board.js";
import { type Kind, kindsOf } from "../../lib/kind.js";
import { MODE_COPY, useMode } from "../../lib/mode.js";
import { useLiveStatus } from "../../lib/live.js";
import { projectContextDefault, resolveContextProfile } from "../../lib/context-profile.js";
import { type NextLine, hasOtherQualified, nextLine, isNoAgentHold } from "../../lib/next.js";
import { type CardFacts, cardFactsOf } from "./cardFacts.js";
import { useReplaced } from "../../lib/replaced.js";
import { type WaitingOn, waitingOn } from "../../lib/waitingOn.js";

export type BoardCard = {
  pkg: WorkPackage;
  kinds: Kind[];
  column: ColumnId;
  next: NextLine;
  /** The person who originated the work (first originator, a user name), if the server named one. */
  owner?: string;
  /** An agent run on this revision is queued or running. */
  runActive: boolean;
  /**
   * An agent run on this revision is running, or queued with nothing holding it: what "agents running or
   * queued" counts. A run held by a recorded hold, or an author waiting for the cards it depends on to be
   * accepted, is queued but not on its way to an agent, so it is not counted (it read as a ghost run).
   */
  runUnderway?: boolean;
  /** Set when a read behind the next line failed: reads it again. */
  retry?: () => void;
  /** A read behind this card has not succeeded since the latest stream drop: what it shows is last known. */
  lastKnown: boolean;
  /**
   * What the viewer may do on this card now: the server's actions with ruling 16 applied. Set only when
   * the actions, the package view and any verification read are current, so a card never offers a
   * decision from a stale or failed read.
   */
  offered?: ActionDescriptor[];
  /** The subject digest a decision on this card signs, from the package view. */
  digest?: Digest;
  /** The run that Stop would end, when one is queued or running. */
  activeRunId?: string;
  /** The run "Run again" would queue again, when the newest run ended without a result. */
  requeueRunId?: string;
  /** The run whose log must settle an unknown outcome before it can run again. */
  settleRunId?: string;
  /** A check of this deliverable is blocked by an earlier fail: the package page shows the history and override. */
  openChecks?: boolean;
  /** A check waits for its checker's usage limit: Setup is where another agent is made ready to take it. */
  openSetup?: boolean;
  /** The runtime providers of the latest author run and the latest pre-check run, for the card's agent icons. */
  author?: string;
  checker?: string;
  /** The quiet facts of the full card, from the package view; absent when the view has none. */
  facts?: CardFacts;
  /** Cards this one waits for that are not accepted yet: it starts only once they are. */
  waitingOn?: WaitingOn[];
  /** The run executing now, so the card can say which step of its plan the agent is on. */
  runningRunId?: string;
  /** The brief carries the Nuclear context (card value, else project default; Safety and Material always). */
  nuclear: boolean;
};

/** How far a count can be trusted: from current reads, from reads not refreshed since a drop or failed to refresh, or not at all. */
export type Confidence = "current" | "last-known" | "unknown";

export type BoardData = {
  cards: BoardCard[];
  /** Captures not yet drafted into a package, newest first; they sit at the top of Ready (spec 6.2). */
  captures: CaptureView[];
  /** Cards that intake drafted from one request with others: which one this is, of how many, and the request. */
  splits: Map<string, Split>;
  /** The captures read succeeded since the latest stream drop: their tones are current, not last known. */
  capturesFresh: boolean;
  loading: boolean;
  /** The reads the whole board rests on that failed, in plain words; empty when none did. */
  problems: string[];
  /** Reads the failed board-wide queries again. */
  retry(): void;
  status: "connecting" | "live" | "unknown";
  unknownSince?: string;
  reconnect(): void;
  /** Cards whose next line is waiting on the viewer or blocked. */
  needsYou: number;
  /** Cards with an agent run queued or running. */
  agentsRunning: number;
  /**
   * What the counts rest on: "unknown" before any successful read of the work (no count is shown),
   * "last-known" after a failed refresh or while the stream is unknown, "current" otherwise.
   */
  counts: Confidence;
  /** Confidence of each header count, from every read that count needs. */
  needsYouCounts: Confidence;
  agentsRunningCounts: Confidence;
  /** Signed-in user name, or empty string if unknown. */
  me: string;
  /** Map of project id to project name from admin view. */
  projects: Record<string, string>;
  /**
   * Cards someone closed, and stopped cards another card has replaced: off the board, still one click
   * away under "Closed cards".
   */
  closed: WorkPackage[];
  /** For each replaced card: the accepted card that finished its issue. */
  replaced: ReadonlyMap<string, ReplacedCard>;
};

/**
 * A view or actions refetch over cached data turns a card to "Last known" only after this long, so a
 * routine refetch after each stream event does not flicker the board. A failed read shows at once.
 * The acceptance gate has no such grace: a verification refetch in flight never offers Accept.
 */
export const REFETCH_GRACE_MS = 1000;

const CHECKING: NextLine = { tone: "wait", text: "Checking what is next" };
const NO_NEXT: NextLine = { tone: "wait", text: "Could not read what is next" };

/**
 * Everything the board shows. The package list gives the cards; each card also reads its package view
 * (owner, runs), the actions the viewer may take and, where a person verification could matter, the
 * recorded verifications. Status comes from the event stream: when it is unknown, the cards say so.
 */
export function useBoardData(): BoardData {
  const mode = useMode();
  const live = useLiveStatus();
  const session = useQuery({ queryKey: ["session"], queryFn: api.session });
  const packages = useQuery({ queryKey: ["packages"], queryFn: api.packages });
  const office = useQuery({ queryKey: ["office"], queryFn: api.office });
  const admin = useQuery({ queryKey: ["admin"], queryFn: api.admin });
  const capturesQ = useQuery({ queryKey: ["captures"], queryFn: api.captures });

  const replacedList = useReplaced();
  const replaced = new Map(replacedList.map((r) => [r.package_id, r]));
  const off = (p: WorkPackage) => p.status === "closed" || (p.status !== "accepted" && replaced.has(p.id));
  const visible = (packages.data ?? []).filter((p) => !off(p));
  const statusOf = new Map((packages.data ?? []).map((p) => [p.id, p.status]));
  const views = useQueries({ queries: visible.map((p) => ({ queryKey: ["package", p.id], queryFn: () => api.packageView(p.id) })) });
  const actions = useQueries({ queries: visible.map((p) => ({ queryKey: ["actions", p.id], queryFn: () => api.packageActions(p.id) })) });
  const verifs = useQueries({
    queries: visible.map((p) => ({
      queryKey: ["person-verifications", p.id],
      queryFn: () => api.personVerifications(p.id),
      enabled: p.status === "in-verification" && needsIndependentCheck(p),
    })),
  });

  const officeItems = office.data ?? [];
  // When each in-flight view or actions refetch began, keyed by query; a refetch past the grace is slow.
  const refetchStarted = useRef(new Map<string, number>());
  const [, setTick] = useState(0);
  const now = Date.now();
  let nextGraceEnd: number | undefined;
  const slowRefetch = (key: string, q: { isFetching: boolean; data?: unknown } | undefined) => {
    const inFlight = q?.isFetching === true && q.data !== undefined;
    if (!inFlight) {
      refetchStarted.current.delete(key);
      return false;
    }
    const started = refetchStarted.current.get(key) ?? now;
    refetchStarted.current.set(key, started);
    const end = started + REFETCH_GRACE_MS;
    if (now < end) {
      nextGraceEnd = nextGraceEnd === undefined ? end : Math.min(nextGraceEnd, end);
      return false;
    }
    return true;
  };
  // A read is fresh when it has succeeded since the latest stream drop (or there was none). Reads that
  // were inactive at the drop, for example while the viewer was on another page, are refreshed only
  // when they become active again; until then their data is last known.
  const dropped = live.droppedAt;
  const fresh = (q: { dataUpdatedAt: number; isError: boolean } | undefined) =>
    q !== undefined && !q.isError && (dropped === undefined || q.dataUpdatedAt > dropped);
  const boardFresh = fresh(packages) && fresh(office);
  let undetermined = false;
  let runsUnread = false;
  let anyStale = false;
  // The agent count rests only on the package views (their runs), so it has its own staleness.
  let viewStale = false;
  // Originators are user names; the registry is keyed by member id.
  const memberIdOf = new Map((admin.data?.members ?? []).map((m) => [m.user_name, m.id]));

  const cards: BoardCard[] = [];
  visible.forEach((p, i) => {
    const viewQ = views[i];
    const actsQ = actions[i];
    const verifQ = verifs[i];
    const view = viewQ?.data;
    const acts: ActionDescriptor[] | undefined = actsQ?.data;
    const verifications: PersonVerificationEntry[] | undefined = verifQ?.data;
    const pre = preCheckState(p, officeItems);
    // Ruling 11: verifications not yet read, or not readable, are not a pass. The card waits in
    // Person verifies rather than reading as cleared in Needs signature.
    // A failed refresh of a cached pass is unknown too, never a pass.
    const verified = verifQ ? verificationRead(p, verifQ) === true : false;
    const step = boardColumn(p, pre, verified);
    if (step === null) return;
    // Released, but no agent is ready to start it: it is still in Ready, never "Agent working".
    const column = p.status === "released" && (view?.runs ?? []).some((r) => r.status === "queued" && isNoAgentHold(r)) ? "ready" : step;
    // The server lists only the caller's organization's work; a view that answers not-found means the
    // package is not this viewer's to see, so it gets no card even if a list once named it.
    if (viewQ?.error instanceof ApiError && viewQ.error.status === 404) return;
    const owner = view?.originators?.[0];
    const activeRun = (view?.runs ?? []).find((r) => r.status === "running" || r.status === "queued");
    const runActive = activeRun !== undefined;
    const runRunning = (view?.runs ?? []).some((r) => r.status === "running");
    const runUnderway = runRunning || (view?.runs ?? []).some((r) => r.status === "queued" && !queuedButWaiting(p, r, statusOf));
    const waitingOnVerifs = verifQ?.isPending === true && verifQ.fetchStatus !== "idle";
    let next: NextLine;
    let retry: (() => void) | undefined;
    let offered: ActionDescriptor[] | undefined;
    if (viewQ?.data === undefined || viewQ.isError) runsUnread = true;
    // A view or actions read being refetched with cached data is not current either: its next step may
    // already have changed, so the card shows it as last known until the read lands.
    const viewCurrent = !slowRefetch(`view:${p.id}`, viewQ) && fresh(viewQ);
    const cardFresh = boardFresh && viewCurrent && !slowRefetch(`actions:${p.id}`, actsQ) && fresh(actsQ) && (verifQ?.fetchStatus === "idle" && verifQ.isPending ? true : fresh(verifQ));
    if (!cardFresh) anyStale = true;
    if (!viewCurrent) viewStale = true;
    if (viewQ?.isError || actsQ?.isError) {
      next = NO_NEXT;
      retry = () => {
        if (viewQ?.isError) void viewQ.refetch();
        if (actsQ?.isError) void actsQ.refetch();
      };
    } else if (acts === undefined || view === undefined || waitingOnVerifs) next = CHECKING;
    else if (verifQ?.isError) {
      next = { tone: "wait", text: "Could not read person verifications" };
      retry = () => void verifQ.refetch();
    } else if (column === "person-verifies" && (session.isError || admin.isError)) {
      next = { tone: "wait", text: "Cannot tell who can verify" };
      retry = () => {
        if (session.isError) void session.refetch();
        if (admin.isError) void admin.refetch();
      };
    } else if (column === "person-verifies" && (session.isPending || admin.isPending)) next = CHECKING;
    else {
      const offeredNow = blockUnverifiedAccept(p, acts, acceptVerified(p, verifQ ?? { isError: false, isFetching: false }));
      const originators = view.originators ?? [];
      const excluded = new Set(originators.flatMap((u) => memberIdOf.get(u) ?? []));
      next = nextLine({
        pkg: p,
        // Ruling 16 with a refresh in flight counted as unknown: a cached pass does not offer Accept.
        actions: offeredNow,
        office: officeItems,
        verifications: verifications ?? [],
        verified,
        originators,
        otherQualifiedVerifier: admin.data !== undefined && hasOtherQualified(admin.data, { grade: p.grade ?? "general-service", ...(p.discipline ? { discipline: p.discipline } : {}) }, excluded),
        runActive,
        heldPreCheck: (view?.runs ?? []).some((r) => r.role === "pre-check" && r.status === "queued" && r.waiting_reason !== undefined),
        runs: view?.runs ?? [],
        ...(view?.pre_check?.outcome ? { preOutcome: view.pre_check.outcome } : {}),
        checkBlocked: view?.check_blocked,
        pullRequest: view?.pull_request,
      });
      offered = offeredNow;
    }
    // A queued run held only because the cards it needs are not accepted is not waiting for an agent.
    const waits = waitingOn(p, packages.data ?? []);
    if (waits.length > 0 && activeRun?.status === "queued" && activeRun.role === "author" && next.tone === "wait" && next.command === undefined) {
      next = { tone: "wait", text: waits.length === 1 ? "Starts once the card it needs is accepted" : "Starts once the cards it needs are accepted" };
    }
    const runningRun = (view?.runs ?? []).find((r) => r.status === "running");
    if (next === CHECKING || next === NO_NEXT || retry !== undefined) undetermined = true;
    const facts = cardFactsOf(view, p.revision);
    const nuclear = resolveContextProfile(p, projectContextDefault(admin.data?.projects, p.project)).profile === "nuclear";
    // Actions are offered only from current reads: a last-known card shows its line but offers nothing.
    const actionable = cardFresh && live.status === "live" ? { offered, view } : undefined;
    cards.push({
      pkg: p,
      kinds: kindsOf(p),
      column,
      next,
      ...(owner ? { owner } : {}),
      runActive,
      runUnderway,
      ...latestProviders(view?.runs),
      ...(facts ? { facts } : {}),
      ...(waits.length > 0 ? { waitingOn: waits } : {}),
      ...(runningRun ? { runningRunId: runningRun.id } : {}),
      ...(retry ? { retry } : {}),
      lastKnown: !cardFresh,
      nuclear,
      ...(actionable?.offered && actionable.view ? { offered: actionable.offered, digest: actionable.view.subject_digest } : {}),
      // Stop only while the run can still be stopped: not after a stop was requested (the run log's rule).
      ...(actionable?.offered && actionable.view && activeRun && canStop(activeRun) ? { activeRunId: activeRun.id } : {}),
      ...(actionable?.offered && actionable.view && next.command === "requeue" && next.runId ? { requeueRunId: next.runId } : {}),
      ...(actionable?.offered && actionable.view && next.command === "open-run-log" && next.runId ? { settleRunId: next.runId } : {}),
      ...(actionable?.offered && actionable.view && next.command === "open-checks" ? { openChecks: true } : {}),
      ...(actionable?.offered && actionable.view && next.command === "open-setup" ? { openSetup: true } : {}),
    });
  });

  // Redraw when the earliest grace ends, so a refetch still in flight then turns its card last known.
  useEffect(() => {
    if (nextGraceEnd === undefined) return;
    const t = setTimeout(() => setTick((n) => n + 1), Math.max(0, nextGraceEnd - Date.now()) + 1);
    return () => clearTimeout(t);
  }, [nextGraceEnd]);

  const problems: string[] = [];
  const checkColumn = MODE_COPY[mode].boardColumns["agent-check"];
  if (packages.isError) problems.push("Could not load the work on this board.");
  if (office.isError) problems.push(`Could not read the agent pre-check results, so cards may sit in ${checkColumn}.`);
  if (capturesQ.isError) problems.push("Could not read the captures, so new cards may be missing from Ready.");

  return {
    cards,
    captures: pendingCaptures(capturesQ.data ?? []),
    splits: splitsOf(capturesQ.data ?? []),
    capturesFresh: fresh(capturesQ),
    loading: packages.isPending || capturesQ.isPending,
    problems,
    retry: () => {
      if (packages.isError) void packages.refetch();
      if (office.isError) void office.refetch();
      if (capturesQ.isError) void capturesQ.refetch();
    },
    status: live.status,
    ...(live.unknownSince ? { unknownSince: live.unknownSince } : {}),
    reconnect: live.reconnect,
    counts: packages.data === undefined ? "unknown" : packages.isError || live.status === "unknown" || !boardFresh ? "last-known" : "current",
    needsYouCounts: packages.data === undefined || undetermined ? "unknown" : live.status === "unknown" || anyStale || packages.isError ? "last-known" : "current",
    agentsRunningCounts: packages.data === undefined || runsUnread ? "unknown" : live.status === "unknown" || viewStale || !fresh(packages) ? "last-known" : "current",
    needsYou: cards.filter((c) => c.next.tone === "needs" || c.next.tone === "block").length,
    agentsRunning: cards.filter((c) => c.runUnderway ?? c.runActive).length,
    me: session.data?.user ?? "",
    projects: Object.fromEntries((admin.data?.projects ?? []).map((p) => [p.id, p.name])),
    closed: (packages.data ?? []).filter(off),
    replaced,
  };
}

/** Providers of the most recent author and pre-check runs, newest first by when each was queued. */
export function latestProviders(runs: readonly Run[] | undefined): { author?: string; checker?: string } {
  const newest = (role: Run["role"]) =>
    [...(runs ?? [])].filter((r) => r.role === role).sort((a, b) => (Date.parse(b.queued_at) || 0) - (Date.parse(a.queued_at) || 0))[0];
  const author = newest("author")?.runtime?.provider;
  const checker = newest("pre-check")?.runtime?.provider;
  return { ...(author ? { author } : {}), ...(checker ? { checker } : {}) };
}

/**
 * The captures that still belong on the board: not answered, and not yet drafted into any package
 * (a capture that lists package ids is shown as those packages' cards instead). Newest first.
 */
export function pendingCaptures(all: CaptureView[]): CaptureView[] {
  return all
    .filter((c) => c.disposition !== "answered" && (c.package_ids ?? (c.package_id ? [c.package_id] : [])).length === 0)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** Where a card came from when intake turned one request into several cards. */
export interface Split {
  index: number;
  total: number;
  request: string;
}

/**
 * Intake may draft one request into several cards. Each such card learns its place among its
 * siblings and the request it came from, so the board can say so instead of a card seeming to
 * appear from nowhere. A request drafted into one card is not a split and is left out.
 */
export function splitsOf(all: CaptureView[]): Map<string, Split> {
  const out = new Map<string, Split>();
  for (const c of all) {
    const ids = c.package_ids ?? [];
    if (ids.length < 2) continue;
    const request = String(c.text ?? "").replace(/\[[a-z-]+:[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
    ids.forEach((id, i) => out.set(id, { index: i + 1, total: ids.length, request }));
  }
  return out;
}

/**
 * Whether a queued run waits on something other than a free agent: a recorded hold, or (for an author
 * on released work) a card it depends on that is not accepted yet, as the server's claim checks
 * (work.ts dependenciesReady). A card the list does not hold counts as not accepted, as there.
 */
export function queuedButWaiting(
  pkg: Pick<WorkPackage, "status" | "depends_on">,
  run: Pick<Run, "role" | "waiting_reason" | "waiting_cause">,
  statusOf: ReadonlyMap<string, string>,
): boolean {
  if (run.waiting_reason !== undefined || run.waiting_cause !== undefined) return true;
  if (run.role !== "author" || pkg.status !== "released") return false;
  return (pkg.depends_on ?? []).some((d) => statusOf.get(d.package_id) !== "accepted");
}
