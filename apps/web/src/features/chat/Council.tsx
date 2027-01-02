import { Answer, CopyAnswer } from "./Transcript.js";
import { running } from "./session.js";
import type { Turn } from "./client.js";

type Reply = NonNullable<Turn["replies"]>[number];
type Steps = Record<string, string> | undefined;
function state(r: Reply, live: boolean, steps: Steps) {
  if (r.state === "answered") return "";
  if (r.state === "failed") return r.reason || "Did not finish.";
  return live ? (r.text ? "Writing" : steps?.[r.seat] ?? "Thinking") : "Stopped";
}

/** Each assistant's own answer, whole and side by side. */
export function SeatAnswers({ turn, steps, openPlace }: { turn: Turn; steps?: Steps; openPlace?: ((path: string, line: number) => void) | undefined }) {
  const live = running(turn);
  if (!turn.replies?.length) return null;
  return <section className="chat-seats" aria-label="Each answer">
    {turn.replies.map(r => <article key={r.seat} aria-label={r.name} data-state={r.state}>
      <header><h3>{r.name}</h3><span role="status">{state(r, live, steps)}</span></header>
      {r.text && <div className="chat-seat-text" tabIndex={0} role="region" aria-label={r.name + "'s answer"}><Answer text={r.text} openPlace={openPlace} /></div>}
      {r.challenge && <details><summary>After reading the others</summary><Answer text={r.challenge} openPlace={openPlace} /></details>}
      {r.text && !live && <CopyAnswer text={r.text} />}
    </article>)}
  </section>;
}

/** What each research track found, folded under the report. */
export function ResearchNotes({ turn, steps }: { turn: Turn; steps?: Steps }) {
  const live = running(turn);
  if (!turn.replies?.length) return null;
  return <section className="chat-notes" aria-label="Research notes">
    {turn.replies.map(r => <details key={r.seat}>
      <summary>{r.name}<span role="status">{state(r, live, steps) || "Done"}</span></summary>
      {r.text ? <Answer text={r.text} /> : <p>{state(r, live, steps)}</p>}
    </details>)}
  </section>;
}

/** Google hands out its own forwarding addresses, which say nothing about where they lead. */
function site(url: string) {
  const host = new URL(url).hostname.replace(/^www\./, "");
  return host === "vertexaisearch.cloud.google.com" ? "through Google Search" : host;
}

export function Links({ links }: { links: Turn["links"] }) {
  if (!links?.length) return null;
  // Google's forwarding addresses stay linked in the text. In this list they would only bury the named pages.
  const named = links.filter(l => !site(l.url).startsWith("through"));
  const shown = named.length ? named : links;
  const more = links.length - shown.length;
  return <details className="chat-links">
    <summary>{shown.length} {shown.length === 1 ? "web page" : "web pages"}{more ? `, and ${more} found through Google Search` : ""}</summary>
    <ol>{shown.map(l => <li key={l.url}><a href={l.url} target="_blank" rel="noopener noreferrer nofollow">{l.title}</a> <small>{site(l.url)}</small></li>)}</ol>
  </details>;
}
