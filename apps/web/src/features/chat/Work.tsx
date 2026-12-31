import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { explain } from "../../api/client.js";
import { useLineTokens } from "../../components/FolderFileView.js";
import { codeLang } from "../../lib/format.js";
import { usePopover } from "../../lib/popover.js";
import { chat, type WorkStatus } from "./client.js";
import type { About } from "./session.js";

/** Chooses what the assistants may look into: the person's work, or one repository. */
export function LookInto({ about, choose }: { about: About | null; choose: (next: About | null) => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  usePopover(menu);
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState("");
  const list = useQuery({ queryKey: ["chat", "places"], queryFn: chat.places, enabled: opened, retry: false });
  const places = list.data?.places ?? [];
  const shown = places.filter(p => p.name.toLowerCase().includes(query.trim().toLowerCase()));
  function pick(next: About | null) {
    if (menu.current) menu.current.open = false;
    setQuery("");
    choose(next);
  }
  return <details ref={menu} className="chat-menu" onToggle={e => { if (e.currentTarget.open) setOpened(true); }}>
    <summary role="button" aria-label={"Look into · " + (about?.name ?? "nothing picked")} title="Let the assistant read your work or a repository">
      <span>{about?.name ?? "Look into"}</span><span aria-hidden="true">▾</span>
    </summary>
    <div className="chat-popup" role="group" aria-label="Look into">
      <p>The assistants you ask can read what you pick. They read only. Files that usually hold passwords or keys are left out.</p>
      {places.length > 8 && <input type="search" aria-label="Find a repository" placeholder="Find a repository" value={query} onChange={e => setQuery(e.target.value)} />}
      {list.isPending ? <p role="status">Looking for repositories…</p> : list.isError ? <p role="alert">{explain(list.error, "Could not list your repositories.")}</p> :
        shown.map(p => <button type="button" className="chat-row" key={p.id} aria-pressed={about?.id === p.id} onClick={() => pick({ id: p.id, name: p.name })}>
          <strong>{p.name}</strong>{p.kind === "work" ? "Cards, agent runs and pull requests" : "Code, history, pull requests and issues"}</button>)}
      {list.data && places.length < 2 && <p>Add the folder that holds your repositories under Repo folders in Setup.</p>}
      {about && <button type="button" className="link" onClick={() => pick(null)}>Look into nothing</button>}
    </div>
  </details>;
}

const when = (at: string) => new Date(at).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
function Items({ title, items, empty }: { title: string; items: WorkStatus["needsYou"]; empty: string }) {
  return <section aria-label={title}><h3>{title}{items.length ? " · " + items.length : ""}</h3>
    {items.length ? <ul>{items.map((i, n) => <li key={i.run ?? i.card ?? n}>
      {i.card ? <Link to="/packages/$id" params={{ id: i.card }}>{i.title}</Link> : <strong>{i.title}</strong>}
      <p>{i.detail}{i.at && <small> · {when(i.at)}</small>}</p>
    </li>)}</ul> : <p>{empty}</p>}
  </section>;
}

/** What needs the person, what is running and what is done, straight from the records. */
export function Status({ ask }: { ask: () => void }) {
  const status = useQuery({ queryKey: ["chat", "status"], queryFn: chat.status, retry: false, staleTime: 0, gcTime: 0, refetchInterval: 60_000 });
  const s = status.data;
  if (!s || status.isError) return status.isError ? <p role="alert">{explain(status.error, "Could not read the status.")} <button className="link" onClick={() => void status.refetch()}>Retry</button></p> : <p role="status">Reading…</p>;
  return <div className="chat-status">
    <Items title="Needs you" items={s.needsYou} empty="Nothing is waiting on you." />
    {s.running.length >= 200 && <p><small>Showing the first 200 queued or running jobs.</small></p>}
    <Items title="Running" items={s.running} empty="No agent is running." />
    <section aria-label="Open pull requests"><h3>Open pull requests{s.pulls.length ? " · " + s.pulls.length : ""}</h3>
      <p><small>Up to 8 recent repositories, 20 requests each. Repositories without a readable GitHub origin are skipped.</small></p>
      {s.pulls.length ? <><ul>{s.pulls.map(p => <li key={p.url}>
        <a href={p.url} target="_blank" rel="noopener noreferrer">{p.title}</a>
        <p>{p.repo} #{p.number} · {p.checks === "none" ? "no checks" : "checks " + p.checks}{p.draft && " · draft"}{p.review === "CHANGES_REQUESTED" && " · changes requested"}</p>
      </li>)}</ul><p><small>From {s.read.join(", ")}.</small></p></> : !!s.read.length && <p>None in {s.read.join(", ")}.</p>}
      {!s.read.length && <p>No pull request list was read.</p>}
      {!!s.unread.length && <p>Could not read pull requests for {s.unread.join(", ")}.</p>}
    </section>
    {s.finished.length >= 40 && <p><small>Showing the latest 40 finished runs.</small></p>}
    <Items title="Finished in the last day" items={s.finished} empty="Nothing finished in the last day." />
    <p><button className="btn" onClick={ask}>Ask about this</button> <small>As of {when(s.readAt)}</small></p>
  </div>;
}

/** The lines behind a place in an answer, at the version the assistants read. */
export function CodePage({ turn, path, line }: { turn: string; path: string; line: number }) {
  const page = useQuery({ queryKey: ["chat", "page", turn, path, line], queryFn: () => chat.page(turn, path, line), retry: false, staleTime: Infinity, gcTime: 60_000 });
  const p = page.data;
  const tokens = useLineTokens(p?.lines, codeLang(path), p?.lines.join("\n").length ?? 0);
  const target = useRef<HTMLLIElement>(null);
  useEffect(() => { target.current?.scrollIntoView?.({ block: "center" }); }, [p]);
  if (!p) return page.isError ? <p role="alert">{explain(page.error, "Could not open this file.")}</p> : <p role="status">Opening {path}…</p>;
  return <div className="folder-file">
    <p><strong>{p.path}</strong><br /><small>Commit {p.commit.slice(0, 8)} · lines {p.from} to {p.to} of {p.total}{line > p.total && ". Line " + line + " is past the end of this file"}</small></p>
    <ol className="folder-file-lines mono" aria-label={p.path + ", line " + line + " marked"}>
      {p.lines.map((text, i) => {
        const here = p.from + i === line;
        return <li key={i} value={p.from + i} ref={here ? target : undefined} data-target={here || undefined} aria-current={here ? "location" : undefined}>
          {tokens?.[i]?.map((t, j) => <span key={j} style={{ color: t.color }}>{t.content}</span>) ?? (text || " ")}</li>;
      })}
    </ol>
  </div>;
}
