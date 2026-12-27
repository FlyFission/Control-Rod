import { plainItem } from "../lib/plainError.js";
import { AGENTS } from "../lib/agents.js";
import { useContext, useEffect, useId, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "../api/client.js";
import type { AttentionItem, InboxView } from "../api/types.js";
import { StateMark } from "../components/StateMark.js";
import { BoardReviewDrawer } from "../features/board/BoardReviewDrawer.js";
import { useMode } from "../lib/mode.js";
import { age } from "../lib/office.js";
import { lastSeenKey, readNumber, writeNumber } from "../lib/storage.js";
import { attentionKey } from "../lib/attention.js";
import { NotifyToggle } from "../components/NotifyToggle.js";
import { AttentionTarget } from "../components/AttentionTarget.js";
import { RiskBand } from "../components/RiskBand.js";
import { shortDigest } from "../lib/format.js";
import { severityOf } from "../lib/severity.js";
import { type InboxGroup, canClose, canRunAgain, groupItems, itemReason, opensInPanel } from "../lib/inboxGroups.js";
import { type BulkAction, type BulkResult, runBulk } from "../lib/inboxBulk.js";
import { ScramLockContext, lockedFor } from "../lib/scramLock.js";
import { CloseX } from "../components/CloseX.js";
import "./screens.css";


/**
 * Inbox (specification 12; plan task 3.3): what waits on you, by gate risk then age, each decision
 * saying exactly what a signature binds; what waits on someone else, apart and never counted as
 * yours (OV-01); and the "since you last looked" digest (OV-09), counted from the last event this
 * browser marked seen. Items that ask the same thing for the same reason sit in one group: one press
 * handles all of them, and opening one moves on to the next like it once it is settled.
 */
export function Inbox() {
  const mode = useMode();
  const [selectedPkgId, setSelectedPkgId] = useState<string | null | undefined>(undefined);
  const session = useQuery({ queryKey: ["session"], queryFn: api.session });
  const user = session.data?.user ?? undefined;
  const cursorKey = lastSeenKey(user);
  // Read for the signed-in person on every render, so a cursor is never used or written for anyone else.
  const [, rerender] = useState(0);
  const lastSeen = user === undefined ? undefined : readNumber(cursorKey);
  // Moving the cursor (first visit, Mark as seen) keeps showing the list while the new digest loads.
  const q = useQuery({ queryKey: ["inbox", user ?? "", lastSeen ?? null], queryFn: () => api.inbox(lastSeen), placeholderData: (previous) => previous, enabled: user !== undefined });
  const rt = useQuery({ queryKey: ["runtimes"], queryFn: api.runtimes });
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup });
  // Only agents that would be given work and can't take it: one Control Rod can't run yet, or one the
  // person took off the table on Setup, waits on nobody, so it is no alert here (Setup lists it).
  const notReady = (rt.data?.runtimes ?? []).filter(
    (r) =>
      !r.ready &&
      AGENTS.find((a) => a.id === r.runtime)?.runnable === true &&
      setup.data?.seats.find((s) => s.runtime === r.runtime)?.seated !== false,
  );
  const view: InboxView | undefined = q.data;

  // A first visit on this browser starts counting from now.
  useEffect(() => {
    if (user !== undefined && lastSeen === undefined && view !== undefined && !q.isPlaceholderData) {
      writeNumber(cursorKey, view.digest.head);
      rerender((n) => n + 1);
    }
  }, [user, lastSeen, view, cursorKey, q.isPlaceholderData]);

  function markSeen() {
    if (view === undefined || user === undefined) return;
    writeNumber(cursorKey, view.digest.head);
    rerender((n) => n + 1);
  }

  const groups = groupItems(view?.items ?? []);
  const scramLock = useContext(ScramLockContext);
  const qc = useQueryClient();
  const [busy, setBusy] = useState<{ action: BulkAction; n: number; of: number } | null>(null);
  const [result, setResult] = useState<BulkResult | null>(null);
  const inFlight = useRef(false);

  async function act(action: BulkAction, items: AttentionItem[]) {
    if (inFlight.current || items.length === 0) return;
    inFlight.current = true;
    setResult(null);
    setMovedOn(null);
    // Cards about to be handled together are not also open for a decision of their own.
    setSelectedPkgId(null);
    try {
      setResult(await runBulk(action, items, scramLock, (n) => setBusy({ action, n, of: items.length })));
    } finally {
      inFlight.current = false;
      setBusy(null);
      for (const key of ["packages", "package", "actions", "office", "inbox", "active-runs"]) void qc.invalidateQueries({ queryKey: [key] });
    }
  }

  // When the open card is settled it leaves the Inbox: the next one like it opens, and after the last
  // the panel closes. `beside` is the open card's group as it was last seen, since the card is gone by then.
  const selectedMissing =
    typeof selectedPkgId === "string" &&
    view !== undefined &&
    !view.items.some((i) => i.package_id === selectedPkgId);
  const beside = useRef<AttentionItem[]>([]);
  const [movedOn, setMovedOn] = useState<{ title: string; left: number } | null>(null);
  const openGroup = groups.find((g) => g.items.some((i) => i.package_id !== undefined && i.package_id === selectedPkgId));

  useEffect(() => {
    if (openGroup) beside.current = openGroup.items;
  });
  useEffect(() => {
    if (!selectedMissing) return;
    const was = beside.current;
    const at = was.findIndex((i) => i.package_id === selectedPkgId);
    const still = [...was.slice(at + 1), ...was.slice(0, Math.max(at, 0))].filter(
      (i) => i.package_id !== selectedPkgId && opensInPanel(i) && view?.items.some((now) => itemKey(now) === itemKey(i)),
    );
    const next = still[0];
    setSelectedPkgId(next?.package_id ?? null);
    setMovedOn(next ? { title: next.title, left: still.length } : null);
  }, [selectedMissing, selectedPkgId, view]);
  useStrayClickGuard(movedOn);

  function open(id: string) {
    setMovedOn(null);
    setSelectedPkgId(id);
  }

  // The review drawer is the docked cockpit and covers most of the page at 1440, so it opens only when
  // the person asks to inspect an item, never by itself; the list stays readable until then.
  const activePkgId = selectedMissing || typeof selectedPkgId !== "string" ? null : selectedPkgId;

  // Closing the drawer returns focus to the "Inspect and sign" button that opened it, never to the page body.
  const openedFrom = useRef<string | null>(null);
  useEffect(() => {
    if (activePkgId !== null) {
      openedFrom.current = activePkgId;
      return;
    }
    const id = openedFrom.current;
    openedFrom.current = null;
    if (id === null) return;
    const opener = [...document.querySelectorAll<HTMLElement>("[data-inspect-for]")].find((el) => el.dataset.inspectFor === id);
    if (opener && (document.activeElement === null || document.activeElement === document.body)) opener.focus();
  }, [activePkgId]);

  return (
    <div className={activePkgId ? "place inbox inbox-has-drawer" : "place inbox"}>
      <div className="inbox-main">
        <section className="panel" aria-labelledby="inbox-title">
          <div className="panel-head">
            <h1 id="inbox-title">Inbox</h1>
            {groups.length > 0 && (
              <span className="muted small">
                {view!.items.length === 1 ? "1 thing waits on you." : `${view!.items.length} things wait on you${groups.length < view!.items.length ? `, in ${groups.length} ${groups.length === 1 ? "group" : "groups"}` : ""}. Most urgent first.`}
              </span>
            )}
          </div>
          <NotifyToggle user={user} />
          {q.isLoading && <p className="muted">Loading</p>}
          {q.isError && (
            <div role="alert" className="error">
              <p>{view === undefined ? "The Inbox could not be loaded." : "The Inbox could not be refreshed; what follows may be out of date."}</p>
              <button type="button" className="btn small" onClick={() => void q.refetch()}>
                Try again
              </button>
            </div>
          )}
          {q.isSuccess && view !== undefined && view.items.length === 0 && (
            <div className="calm calm-large" role="status">
              <span className="calm-tick" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="28" height="28" focusable="false"><path d="M5 12.5 10 17.5 19 7" /></svg>
              </span>
              <div>
                <p className="calm-title">Nothing waits on you.</p>
                <p className="muted">Decisions and held work arrive here as they need you, riskiest first.</p>
              </div>
            </div>
          )}
          <div role="status" className="inbox-status">
            {busy && (
              <p>
                {busy.action === "close" ? "Closing" : "Queuing"} {busy.n} of {busy.of}
              </p>
            )}
            {movedOn && !busy && (
              <p className="muted small">
                Next: {movedOn.title}. {movedOn.left === 1 ? "It is the last of these." : `${movedOn.left} left like it.`}
              </p>
            )}
          </div>
          {result && <BulkSummary result={result} onDismiss={() => setResult(null)} />}
          {groups.map((g) => (
            <Group
              key={g.key}
              group={g}
              activePkgId={activePkgId}
              onOpen={open}
              onAct={act}
              busy={busy !== null}
              stopped={lockedFor(scramLock, null).why}
            />
          ))}
          {notReady.length > 0 && (
            // Machine setup, not a decision (lib/severity.ts): grey lines, under what waits on you.
            <ul className="runtime-alerts" aria-label="Agents not ready" data-severity={severityOf("setup")}>
              {notReady.map((r) => (
                <li key={r.runtime} className="sev-note">
                  <strong>{agentDisplayName(r.runtime)} can't take work right now.</strong> {sentence(r.reason) ?? "Control Rod's check did not say why."}{" "}
                  <Link to="/setup">Open Setup</Link> to fix it.
                </li>
              ))}
            </ul>
          )}
          {view !== undefined && view.waiting_on_others.length > 0 && (
            <details className="waiting-others">
              <summary>
                Waiting on someone else <span className="muted">({view.waiting_on_others.length})</span>
              </summary>
              <ol className="office-list">
                {view.waiting_on_others.map((item) => (
                  <Item key={itemKey(item)} item={item} theirs />
                ))}
              </ol>
            </details>
          )}
        </section>
        <Digest view={view} lastSeen={lastSeen} onMarkSeen={markSeen} />
      </div>
      {activePkgId !== null && (
        <BoardReviewDrawer
          packageId={activePkgId}
          mode={mode}
          autoFocus
          onClose={() => {
            setMovedOn(null);
            setSelectedPkgId(null);
          }}
        />
      )}
    </div>
  );
}

const itemKey = attentionKey;
/** Items a group shows before folding the rest under "Show N more". */
const VISIBLE = 5;
/** How long after the next card opens by itself a click in it is ignored. */
const STRAY_CLICK_MS = 1000;

/**
 * The next card opens where the last one's buttons were, so a second click meant for the last card
 * could accept or close this one. For a moment after it opens by itself, a click inside it does nothing.
 */
function useStrayClickGuard(movedOn: object | null) {
  useEffect(() => {
    if (!movedOn) return;
    const swallow = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(".bd-drawer")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const stop = () => window.removeEventListener("click", swallow, true);
    window.addEventListener("click", swallow, true);
    const timer = window.setTimeout(stop, STRAY_CLICK_MS);
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [movedOn]);
}

const cards = (n: number) => (n === 1 ? "1 card" : `${n} cards`);

/** What one press did, and what it left alone with why. It stays until dismissed or the next press. */
function BulkSummary({ result, onDismiss }: { result: BulkResult; onDismiss: () => void }) {
  const { action, done, left } = result;
  return (
    <div role="status" className="inbox-result">
      <div>
        {done > 0 && (
          <p>
            <strong>{action === "close" ? `${cards(done)} closed.` : `${cards(done)} queued again.`}</strong>{" "}
            {action === "close" ? "Closed cards on the Board still lists them." : "Each one starts when an agent is free."}
          </p>
        )}
        {left.length > 0 && (
          <>
            <p>
              <strong>{left.length === 1 ? "1 card was left as it was:" : `${left.length} cards were left as they were:`}</strong>
            </p>
            <ul>
              {left.map((l) => (
                <li key={l.id}>
                  {l.title}. <span className="muted">{l.why}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <CloseX onClose={onDismiss} label="Dismiss" />
    </div>
  );
}

/**
 * Items alike, under one heading that says their shared reason once. Every card starts ticked: untick
 * the ones to keep, then one press handles the rest. The second press names the count it was asked about,
 * so a card that arrives in between is never included.
 */
function Group({
  group,
  activePkgId,
  onOpen,
  onAct,
  busy,
  stopped,
}: {
  group: InboxGroup;
  activePkgId: string | null;
  onOpen: (id: string) => void;
  onAct: (action: BulkAction, items: AttentionItem[]) => Promise<void>;
  busy: boolean;
  /** Why nothing here can be pressed, while a SCRAM holds the whole organization. */
  stopped: string | undefined;
}) {
  const titleId = useId();
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState<{ action: BulkAction; items: AttentionItem[] } | null>(null);
  const ask = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (asking) ask.current?.focus();
  }, [asking]);

  const closable = group.items.filter(canClose);
  const ticks = closable.length > 1;
  const chosen = closable.filter((i) => !kept.has(itemKey(i)));
  const rerun = chosen.filter(canRunAgain);
  const again = closable.some(canRunAgain);
  const reviewable = group.items.filter(opensInPanel);
  const off = busy || stopped !== undefined;

  function press(action: BulkAction, items: AttentionItem[]) {
    // Closing is final, and a batch of runs spends agent time, so both ask once. One run does not.
    if (action === "run-again" && items.length === 1) void onAct(action, items);
    else setAsking({ action, items });
  }
  function toggle(item: AttentionItem) {
    setAsking(null);
    setKept((was) => {
      const now = new Set(was);
      if (!now.delete(itemKey(item))) now.add(itemKey(item));
      return now;
    });
  }

  const row = (item: AttentionItem) => (
    <Item
      key={itemKey(item)}
      item={item}
      grouped={group.detail !== undefined}
      lead={!again && reviewable.length <= 1}
      selected={item.package_id !== undefined && item.package_id === activePkgId}
      onInspect={opensInPanel(item) ? () => onOpen(item.package_id!) : undefined}
      tick={ticks && canClose(item) ? { on: !kept.has(itemKey(item)), toggle: () => toggle(item), disabled: busy } : undefined}
    />
  );

  return (
    <section className="inbox-group" aria-labelledby={titleId}>
      <div className="inbox-group-head">
        <h2 id={titleId}>
          {group.label} {group.items.length > 1 && <span className="muted">({group.items.length})</span>}
        </h2>
        {group.detail !== undefined && <p className="muted">{group.detail}</p>}
        {closable.length > 0 && !asking && (
          <div className="item-actions">
            {again ? (
              <button type="button" className="btn small primary" disabled={off || rerun.length === 0} title={stopped} onClick={() => press("run-again", rerun)}>
                {ticks ? `Run ${rerun.length} again` : "Run again"}
              </button>
            ) : (
              reviewable.length > 1 && (
                <button type="button" className="btn small primary" disabled={busy} onClick={() => onOpen(reviewable[0]!.package_id!)}>
                  Review one by one
                </button>
              )
            )}
            <button type="button" className="btn small" disabled={off || chosen.length === 0} title={stopped} onClick={() => press("close", chosen)}>
              {ticks ? `Close ${cards(chosen.length)}` : "Close card"}
            </button>
          </div>
        )}
        {asking && (
          <div ref={ask} tabIndex={-1} role="group" aria-label="Confirm" className="inbox-ask" onKeyDown={(e) => e.key === "Escape" && setAsking(null)}>
            <p>
              {asking.action === "close"
                ? `Close ${cards(asking.items.length)}? ${asking.items.length === 1 ? "It leaves" : "They leave"} the Board for good, and the record is kept.`
                : `Run ${cards(asking.items.length)} again? Each run uses your agents' time and limits.`}
            </p>
            <div className="item-actions">
              <button
                type="button"
                className={asking.action === "close" ? "btn small danger" : "btn small primary"}
                disabled={off}
                onClick={() => {
                  setAsking(null);
                  void onAct(asking.action, asking.items);
                }}
              >
                {asking.action === "close" ? `Yes, close ${cards(asking.items.length)}` : `Yes, run ${asking.items.length} again`}
              </button>
              <button type="button" className="btn small ghost" onClick={() => setAsking(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
      <ol className="office-list inbox-list" aria-label={`${group.label}: ${group.items.length} waiting on you`}>
        {group.items.slice(0, VISIBLE).map(row)}
      </ol>
      {group.items.length > VISIBLE && (
        // Focus writing rule 8: five in view, most urgent first; the rest are one press away, never dropped.
        <details className="inbox-rest">
          <summary>Show {group.items.length - VISIBLE} more</summary>
          <ol className="office-list inbox-list" start={VISIBLE + 1} aria-label={`${group.label}: the rest`}>
            {group.items.slice(VISIBLE).map(row)}
          </ol>
        </details>
      )}
    </section>
  );
}

function Item({
  item,
  theirs = false,
  grouped = false,
  lead = false,
  selected = false,
  onInspect,
  tick,
}: {
  item: AttentionItem;
  theirs?: boolean;
  /** The group's heading already says the reason. */
  grouped?: boolean;
  /** Opening it is the step to take: the group has no action of its own to lead with. */
  lead?: boolean;
  selected?: boolean;
  onInspect?: (() => void) | undefined;
  tick?: { on: boolean; toggle: () => void; disabled: boolean } | undefined;
}) {
  const said = plainItem(item);
  return (
    <li className={`office-item inbox-item${theirs ? " theirs" : ""}${selected ? " inbox-selected" : ""}`}>
      {!theirs && <RiskBand item={item} />}
      {tick && (
        <label className="inbox-tick">
          <input type="checkbox" checked={tick.on} onChange={tick.toggle} disabled={tick.disabled} aria-label={`Include ${item.title}`} />
        </label>
      )}
      <div className="inbox-item-body">
      <p className="office-title">{item.title}</p>
      <div className="office-meta">
        {theirs && <StateMark kind="waiting" title={item.risk.label} />}
        {theirs && <span className="tag">{said.label}</span>}
        <span className="muted small">waiting {age(item.since)}</span>
      </div>
      {!grouped && <p className="muted">{theirs ? said.detail : itemReason(item)}</p>}
      {(item.binds !== undefined || item.package_id !== undefined) && (
        <details className="inbox-more small">
          <summary className="muted">Details</summary>
          {item.package_id !== undefined && (
            <p className="mono muted">
              {item.package_id} · version {(item.package_revision ?? 0) + 1}
              {item.subject_digest !== undefined && <> · {shortDigest(item.subject_digest)}</>}
            </p>
          )}
          {said.raw && <p className="muted">{said.raw}</p>}
          {item.binds !== undefined && <p className="binds">{item.binds}</p>}
        </details>
      )}
      {theirs && (
        <p className="small">
          Waiting on {item.waiting_on}.{item.reason !== undefined && <span className="muted"> {item.reason}.</span>}
        </p>
      )}
      </div>
      {!theirs && (
        <div className="item-actions">
          {/* The card opens beside the list, so the next one is one glance away; what the panel cannot settle keeps its link. */}
          {onInspect ? (
            <button type="button" className={lead ? "btn small primary" : "btn small"} data-inspect-for={item.package_id} onClick={onInspect} aria-pressed={selected} aria-label={`Open ${item.title}`}>
              Open
            </button>
          ) : (
            <Target item={item} />
          )}
        </div>
      )}
    </li>
  );
}

function Target({ item }: { item: AttentionItem }) {
  return <AttentionTarget item={item} className="btn small" />;
}

/** The six line digest, in words (OV-09). */
function Digest({ view, lastSeen, onMarkSeen }: { view: InboxView | undefined; lastSeen: number | undefined; onMarkSeen: () => void }) {
  const lines = view?.digest.lines ?? [];
  return (
    <section className="panel" aria-labelledby="since-title">
      <h2 id="since-title">Since you last looked</h2>
      {view === undefined ? (
        <p className="muted">Loading</p>
      ) : lastSeen === undefined ? (
        <p className="muted">First visit on this browser. What happens from now on collects here.</p>
      ) : lines.length === 0 || lines.every((l) => l.count === 0) ? (
        // All quiet lines ("Nothing was signed", "No run settled") would read as the whole history; say it is only since the last look.
        <p className="muted">Nothing new since you last looked.</p>
      ) : (
        <ul className="digest">
          {lines.map((l) => (
            <li key={l.topic} className={l.count > 0 ? "active" : "quiet"}>
              {l.text}
            </li>
          ))}
        </ul>
      )}
      {view !== undefined && lines.length > 0 && (
        <button type="button" className="btn ghost small" onClick={onMarkSeen} disabled={view.digest.head === lastSeen}>
          Mark as seen
        </button>
      )}
    </section>
  );
}

export { plainItem };

/** The daemon's reason as a sentence that ends in a full stop, or undefined when there is none. */
function sentence(reason: string | undefined): string | undefined {
  const r = reason?.trim();
  if (!r) return undefined;
  const s = r.charAt(0).toUpperCase() + r.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

function agentDisplayName(runtime: string): string {
  return AGENTS.find((a) => a.id === runtime)?.name ?? runtime;
}
