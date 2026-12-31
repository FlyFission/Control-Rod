import { AGENTS } from "../../lib/agents.js";
import { PRACTICE_NAMES } from "../../lib/practice.js";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { WorkPackage } from "../../api/types.js";
import type { ColumnId } from "../../lib/board.js";
import { needsIndependentCheck } from "../../lib/board.js";
import type { Kind } from "../../lib/kind.js";
import type { NextLine } from "../../lib/next.js";
import { AgentBadge } from "../../components/AgentBadge.js";
import { WorkingAtom } from "../../components/WorkingAtom.js";
import { elapsedText } from "../../lib/format.js";
import { showsRunSpinner } from "./boardOrder.js";
import { type CardFacts, truncateMiddle } from "./cardFacts.js";
import { type WaitingOn, waitingOnText } from "../../lib/waitingOn.js";
import { PlanStepLine } from "./PlanStepLine.js";


/** One fixed symbol and word per tone; the symbols belong to the meaning, never to a lens. */
const TONE: Record<NextLine["tone"], { symbol: string; word?: string }> = {
  needs: { symbol: "▲", word: "Needs you" },
  block: { symbol: "✕", word: "Blocked" },
  // The ok line's own text ("Accepted", "Closed") is its word.
  ok: { symbol: "✓" },
  wait: { symbol: "○", word: "Waiting" },
};

/** A time of day for "Status unknown since", or a plain phrase when the time is not known. */
export function sinceText(iso: string | undefined): string {
  if (!iso) return "an unknown time";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "an unknown time" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** "12 min" since a run started, redrawn each 30 s while mounted; nothing ticks in a hidden tab. */
export function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") setNow(Date.now());
    }, 30_000);
    return () => clearInterval(t);
  }, []);
  const start = Date.parse(since);
  return Number.isNaN(start) ? null : <span className="mono bd-elapsed">{elapsedText(now - start)}</span>;
}

export type CardProps = {
  pkg: WorkPackage;
  kinds: Kind[];
  next: NextLine;
  column: ColumnId;
  onOpen: () => void;
  owner?: string;
  /**
   * The event stream. Only "live" shows the symbol and meaning word; "connecting" shows the line plainly;
   * "unknown" replaces it with "Status unknown since <time>" (spec 8, ruling 13).
   */
  stream?: "connecting" | "live" | "unknown";
  /** When the stream dropped, for the unknown line. */
  unknownSince?: string;
  /** Reads again what the next line could not read. */
  onRetry?: () => void;
  /** A read behind the card has not succeeded since the latest stream drop: its line is last known. */
  lastKnown?: boolean;
  /** Whether this card is currently open in the Board Review Drawer. */
  selected?: boolean;
  /** The brief carries the Nuclear context: the card shows one small badge. */
  nuclear?: boolean;
  /** The card is on the practice project: its agents are fixed scripts, and it is not real work. */
  practice?: boolean;
  /** The card's actions (primary decision and Move to), shown under the next line. */
  actions?: ReactNode;
  /** Left-edge color from the active `colorBy` lens (never a meaning token). */
  edgeColor?: string;
  /** Compact density shows one line: a status mark and the title (the next line is the hover text). */
  compact?: boolean;
  /** Set when intake turned one request into several cards: this card's place and the request. */
  split?: { index: number; total: number; request: string };
  /** An agent run on this card is running now, as last read; queued alone does not count. */
  runRunning?: boolean;
  /** Runtime providers of the author and checker runs, for their icons. */
  author?: string;
  checker?: string;
  /** The quiet facts row of the full card: branch, worktree folder and what the check said. */
  facts?: CardFacts;
  /** Cards this one waits for that are not accepted yet. */
  waitingOn?: WaitingOn[];
  /** Opens another card (the one this card waits on). */
  onOpenCard?: (id: string) => void;
  /** The run executing now: the card reads which step of its own plan the agent is on. */
  runningRunId?: string;
};

/** A board card: the small fixed core of spec 6.2. The title opens the review drawer. */
export function Card({ pkg, kinds, next, column, onOpen, owner, stream = "live", unknownSince, onRetry, lastKnown = false, selected = false, nuclear = false, practice = false, actions, edgeColor, compact = false, runRunning = false, author, checker, split, facts, waitingOn, onOpenCard, runningRunId }: CardProps) {
  // The agent an icon shows stood in for the chosen one: the icon says so, as the swap line does.
  const authorFor = facts?.standIns?.author && facts.standIns.author.to === author ? facts.standIns.author.from : undefined;
  const checkerFor = facts?.standIns?.checker && facts.standIns.checker.to === checker ? facts.standIns.checker.from : undefined;
  const agent = pkg.agent_assignment[0]?.agent_baseline;
  const tone = TONE[next.tone];
  const titleId = `bd-card-${pkg.id}`;
  const check = needsIndependentCheck(pkg);
  const spin = showsRunSpinner({ runRunning, lastKnown, next }, stream);
  // Opening a card narrows the board beside the side panel; a card in a right-hand column would end
  // up scrolled out of sight, leaving a blank board beside its own panel (#442). Keep it in view,
  // moving the board only as far as needed.
  const self = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!selected) return;
    const frame = requestAnimationFrame(() => self.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [selected]);
  if (compact) {
    // Compact is one line: a status mark and the name. The next line stays for screen readers and
    // as the hover text; everything else is one click away in the drawer.
    const live = stream === "live" && !lastKnown;
    const statusId = `bd-status-${pkg.id}`;
    const word = spin ? "Agent running" : tone.word;
    const said = stream === "unknown" ? `Status unknown since ${sinceText(unknownSince)}` : lastKnown ? `Last known: ${next.text}` : `${word ? `${word}: ` : ""}${next.text}`;
    return (
      <article
        ref={self}
        aria-labelledby={titleId}
        className={selected ? "bd-card bd-card-compact selected" : "bd-card bd-card-compact"}
        data-kind={kinds[0]}
        data-column={column}
        data-tone={live ? next.tone : "unknown"}
        style={edgeColor ? { borderLeftColor: edgeColor } : undefined}
        title={said}
      >
        <span className={spin ? "bd-sym bd-live" : "bd-sym"} aria-hidden="true">
          {spin ? "\u25cf" : live ? tone.symbol : "\u25cb"}
        </span>
        <button type="button" id={titleId} aria-describedby={statusId} className="bd-title" onClick={onOpen}>
          {pkg.title}
        </button>
        <p id={statusId} className="bd-next sr-only">{said}</p>
      </article>
    );
  }
  return (
    <article
      ref={self}
      aria-labelledby={titleId}
      className={selected ? "bd-card selected" : "bd-card"}
      data-kind={kinds[0]}
      data-column={column}
      data-tone={stream === "live" && !lastKnown ? next.tone : "unknown"}
      style={edgeColor ? { borderLeftColor: edgeColor } : undefined}
    >
      <button type="button" id={titleId} className="bd-title" onClick={onOpen}>
        {pkg.title}
      </button>
      {split && (
        <p className="bd-split small muted" title={split.request ? `From your request: ${split.request}` : undefined}>
          Card {split.index} of {split.total} from one request
          {split.request ? <>: <span className="bd-split-request">{split.request}</span></> : null}
        </p>
      )}
      <p className="bd-next">
        {stream === "live" && lastKnown ? (
          <span className="muted">Last known: {next.text}</span>
        ) : stream === "live" ? (
          <>
            {spin ? (
              // A run executing now is live, not waiting: the working atom, no "Waiting" word.
              <WorkingAtom size={20} label="Agent running" />
            ) : (
              <span className="bd-sym">
                <span aria-hidden="true">{tone.symbol} </span>
                {tone.word ? <span className="bd-word">{tone.word}: </span> : null}
              </span>
            )}
            <span>{next.since && spin ? next.text.trimEnd() : next.text}</span>
            {next.since && spin && (
              <>
                <span aria-hidden="true">, </span>
                <Elapsed since={next.since} />
              </>
            )}
          </>
        ) : stream === "unknown" ? (
          <span className="muted">Status unknown since {sinceText(unknownSince)}</span>
        ) : (
          <span className="muted">{next.text}</span>
        )}
      </p>
      {stream === "live" && !lastKnown && next.detail && <p className="bd-next-detail small muted">{next.detail}</p>}
      {spin && runningRunId && <PlanStepLine packageId={pkg.id} runId={runningRunId} />}
      {waitingOn && waitingOn.length > 0 && <WaitingOnLine list={waitingOn} {...(onOpenCard ? { onOpenCard } : {})} />}
      {actions}
      {onRetry && stream !== "unknown" && (
        <button type="button" className="btn small bd-retry" onClick={onRetry}>
          Retry
        </button>
      )}
      {/*
        Focus order (docs/reading-comfort.md): title, what happens next, the one action, then the
        quiet facts. The kind shows in the filter and the drawer; the owner shows in the drawer.
      */}
      {facts && <QuietFacts facts={facts} lastKnown={lastKnown || stream !== "live"} />}
      <div className="bd-meta bd-meta-quiet">
        {pkg.grade && pkg.grade !== "general-service" && <span className="bd-grade">{pkg.grade}</span>}
        {practice && (
          <span className="bd-practice" title="A fixed script built into Control Rod does this card's agent steps. It is not real work.">
            Practice
          </span>
        )}
        {nuclear && <span className="bd-nuclear">Nuclear</span>}
        {check && (
          <span className="bd-check">
            <span aria-hidden="true">{"\u25c6"} </span>
            Independent check
          </span>
        )}
        <span className="bd-id mono">
          {pkg.id}
          {pkg.revision > 0 ? ` · version ${pkg.revision + 1}` : ""}
        </span>
        <span className="bd-meta-end">
          {owner && <span className="sr-only">Owner {owner}</span>}
          {/* An agent icon only once a real agent has the work; a role's initials ("SA") mean nothing at a glance. */}
          {author ? (
            <span className="bd-agent-icon" title={`${agentWord(author)} does the work${authorFor ? `, in place of ${agentWord(authorFor)}` : ""}`}>
              <AgentBadge runtime={author} size={18} />
              <span className="sr-only">Author agent {PRACTICE_NAMES[author] ?? author}{authorFor ? `, in place of ${authorFor}` : ""}</span>
            </span>
          ) : (
            agent && !checker && <span className="sr-only">Agent {agent}</span>
          )}
          {checker && (
            <span className="bd-agent-icon bd-agent-checker" title={`${agentWord(checker)} checks it${checkerFor ? `, in place of ${agentWord(checkerFor)}` : ""}`}>
              <AgentBadge runtime={checker} size={18} />
              <span className="sr-only">Checker agent {PRACTICE_NAMES[checker] ?? checker}{checkerFor ? `, in place of ${checkerFor}` : ""}</span>
            </span>
          )}
        </span>
      </div>
    </article>
  );
}

/**
 * "Waiting on: Add the login page": the first card this one needs, as a button that opens it, and
 * how many more. Every one of them is named in the hover text and the drawer's Depends on list.
 */
function WaitingOnLine({ list, onOpenCard }: { list: WaitingOn[]; onOpenCard?: (id: string) => void }) {
  const first = list[0]!;
  const rest = list.length - 1;
  const all = list.map((w) => (w.closed ? `${w.title} (closed)` : w.title)).join(", ");
  return (
    <p className="bd-waiting-on small" title={`Starts once these are accepted: ${all}`}>
      <span className="bd-waiting-on-label">Waiting on: </span>
      {onOpenCard ? (
        <button type="button" className="bd-waiting-on-card" onClick={() => onOpenCard(first.id)}>
          {first.title}
        </button>
      ) : (
        <span>{first.title}</span>
      )}
      {first.closed && <span className="muted"> (closed)</span>}
      {rest > 0 && <span className="muted"> and {rest} more</span>}
      <span className="sr-only">. {waitingOnText(list)}</span>
    </p>
  );
}

/** An agent's short name for a tooltip, as the column pickers say it. */
function agentWord(provider: string): string {
  // A run not yet handed out has no agent: the first one free takes it.
  if (provider === "any") return "The first free agent";
  if (PRACTICE_NAMES[provider]) return `The ${PRACTICE_NAMES[provider]!.toLowerCase()}`;
  return AGENTS.find((a) => a.id === provider)?.name.replace(/ (Code|CLI)$/, "") ?? provider;
}

/**
 * Where the work is and what the check said: plain text, each fact with its own label. When the event
 * stream is not live, or a read behind the card is old, the row is muted and says it is last known.
 */
function QuietFacts({ facts, lastKnown }: { facts: CardFacts; lastKnown: boolean }) {
  return (
    <p className={lastKnown ? "bd-facts small muted" : "bd-facts small"}>
      {lastKnown && <span className="bd-fact">Last known: </span>}
      {facts.where && (
        <span className="bd-fact" role="group" aria-label="Where the work is">
          <span className="mono bd-fact-branch" title={facts.where.branch}>{truncateMiddle(facts.where.branch)}</span>
          {facts.where.folder && (
            <>
              <span aria-hidden="true"> {"\u00b7"} </span>
              <span className="mono bd-fact-folder" title={facts.where.folder}>{truncateMiddle(facts.where.folder)}</span>
            </>
          )}
        </span>
      )}
      {facts.checks && (
        <span className="bd-fact" role="group" aria-label="Checks">
          {facts.checks.text}
        </span>
      )}
      {facts.outcome && (
        <span className="bd-fact co-fact-outcome" role="group" aria-label="Result">
          {facts.outcome.text}
        </span>
      )}
      {facts.swap && (
        <span className="bd-fact bd-fact-swap" role="group" aria-label="Agent swapped">
          {facts.swap.text}
        </span>
      )}
    </p>
  );
}
