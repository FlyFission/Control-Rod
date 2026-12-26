import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { GithubRepoList, LocalRepo } from "../../api/types.js";

/** Said beside a repository whose Repo folder cannot be read right now (an unplugged drive, a moved folder). */
export const UNAVAILABLE_REASON = "Its folder is not available right now. Check that the drive is connected.";

/** Said once under the heading: what picking a repository means. */
export const PICKER_LINE = "Each task works in its own copy, so your files are not touched until you accept the work.";
/** Said once over the repositories with no project: what happens if one is picked. */
export const NOT_SET_UP_LINE = "Your first task in one of these sets it up. It takes one press.";
/** Said once over the GitHub repositories that are not on this computer yet. */
export function githubLine(folder: string | undefined): string {
  return folder ? `Picking one copies it into ${folder}. Nothing else to set up.` : "Picking one copies it onto this computer. Nothing else to set up.";
}

/** One row of the list: a repository on this computer, or one on GitHub that is not here yet. */
type Row = { kind: "local"; repo: LocalRepo; key: string } | { kind: "github"; name: string; key: string };

/** "control-rod", "Control Rod" and "Control_ROD" are the same name to a person. */
function sameName(a: string, b: string): boolean {
  const k = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
  return k(a) === k(b);
}

interface RepoChipProps {
  repos: readonly LocalRepo[];
  /** The chosen repository's real path, or null when none is chosen. */
  value: string | null;
  onChange: (repo: LocalRepo) => void;
  disabled?: boolean;
  title?: string | undefined;
  /** The person's GitHub repositories not on this computer yet; left out where GitHub is not offered. */
  github?: GithubRepoList | undefined;
  /** Picks a GitHub repository: the caller gets it onto this computer, then picks it. */
  onPickGithub?: (nameWithOwner: string) => void;
}

/**
 * The repository chip on the left of the prompt: a button naming the repository new tasks run in,
 * and under it a searchable list that says what it is for, which repositories already have a project
 * (set up) and which do not (the first task sets one up), and where the list comes from.
 * Keyboard: Enter or Space opens it, typing filters, Up and Down move, Enter picks,
 * Escape closes and gives the focus back to the chip. A repository in an unavailable folder is listed
 * greyed, with the reason, and cannot be picked.
 */
export function RepoChip({ repos, value, onChange, disabled, title, github, onPickGithub }: RepoChipProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const chip = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const current = repos.find((r) => r.path === value);

  const shown: Row[] = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hit = q ? repos.filter((r) => r.name.toLowerCase().includes(q) || (r.project_name ?? "").toLowerCase().includes(q)) : [...repos];
    // Repositories with a project first, then the rest, each in the server's order (recent first),
    // then GitHub repositories not on this computer yet.
    const remote = onPickGithub ? (github?.repos ?? []).filter((g) => !q || g.name_with_owner.toLowerCase().includes(q)) : [];
    return [
      ...hit.filter((r) => r.project_id).map((r) => ({ kind: "local" as const, repo: r, key: r.path })),
      ...hit.filter((r) => !r.project_id).map((r) => ({ kind: "local" as const, repo: r, key: r.path })),
      ...remote.map((g) => ({ kind: "github" as const, name: g.name_with_owner, key: `github:${g.name_with_owner}` })),
    ];
  }, [repos, query, github, onPickGithub]);
  const pickable = (r: Row | undefined) => r !== undefined && (r.kind === "github" || r.repo.available);
  const readyCount = shown.filter((r) => r.kind === "local" && r.repo.project_id).length;
  const localCount = shown.filter((r) => r.kind === "local").length;
  const githubCount = shown.length - localCount;
  const folders = useMemo(() => [...new Set(repos.map((r) => r.folder))], [repos]);

  // The first repository that can be picked is the one Enter takes.
  useEffect(() => {
    const first = shown.findIndex((r) => pickable(r));
    setActive(first < 0 ? 0 : first);
  }, [shown]);

  useEffect(() => {
    if (open) search.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  function close(refocus: boolean) {
    setOpen(false);
    setQuery("");
    if (refocus) chip.current?.focus();
  }

  function pick(row: Row | undefined) {
    if (!row || !pickable(row)) return;
    if (row.kind === "github") onPickGithub?.(row.name);
    else onChange(row.repo);
    close(true);
  }

  function move(step: 1 | -1) {
    if (shown.length === 0) return;
    let i = active;
    for (let n = 0; n < shown.length; n++) {
      i = (i + step + shown.length) % shown.length;
      if (pickable(shown[i])) {
        setActive(i);
        return;
      }
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(shown[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  function option(row: Row, i: number) {
    if (row.kind === "github") {
      return (
        <div
          key={row.key}
          id={`${listId}-${i}`}
          role="option"
          aria-selected={false}
          data-active={i === active ? "true" : undefined}
          className="bd-chip-opt"
          onMouseEnter={() => setActive(i)}
          onClick={() => pick(row)}
        >
          <span className="bd-chip-opt-row">
            <span className="bd-chip-opt-name">{row.name}</span>
          </span>
        </div>
      );
    }
    const r = row.repo;
    const picked = r.path === value;
    // The project's name only when it says something the repository's name does not.
    const sub = !r.available ? UNAVAILABLE_REASON : r.project_name && !sameName(r.project_name, r.name) ? `Project: ${r.project_name}` : "";
    return (
      <div
        key={row.key}
        id={`${listId}-${i}`}
        role="option"
        aria-selected={picked}
        aria-disabled={r.available ? undefined : true}
        data-active={i === active ? "true" : undefined}
        className="bd-chip-opt"
        onMouseEnter={() => r.available && setActive(i)}
        onClick={() => pick(row)}
      >
        <span className="bd-chip-opt-row">
          <span className="bd-chip-opt-name">{r.name}</span>
          {r.kind === "folder" && <span className="bd-chip-opt-kind small muted">Folder</span>}
          {picked && <span className="bd-chip-opt-now small">✓ Now</span>}
        </span>
        {sub && <span className={r.available ? "bd-chip-opt-meta small muted" : "bd-chip-opt-meta small"}>{sub}</span>}
      </div>
    );
  }

  return (
    <div className="bd-chip" ref={root}>
      <button
        ref={chip}
        type="button"
        className="bd-chip-btn"
        aria-label={current ? `Repo ${current.name}. Change where new tasks run` : "Choose a repository (none chosen yet)"}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        title={title ?? (current ? `New tasks run in ${current.name}. Press to change.` : "Pick where new tasks run.")}
        onClick={() => setOpen((o) => !o)}
      >
        {current && <span className="bd-chip-label">Repo</span>}
        <span className="bd-chip-name">{current ? current.name : "Choose a repository"}</span>
        <span aria-hidden="true" className="bd-chip-caret">▾</span>
      </button>
      {open && (
        <div className="bd-chip-pop">
          <p className="bd-chip-head">
            <strong className="small">Where new tasks run</strong>
            <span className="small muted">{PICKER_LINE}</span>
          </p>
          <input
            ref={search}
            type="text"
            role="combobox"
            className="bd-chip-search"
            aria-label="Search repositories"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
            placeholder="Find a repository"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {repos.length === 0 && githubCount === 0 && !query ? (
            <p className="bd-chip-empty small muted">No repositories found. Add a folder that holds them under Repo folders in Setup.</p>
          ) : shown.length === 0 ? (
            <p className="bd-chip-empty small muted">No repository matches that.</p>
          ) : (
            <div id={listId} role="listbox" aria-label="Repositories" className="bd-chip-list">
              {readyCount > 0 && (
                <div role="group" aria-labelledby={`${listId}-ready`}>
                  {/* With no second group there is nothing to tell apart, so the heading stays for screen readers only. */}
                  <p id={`${listId}-ready`} className={readyCount === shown.length ? "sr-only" : "bd-chip-group small muted"}>Set up</p>
                  {shown.slice(0, readyCount).map((r, i) => option(r, i))}
                </div>
              )}
              {readyCount < localCount && (
                <div role="group" aria-labelledby={`${listId}-new`} aria-describedby={`${listId}-new-line`}>
                  <p id={`${listId}-new`} className="bd-chip-group small muted">Not set up yet</p>
                  <p id={`${listId}-new-line`} className="bd-chip-group-line small muted">{NOT_SET_UP_LINE}</p>
                  {shown.slice(readyCount, localCount).map((r, j) => option(r, readyCount + j))}
                </div>
              )}
              {githubCount > 0 && (
                <div role="group" aria-labelledby={`${listId}-gh`} aria-describedby={`${listId}-gh-line`}>
                  <p id={`${listId}-gh`} className="bd-chip-group small muted">On GitHub</p>
                  <p id={`${listId}-gh-line`} className="bd-chip-group-line small muted">{githubLine(github?.folder)}</p>
                  {shown.slice(localCount).map((r, j) => option(r, localCount + j))}
                </div>
              )}
            </div>
          )}
          {onPickGithub && github?.error && <p className="bd-chip-foot small muted">{github.error}</p>}
          {folders.length > 0 && (
            <p className="bd-chip-foot small muted">
              {folders.length === 1 ? `From your Repo folder ${folders[0]}. ` : `From your ${folders.length} Repo folders. `}
              <Link to="/setup" hash="repo-folders" onClick={() => close(false)}>Change in Setup</Link>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
