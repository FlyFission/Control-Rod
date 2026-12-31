import { type FormEvent, useEffect, useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "../../api/client.js";
import { AttentionTarget } from "../../components/AttentionTarget.js";
import { CardLink } from "../../components/CardPanel.js";
import { ClippedText } from "../../components/ClippedText.js";
import { StateMark } from "../../components/StateMark.js";
import { time } from "../../lib/format.js";
import { age } from "../../lib/office.js";
import { type CheckBasis, type EntryRef, type LogEntry, type LogFilter, type LogOption, searchLog } from "./model.js";
import { useDecisionLog } from "./useDecisionLog.js";
import "./decisions.css";

/**
 * Decisions: what a person was asked or chose, and what the signing policy settled for them, read from
 * the records (model.ts). It is a reading place. Answering, accepting and signing stay on the card,
 * behind their own checks; an open entry only links there.
 */

const OPEN_SHOWN = 5;
const PAST_SHOWN = 30;
const HEADLINE_CHARS = 280;
const TEXT_CHARS = 600;

const FILTERS: { value: LogFilter; label: string }[] = [
  { value: "all", label: "Everything" },
  { value: "person", label: "Decided by a person" },
  { value: "policy", label: "Settled by policy" },
  { value: "changed", label: "Work changed since" },
  { value: "set-aside", label: "Set aside later" },
];

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const domId = (key: string) => `decision-${key.replace(/[^A-Za-z0-9_-]/g, "-")}`;

export function DecisionLogPage() {
  const read = useDecisionLog();
  const { open, past } = read.log;
  // Administrative entries record a member's id; the name is shown where the member list has it.
  const admin = useQuery({ queryKey: ["admin"], queryFn: api.admin, retry: false });
  const names = useMemo(() => new Map((admin.data?.members ?? []).map((m) => [m.id, m.user_name])), [admin.data]);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LogFilter>("all");
  const [shown, setShown] = useState(PAST_SHOWN);
  const [allOpen, setAllOpen] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [goal, setGoal] = useState<string | null>(null);
  const found = useMemo(() => searchLog(past, query, filter), [past, query, filter]);
  const narrowed = query.trim() !== "" || filter !== "all";

  function toggle(key: string) {
    setExpanded((was) => {
      const now = new Set(was);
      if (!now.delete(key)) now.add(key);
      return now;
    });
  }
  /** Shows an entry another one points to, whatever the search hides, and moves the keyboard there. */
  function goTo(key: string) {
    const at = past.findIndex((e) => e.key === key);
    if (at < 0) return;
    if (!found.slice(0, shown).some((e) => e.key === key)) {
      setQuery("");
      setFilter("all");
      setShown((n) => Math.max(n, at + 1));
    }
    setExpanded((was) => new Set(was).add(key));
    setGoal(key);
  }
  useEffect(() => {
    if (goal === null) return;
    const el = document.getElementById(domId(goal));
    if (!el) return;
    el.focus();
    el.scrollIntoView?.({ block: "center" });
    setGoal(null);
  }, [goal, found, shown]);

  const visible = found.slice(0, shown);
  const days: { label: string; entries: LogEntry[] }[] = [];
  for (const e of visible) {
    const label = day(e.at);
    if (days.at(-1)?.label === label) days.at(-1)!.entries.push(e);
    else days.push({ label, entries: [e] });
  }
  const mine = open.filter((e) => !e.waitingOn);
  const theirs = open.filter((e) => e.waitingOn);

  return (
    <div className="place dl">
      <header className="place-head">
        <h1>Decisions</h1>
        <p className="muted">Across your organization. Open the source to respond or review a decision.</p>
      </header>

      {read.problems.length > 0 && (
        <div role="alert" className="dl-problem">
          {read.problems.map((p) => (
            <p key={p} className="error">
              {p}
            </p>
          ))}
          <button type="button" className="btn small" onClick={read.retry}>
            Try again
          </button>
        </div>
      )}
      {read.loading ? (
        <p className="muted" role="status">
          Reading the record
        </p>
      ) : (
        <>
          <section aria-labelledby="dl-open">
            <h2 id="dl-open">Waiting on you{mine.length > 0 ? ` (${mine.length})` : ""}</h2>
            {mine.length === 0 && <p className="muted">{read.problems.length > 0 ? "Nothing to show." : "Nothing waits on you."}</p>}
            {mine.length > 0 && (
              <ol className="dl-line">
                {(allOpen ? mine : mine.slice(0, OPEN_SHOWN)).map((e) => (
                  <OpenEntry key={e.key} entry={e} />
                ))}
              </ol>
            )}
            {mine.length > OPEN_SHOWN && (
              <button type="button" className="btn small" aria-expanded={allOpen} onClick={() => setAllOpen((v) => !v)}>
                {allOpen ? "Show fewer" : `Show ${mine.length - OPEN_SHOWN} more waiting`}
              </button>
            )}
            {theirs.length > 0 && (
              <details className="dl-theirs">
                <summary>Not waiting on you ({theirs.length})</summary>
                <ol className="dl-line">
                  {theirs.map((e) => (
                    <OpenEntry key={e.key} entry={e} />
                  ))}
                </ol>
              </details>
            )}
          </section>

          <section aria-labelledby="dl-past">
            <h2 id="dl-past">Decision history</h2>
            {read.failed ? (
              <div role="alert">
                <p className="error">The record could not be read, so past decisions cannot be shown.</p>
                <button type="button" className="btn small" onClick={read.retry}>
                  Try again
                </button>
              </div>
            ) : (
              <>
                {past.length > 0 && (
                  <form className="dl-find" role="search" onSubmit={(e: FormEvent) => e.preventDefault()}>
                    <label className="field">
                      <span>Search decisions</span>
                      <input type="search" value={query} placeholder="A question, a card, a person" aria-describedby="dl-find-note" onChange={(e) => (setQuery(e.target.value), setShown(PAST_SHOWN))} />
                    </label>
                    <label className="field">
                      <span>Show</span>
                      <select value={filter} onChange={(e) => (setFilter(e.target.value as LogFilter), setShown(PAST_SHOWN))}>
                        {FILTERS.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p id="dl-find-note" className="muted small">
                      Search excludes reasons stored on cards. Expand a decision to read them.
                    </p>
                  </form>
                )}
                <p role="status" className="muted small dl-count">
                  {narrowed ? `${found.length} of ${plural(past.length, "decision")} match.` : past.length > 0 ? `${plural(past.length, "decision")}, newest first.` : ""}
                </p>
                {past.length === 0 && (
                  <p className="muted">{read.complete ? "No decision is recorded yet. The first card you release, or the first question you answer, starts the log." : "No decision is in the history read so far."}</p>
                )}
                {days.map((d) => (
                  <div key={d.label} className="dl-day">
                    <h3>{d.label}</h3>
                    <ol className="dl-line">
                      {d.entries.map((e) => (
                        <PastEntry key={e.key} entry={e} names={names} open={expanded.has(e.key)} onToggle={() => toggle(e.key)} onGoTo={goTo} />
                      ))}
                    </ol>
                  </div>
                ))}
                {found.length > shown && (
                  <button type="button" className="btn small" onClick={() => setShown((n) => n + PAST_SHOWN)}>
                    Show {Math.min(PAST_SHOWN, found.length - shown)} more
                  </button>
                )}
                <div className="dl-reach">
                  <p role="status" className="muted small">
                    {read.complete
                      ? read.oldest
                        ? `This is the whole record, back to ${time(read.oldest)}.`
                        : "The record is empty."
                      : `Read back to ${time(read.oldest)}. Older decisions are not shown or searched yet.`}
                  </p>
                  {!read.complete && (
                    <button type="button" className="btn small" disabled={read.reading} onClick={read.lookFurther}>
                      {read.reading ? "Reading older entries" : "Look further back"}
                    </button>
                  )}
                </div>
              </>
            )}
            <details className="dl-scope">
              <summary>What this log leaves out</summary>
              <p className="muted small">
                It is built from <Link to="/records">the event chain</Link>, the Inbox and the cards. Notes to agents, stopped runs, closed captures and most administration are on the chain but are not listed here. This log excludes chat and agreements made outside Control Rod.
              </p>
            </details>
          </section>
        </>
      )}
    </div>
  );
}

function OpenEntry({ entry: e }: { entry: LogEntry }) {
  const id = useId();
  return (
    <li className="dl-entry" data-state={e.waitingOn ? "theirs" : "open"}>
      <span className="dl-mark">{e.waitingOn ? <StateMark kind="waiting" size={12} title={`Waiting on ${e.waitingOn}`} /> : <StateMark kind="needs" size={14} title="Waiting on you" />}</span>
      <article aria-labelledby={id}>
        <div className="dl-top">
          <h3 id={id}>
            <ClippedText text={e.headline} limit={HEADLINE_CHARS} what="of the question" />
          </h3>
          <span className="muted small">{e.waitingOn ? `${e.waitingOn} · ` : ""}<time dateTime={e.at} title={time(e.at)}>Waiting {age(e.at)}</time></span>
        </div>
        <CardLine entry={e} />
        {e.why.map((w) => (
          <p key={w} className="dl-text">
            <ClippedText text={w} limit={TEXT_CHARS} what="of the reason" />
          </p>
        ))}
        {e.options && (e.kind === "question" ? <Options options={e.options} chosenBy="" /> : <p className="muted small">Options include {e.options.map((o) => o.label).join(", ")}.</p>)}
        {e.missing.map((m) => (
          <p key={m} className="muted small">
            {m}
          </p>
        ))}
        {e.item && !e.waitingOn && (
          <p className="dl-go">
            <AttentionTarget item={e.item} className="btn small" />
          </p>
        )}
      </article>
    </li>
  );
}

/** What the row says about whose hand it was. Always words; the mark beside it only repeats them. */
function handWords(e: LogEntry, names: ReadonlyMap<string, string>): string {
  if (!e.who) return "No answer recorded";
  const id = names.get(e.who.id) ?? e.who.id;
  switch (e.who.hand) {
    case "person":
      return id;
    case "policy":
      return "By policy, not a person";
    case "agent":
      return `Recorded as agent ${id}, not a person`;
    case "system":
      return "Control Rod, not a person";
  }
}

/** Solid for a person, a dashed ring for the policy, a square for a machine, a short bar for no one. */
function HandMark({ entry }: { entry: LogEntry }) {
  const hand = entry.who?.hand;
  return (
    <svg className="dl-hand" data-hand={hand ?? "none"} width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false">
      {hand === "person" ? <circle cx="7" cy="7" r="5" /> : hand === "policy" ? <circle cx="7" cy="7" r="5" strokeDasharray="3 2.2" /> : hand ? <rect x="2.5" y="2.5" width="9" height="9" /> : <path d="M2 7h10" />}
    </svg>
  );
}

function PastEntry({ entry: e, names, open, onToggle, onGoTo }: { entry: LogEntry; names: ReadonlyMap<string, string>; open: boolean; onToggle: () => void; onGoTo: (key: string) => void }) {
  const id = domId(e.key);
  return (
    <li className="dl-entry" data-state={e.setAsideBy ? "set-aside" : e.state}>
      <span className="dl-mark">
        <HandMark entry={e} />
      </span>
      <article aria-labelledby={id}>
        <div className="dl-top">
          <h4>
            <button type="button" id={id} className="dl-open" aria-describedby={e.card ? `${id}-card` : undefined} aria-expanded={open} aria-controls={`${id}-more`} onClick={onToggle}>
              {e.headline.length > HEADLINE_CHARS && !open ? `${e.headline.slice(0, HEADLINE_CHARS).trimEnd()}…` : e.headline}
            </button>
          </h4>
          <span className="dl-who small">
            <span>{handWords(e, names)}</span> <time dateTime={e.at} title={time(e.at)} className="muted">{clock(e.at)}</time>
          </span>
        </div>
        {(e.chose || e.wrote) && (
          <p className="dl-chose">
            {e.chose ?? <ClippedText text={e.wrote!} limit={HEADLINE_CHARS} what="of the answer" />}
          </p>
        )}
        <CardLine entry={e} id={`${id}-card`} />
        {(e.setAsideBy || e.since?.state === "changed") && (
          <p className="dl-flags small">
            {e.setAsideBy && <span>Set aside later</span>}
            {e.since?.state === "changed" && (
              <span>
                <span aria-hidden="true">
                  <StateMark kind="changed" size={10} title="" />
                </span>{" "}
                Work changed since
              </span>
            )}
          </p>
        )}
        <div id={`${id}-more`} hidden={!open}>
          {open && <Detail entry={e} names={names} onGoTo={onGoTo} />}
        </div>
      </article>
    </li>
  );
}

function CardLine({ entry: e, id }: { entry: LogEntry; id?: string }) {
  if (!e.card) return e.item ? <p className="muted small dl-card">{e.item.title}</p> : null;
  return (
    <p id={id} className="small dl-card">
      <CardLink id={e.card.id}>{e.card.title ?? e.card.id}</CardLink>
      <span className="muted">
        {e.card.title ? ` ${e.card.id}` : ""}
        {e.card.revision !== undefined ? `, version ${e.card.revision + 1}` : ""}
      </span>
    </p>
  );
}

function Options({ options, chosenBy }: { options: LogOption[]; chosenBy: string }) {
  return (
    <ul className="dl-options">
      {options.map((o, i) => (
        <li key={i} data-chosen={o.chosen || undefined}>
          <strong>{o.label}</strong>
          {o.chosen && <span className="dl-note">{chosenBy}</span>}
          {o.recommended && <span className="dl-note">Agent recommends</span>}
          {o.consequence && <p className="muted small">{o.consequence}</p>}
        </li>
      ))}
    </ul>
  );
}

const checkWords = (c: CheckBasis): string => {
  if (c.state === "none") return "No check is recorded on this version before it.";
  if (c.state === "not-read") return "No check is in the history read so far. Look further back to be sure.";
  const outcome = c.outcome === "pass" ? "passed" : c.outcome === "fail" ? "failed" : c.outcome;
  const parts = [`The last check before it ${c.outcome === "pass" || c.outcome === "fail" ? outcome : `came back ${outcome}`}`];
  if (c.findings !== undefined) parts.push(` with ${c.findings === 0 ? "no findings" : plural(c.findings, "finding")}`);
  if (c.round !== undefined) parts.push(`, in round ${c.round}`);
  return `${parts.join("")} (entry ${c.seq}).${c.newerWork ? " New output came after that check and before this decision, so the check did not cover it." : ""}`;
};

function Refs({ refs, onGoTo }: { refs: EntryRef[]; onGoTo: (key: string) => void }) {
  return (
    <ul className="dl-refs">
      {refs.map((r) => (
        <li key={r.key}>
          <button type="button" className="dl-ref" onClick={() => onGoTo(r.key)}>
            {r.headline.length > 90 ? `${r.headline.slice(0, 90).trimEnd()}…` : r.headline}
          </button>{" "}
          <span className="muted small">{time(r.at)}</span>
        </li>
      ))}
    </ul>
  );
}

function Detail({ entry: e, names, onGoTo }: { entry: LogEntry; names: ReadonlyMap<string, string>; onGoTo: (key: string) => void }) {
  const chosenBy = e.who?.hand === "policy" ? "Taken by policy" : e.who?.hand === "person" ? `Chosen by ${names.get(e.who.id) ?? e.who.id}` : "Chosen";
  return (
    <dl className="dl-detail">
      {e.why.length > 0 && (
        <Row term="Why">
          {e.why.map((w) => (
            <p key={w}>
              <ClippedText text={w} limit={TEXT_CHARS} what="of the reason" />
            </p>
          ))}
        </Row>
      )}
      {e.decisionId && e.card && <GateRecord entry={e} cardId={e.card.id} decisionId={e.decisionId} />}
      {e.options && (
        <Row term="Options">
          <Options options={e.options} chosenBy={chosenBy} />
        </Row>
      )}
      {e.wrote && (
        <Row term="Written answer">
          <p className="dl-wrote">
            <ClippedText text={e.wrote} limit={TEXT_CHARS} what="of the answer" />
          </p>
        </Row>
      )}
      {e.check && (
        <Row term="Check">
          <p>{checkWords(e.check)}</p>
        </Row>
      )}
      {e.since && (
        <Row term="Since then">
          <p>{e.since.text}</p>
        </Row>
      )}
      {e.setAsideBy && (
        <Row term="Set aside by">
          <Refs refs={[e.setAsideBy]} onGoTo={onGoTo} />
        </Row>
      )}
      {e.setsAside.length > 0 && (
        <Row term="Sets aside">
          <Refs refs={e.setsAside} onGoTo={onGoTo} />
        </Row>
      )}
      {e.missing.length > 0 && (
        <Row term="Not in the record">
          {e.missing.map((m) => (
            <p key={m}>{m}</p>
          ))}
        </Row>
      )}
      <Row term="Recorded as">
        <p>
          {e.seqs.length === 1 ? "Entry" : "Entries"} {e.seqs.join(" and ")} on the <Link to="/records">event chain</Link>
          {e.askedAt && e.state === "decided" ? `, asked ${time(e.askedAt)}` : ""}.
        </p>
        {e.subjectDigest && <p className="mono small dl-digest">sha256:{e.subjectDigest}</p>}
        {(e.decisionId || e.runId) && <p className="mono small muted dl-digest">{[e.decisionId, e.runId].filter(Boolean).join(" ")}</p>}
      </Row>
    </dl>
  );
}

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The reason and the signature are on the decision's own record, which the card carries. */
function GateRecord({ entry: e, cardId, decisionId }: { entry: LogEntry; cardId: string; decisionId: string }) {
  const q = useQuery({ queryKey: ["package", cardId], queryFn: () => api.packageView(cardId) });
  if (q.isLoading) return <Row term="Reason"><p className="muted">Reading the decision</p></Row>;
  const d = q.data?.decisions.find((x) => x.id === decisionId);
  if (!d)
    return (
      <Row term="Reason">
        <p>{q.isError ? "The decision's own record could not be read, so its reason and signature are not shown." : `The card holds no decision ${decisionId}, so its reason and signature are not shown.`}</p>
      </Row>
    );
  const signed = d.assertion.signature !== "";
  return (
    <>
      <Row term="Reason">
        <p className="dl-wrote">{d.reason ? <ClippedText text={d.reason} limit={TEXT_CHARS} what="of the reason" /> : "No reason was written."}</p>
      </Row>
      {e.who?.hand === "person" && (
        <Row term="How">
          <p>
            {d.signing_policy
              ? `Pressed, under signing policy version ${d.signing_policy.version}, which asked for no passkey on this step.`
              : signed
                ? "Signed with a passkey."
                : "Pressed. No passkey signature is on the record."}
          </p>
        </Row>
      )}
    </>
  );
}
