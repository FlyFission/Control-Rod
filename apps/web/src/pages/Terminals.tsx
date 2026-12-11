import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";
import { type TerminalListItem, api, explain } from "../api/client.js";
import { CardTerminal } from "../components/CardTerminal.js";
import { ago } from "../components/card-terminal-model.js";
import { isVisible } from "../lib/live.js";
import "./terminals.css";

/**
 * Terminals: every shell this person has open, one row each, running ones first. A row names its card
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
  const list = q.data ?? [];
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
            <li key={t.id} className="terminal-row" data-running={t.running ? "" : undefined}>
              <span className="terminal-lamp" aria-hidden="true" />
              <span className="terminal-what">
                <span className="terminal-title">{t.title}</span>
                <span className="terminal-folder mono muted" title={t.folder}>
                  {/* A repository's shell is titled by its folder already: say what it is instead. */}
                  {t.kind === "repo" ? "repository shell" : (t.folder.split(/[\\/]/).filter(Boolean).pop() ?? t.folder)}
                </span>
              </span>
              <span className="terminal-state small muted">
                {t.running ? (t.started_at ? `Running, started ${ago(Date.parse(t.started_at))}` : "Running") : t.exit_code === null ? "Ended" : `Ended, exit ${t.exit_code}`}
              </span>
              <span className="terminal-actions">
                {t.kind === "repo" ? (
                  <Link className="btn small" to="/terminals/repo" search={{ path: t.folder }}>
                    Open
                  </Link>
                ) : (
                  <Link className="btn small" to="/packages/$id/terminal" params={{ id: t.package_id }}>
                    Open
                  </Link>
                )}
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
      const term = el.querySelector<HTMLElement>(".card-terminal") ?? el;
      const room = window.innerHeight - term.getBoundingClientRect().top - barHeight - 16;
      el.style.setProperty("--terminal-fill", `${Math.max(240, Math.floor(room))}px`);
    };
    size();
    const observer = new ResizeObserver(() => requestAnimationFrame(size));
    observer.observe(document.documentElement);
    window.addEventListener("resize", size);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", size);
    };
  }, []);
  return ref;
}

/** A card's terminal on a page of its own: the whole window for the shell, with the way back to the card. */
export function TerminalPage({ id }: { id: string }) {
  const view = useQuery({ queryKey: ["package", id], queryFn: () => api.packageView(id) });
  const fill = useRestOfWindow();
  return (
    <div className="place terminal-page" ref={fill}>
      <header className="terminal-page-head">
        <Link to="/packages/$id" params={{ id }} className="btn ghost small">
          <span aria-hidden="true">←</span> {view.data?.package.title ?? "The card"}
        </Link>
        <Link to="/terminals" className="btn ghost small">
          All terminals
        </Link>
      </header>
      <CardTerminal packageId={id} page />
    </div>
  );
}

/** A repository's shell with no card, on a page of its own. */
export function RepoTerminalPage({ path }: { path: string }) {
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  const fill = useRestOfWindow();
  return (
    <div className="place terminal-page" ref={fill}>
      <header className="terminal-page-head">
        <Link to="/terminals" className="btn ghost small">
          <span aria-hidden="true">←</span> All terminals
        </Link>
        <span className="small muted mono" title={path}>
          {name}
        </span>
      </header>
      {path ? <CardTerminal key={path} packageId={`repo:${path}`} repo={path} page /> : <p className="small muted">No repository was named.</p>}
    </div>
  );
}
