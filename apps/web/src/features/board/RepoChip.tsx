import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { LocalRepo } from "../../api/types.js";

/** Said beside a repository whose Repo folder cannot be read right now (an unplugged drive, a moved folder). */
export const UNAVAILABLE_REASON = "Its folder is not available right now. Check that the drive is connected.";

/** Said once under the heading: what picking a repository means. */
export const PICKER_LINE = "Each task works in its own copy, so your files are not touched.";
/** Said once over the repositories with no project: what happens if one is picked. */
export const NOT_SET_UP_LINE = "Your first task in one of these sets it up. It takes one press.";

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
}

/**
 * The repository chip on the left of the prompt: a button naming the repository new tasks run in,
 * and under it a searchable list that says what it is for, which repositories already have a project
 * (set up) and which do not (the first task sets one up), and where the list comes from.
 * Keyboard: Enter or Space opens it, typing filters, Up and Down move, Enter picks,
 * Escape closes and gives the focus back to the chip. A repository in an unavailable folder is listed
 * greyed, with the reason, and cannot be picked.
 */
export function RepoChip({ repos, value, onChange, disabled, title }: RepoChipProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const chip = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();
  const current = repos.find((r) => r.path === value);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const hit = q ? repos.filter((r) => r.name.toLowerCase().includes(q) || (r.project_name ?? "").toLowerCase().includes(q)) : [...repos];
    // Repositories with a project first, then the rest, each in the server's order (recent first).
    return [...hit.filter((r) => r.project_id), ...hit.filter((r) => !r.project_id)];
  }, [repos, query]);
  const readyCount = shown.filter((r) => r.project_id).length;
  const folders = useMemo(() => [...new Set(repos.map((r) => r.folder))], [repos]);

  // The first repository that can be picked is the one Enter takes.
  useEffect(() => {
    const first = shown.findIndex((r) => r.available);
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

  function pick(repo: LocalRepo | undefined) {
    if (!repo || !repo.available) return;
    onChange(repo);
    close(true);
  }

  function move(step: 1 | -1) {
    if (shown.length === 0) return;
    let i = active;
    for (let n = 0; n < shown.length; n++) {
      i = (i + step + shown.length) % shown.length;
      if (shown[i]!.available) {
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

  function option(r: LocalRepo, i: number) {
    const picked = r.path === value;
    // The project's name only when it says something the repository's name does not.
    const sub = !r.available ? UNAVAILABLE_REASON : r.project_name && !sameName(r.project_name, r.name) ? `Project: ${r.project_name}` : "";
    return (
      <div
        key={r.path}
        id={`${listId}-${i}`}
        role="option"
        aria-selected={picked}
        aria-disabled={r.available ? undefined : true}
        data-active={i === active ? "true" : undefined}
        className="bd-chip-opt"
        onMouseEnter={() => r.available && setActive(i)}
        onClick={() => pick(r)}
      >
        <span className="bd-chip-opt-row">
          <span className="bd-chip-opt-name">{r.name}</span>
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
          {repos.length === 0 ? (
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
              {readyCount < shown.length && (
                <div role="group" aria-labelledby={`${listId}-new`} aria-describedby={`${listId}-new-line`}>
                  <p id={`${listId}-new`} className="bd-chip-group small muted">Not set up yet</p>
                  <p id={`${listId}-new-line`} className="bd-chip-group-line small muted">{NOT_SET_UP_LINE}</p>
                  {shown.slice(readyCount).map((r, j) => option(r, readyCount + j))}
                </div>
              )}
            </div>
          )}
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
