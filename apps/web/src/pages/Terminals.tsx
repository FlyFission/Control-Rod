import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type React from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { type TerminalListItem, api, explain } from "../api/client.js";
import { CardTerminal } from "../components/CardTerminal.js";
import { ago } from "../components/card-terminal-model.js";
import { isVisible } from "../lib/live.js";
import "./terminals.css";

/**
 * Terminals: every shell this person has open, one row each. A row whose card has something in the
 * Inbox says "Waiting for you" and comes first; then running ones. A row names its card
 * (or, for a shell with no card, its repository), its folder and how long it has run; Open shows the
 * terminal on a page of its own, End stops it and everything it started. "Open a shell" starts one in a
 * repository of the person's Repo folders. Nothing here types into a shell.
 */
export function Terminals() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["terminals"], queryFn: api.terminals, refetchInterval: () => (isVisible() ? 10_000 : false) });
  const repos = useQuery({ queryKey: ["repos-local"], queryFn: api.localRepos });
  const navigate = useNavigate();
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState("");
  // The Inbox's own items, never the terminal's text, say which card waits. Unread, no row is marked.
  const inbox = useQuery({ queryKey: ["inbox", "terminals"], queryFn: () => api.inbox(), enabled: (q.data ?? []).some((t) => t.kind !== "repo"), refetchInterval: () => (isVisible() ? 10_000 : false) });
  const waitingCards = new Set((inbox.isError ? [] : (inbox.data?.items ?? [])).flatMap((i) => (i.package_id ? [i.package_id] : [])));
  const waits = (t: TerminalListItem) => t.kind !== "repo" && waitingCards.has(t.package_id);
  const list = [...(q.data ?? [])].sort((x, y) => Number(waits(y)) - Number(waits(x)));
  const running = list.filter((t) => t.running).length;
  const end = async (t: TerminalListItem) => {
    setNote("");
    try {
      await api.closeTerminal(t.id);
    } catch (e) {
      setNote(explain(e, "The terminal could not be ended."));
    }
    await qc.invalidateQueries({ queryKey: ["terminals"] });
  };
  return (
    <div className="place terminals-place">
      <header className="place-head">
        <h1>Terminals</h1>
        <p className="muted">
          {q.isPending ? "Loading" : q.isError ? "The terminals could not be read. Control Rod may not be running." : running === 0 ? "No terminal is running. Open one from a card, or open a shell in a repository." : `${running} running.`}
        </p>
        <div className="place-actions">
          {q.isError && (
            <button type="button" className="btn small" onClick={() => void q.refetch()} disabled={q.isFetching}>
              Try again
            </button>
          )}
          <button type="button" className="btn small" aria-expanded={picking} onClick={() => setPicking((v) => !v)}>
            Open a shell
          </button>
        </div>
      </header>
      {picking && (
        <div className="terminal-pick" role="group" aria-label="Open a shell in a repository">
          {repos.isPending ? (
            <p className="small muted">Loading your repositories…</p>
          ) : (repos.data ?? []).length === 0 ? (
            <p className="small muted">
              No repository yet. Add the folder that holds your repositories under <Link to="/setup">Setup</Link>.
            </p>
          ) : (
            <ul className="terminal-pick-list">
              {(repos.data ?? []).map((r) => (
                <li key={r.path}>
                  <button type="button" className="btn ghost small" title={r.path} onClick={() => void navigate({ to: "/terminals/repo", search: { path: r.path } })}>
                    <span>{r.name}</span>
                    <span className="mono muted">{r.folder}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {note && (
        <p className="error small" role="alert">
          {note}
        </p>
      )}
      {list.length > 0 && (
        <ul className="terminal-list" aria-label="Your terminals">
          {list.map((t) => (
            <li key={t.id} className="terminal-row" data-running={t.running ? "" : undefined} data-waiting={waits(t) ? "" : undefined}>
              <span className="terminal-lamp" aria-hidden="true" />
              <span className="terminal-what">
                <span className="terminal-title">{t.title}</span>
                <span className="terminal-folder mono muted" title={t.folder}>
                  {/* A repository's shell is titled by its folder already: say what it is instead. */}
                  {t.kind === "repo" ? "repository shell" : (t.folder.split(/[\\/]/).filter(Boolean).pop() ?? t.folder)}
                </span>
              </span>
              <span className="terminal-state small muted">
                {waits(t) && <strong className="terminal-waiting">Waiting for you. </strong>}
                {t.running ? (t.started_at ? `Running, started ${ago(Date.parse(t.started_at))}` : "Running") : t.exit_code === null ? "Ended" : `Ended, exit ${t.exit_code}`}
              </span>
              <span className="terminal-actions">
                <Link className="btn small" to="/terminals/work" search={{ a: t.package_id }}>
                  Open
                </Link>
                {t.running && (
                  <button type="button" className="btn ghost small" onClick={() => void end(t)}>
                    End
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Sizes a full-window terminal to the room left below its top and above the phone-width bar at the
 * bottom, so no row hides behind the bar or past the window's edge. A fixed guess at the space taken
 * above it was off by the height of the head, which changes with the window's width.
 */
function useRestOfWindow() {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const size = () => {
      const bar = document.querySelector<HTMLElement>(".bottom-bar");
      const barHeight = bar && getComputedStyle(bar).display !== "none" ? bar.getBoundingClientRect().height : 0;
      const term = el.querySelector<HTMLElement>(".terminal-panes") ?? el.querySelector<HTMLElement>(".card-terminal") ?? el;
      const room = window.innerHeight - term.getBoundingClientRect().top - barHeight - 16;
      el.style.setProperty("--terminal-fill", `${Math.max(240, Math.floor(room))}px`);
    };
    size();
    const observer = new ResizeObserver(() => requestAnimationFrame(size));
    observer.observe(document.documentElement);
    // The page itself too: the tabs arriving above the terminals move them down.
    observer.observe(el);
    window.addEventListener("resize", size);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", size);
    };
  }, []);
  return ref;
}

/** Which terminal a key names: a card's (its id) or a repository's shell ("repo:" and its path). */
export function paneProps(key: string): { packageId: string; repo?: string } {
  return key.startsWith("repo:") ? { packageId: key, repo: key.slice("repo:".length) } : { packageId: key };
}

const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

export type SplitDir = "side" | "stack";

/**
 * The full window: tabs for every running terminal along the top, and one terminal below, or two side
 * by side or stacked. A tab shows its terminal in the pane that last had the keyboard (the other pane's
 * terminal swaps over rather than showing twice). Tabs, the split and its direction live in the address
 * (`/terminals/work?a=&b=&dir=`), so a reload or a shared link opens the same layout.
 */
export function TerminalWorkspace({ a, b, dir = "side", back }: { a: string; b?: string | undefined; dir?: SplitDir; back: React.ReactNode }) {
  const navigate = useNavigate();
  const fill = useRestOfWindow();
  const q = useQuery({ queryKey: ["terminals"], queryFn: api.terminals, refetchInterval: () => (isVisible() ? 10_000 : false) });
  const [focused, setFocused] = useState<"a" | "b">("a");
  const running = (q.data ?? []).filter((t) => t.running);
  const label = (key: string) => {
    const t = (q.data ?? []).find((x) => x.package_id === key);
    return t?.title ?? (key.startsWith("repo:") ? baseName(key) : "Card");
  };
  // Every running terminal, and the ones on screen even if they have ended.
  const keys = [...new Set([...running.map((t) => t.package_id), a, ...(b ? [b] : [])])].filter(Boolean);
  const go = (next: { a: string; b?: string | undefined; dir?: SplitDir }) =>
    void navigate({
      to: "/terminals/work",
      search: { a: next.a, ...(next.b ? { b: next.b } : {}), ...((next.dir ?? dir) === "stack" && next.b ? { dir: "stack" as const } : {}) },
    });
  const show = (key: string) => {
    if (!b) return go({ a: key });
    if (focused === "a") return key === b ? go({ a: b, b: a }) : go({ a: key, b });
    return key === a ? go({ a: b, b: a }) : go({ a, b: key });
  };
  const other = keys.find((k) => k !== a);
  const tabs = useRef<HTMLDivElement | null>(null);
  // Left and right move between the tabs, as in any tab list; the shells keep every other key.
  const onTabKey = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    const all = [...(tabs.current?.querySelectorAll<HTMLButtonElement>("[role=tab]") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (at + (e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length;
    all[to]?.focus();
    e.preventDefault();
  };
  return (
    <div className="place terminal-page" ref={fill}>
      <header className="terminal-page-head">
        {back}
        <span className="terminal-split-actions">
          {b ? (
            <>
              <button type="button" className="btn ghost small" aria-pressed={dir === "stack"} onClick={() => go({ a, b, dir: dir === "side" ? "stack" : "side" })} title={dir === "side" ? "Put the two terminals one above the other" : "Put the two terminals side by side"}>
                {dir === "side" ? "Stack" : "Side by side"}
              </button>
              <button type="button" className="btn ghost small" onClick={() => go({ a: focused === "a" ? a : b })} title="Keep only the terminal you last typed in">
                One terminal
              </button>
            </>
          ) : (
            <button type="button" className="btn ghost small" disabled={!other} onClick={() => other && go({ a, b: other })} title={other ? "Show a second terminal beside this one" : "Open another terminal first (Terminals, Open a shell)"}>
              Split
            </button>
          )}
        </span>
      </header>
      {keys.length > 1 && (
        <div className="terminal-tabs" role="tablist" aria-label="Your terminals" ref={tabs} onKeyDown={onTabKey}>
          {keys.map((k) => {
            const pane = k === a ? (b ? "1" : "") : k === b ? "2" : "";
            const isRunning = running.some((t) => t.package_id === k);
            return (
              <button
                key={k}
                type="button"
                role="tab"
                className="terminal-tab"
                aria-selected={k === a || k === b}
                tabIndex={k === (focused === "b" && b ? b : a) ? 0 : -1}
                data-running={isRunning ? "" : undefined}
                title={k.startsWith("repo:") ? k.slice("repo:".length) : label(k)}
                onClick={() => show(k)}
              >
                <span className="terminal-lamp" aria-hidden="true" />
                <span className="terminal-tab-name">{label(k)}</span>
                {pane && <span className="terminal-tab-pane" aria-label={`pane ${pane}`}>{pane}</span>}
              </button>
            );
          })}
        </div>
      )}
      <div className="terminal-panes" data-dir={b ? dir : undefined}>
        {[a, ...(b ? [b] : [])].map((k, i) => (
          <div key={k} className="terminal-pane" data-focused={b && (i === 0 ? "a" : "b") === focused ? "" : undefined} onFocusCapture={() => setFocused(i === 0 ? "a" : "b")}>
            <CardTerminal key={k} {...paneProps(k)} page />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A card's terminal on a page of its own: the whole window for the shell, with the way back to the card. */
export function TerminalPage({ id }: { id: string }) {
  const view = useQuery({ queryKey: ["package", id], queryFn: () => api.packageView(id) });
  return (
    <TerminalWorkspace
      a={id}
      back={
        <span className="terminal-back">
          <Link to="/packages/$id" params={{ id }} className="btn ghost small">
            <span aria-hidden="true">←</span> {view.data?.package.title ?? "The card"}
          </Link>
          <Link to="/terminals" className="btn ghost small">
            All terminals
          </Link>
        </span>
      }
    />
  );
}

const allTerminals = (
  <Link to="/terminals" className="btn ghost small">
    <span aria-hidden="true">←</span> All terminals
  </Link>
);

/** A repository's shell with no card, on a page of its own. */
export function RepoTerminalPage({ path }: { path: string }) {
  if (!path) return <p className="small muted">No repository was named.</p>;
  return <TerminalWorkspace a={`repo:${path}`} back={allTerminals} />;
}

/** The full window from its address: tabs, and one or two terminals (TerminalWorkspace). */
export function TerminalWorkPage({ a, b, dir }: { a: string; b: string; dir: SplitDir }) {
  if (!a) return <p className="small muted">No terminal was named.</p>;
  return <TerminalWorkspace a={a} b={b && b !== a ? b : undefined} dir={dir} back={allTerminals} />;
}
