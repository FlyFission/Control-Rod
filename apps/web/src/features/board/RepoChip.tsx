import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import type { LocalRepo } from "../../api/types.js";

/** Said beside a repository whose Repo folder cannot be read right now (an unplugged drive, a moved folder). */
export const UNAVAILABLE_REASON = "Its folder is not available right now. Check that the drive is connected.";

interface RepoChipProps {
  repos: readonly LocalRepo[];
  /** The chosen repository's real path, or null when none is chosen. */
  value: string | null;
  onChange: (repo: LocalRepo) => void;
  disabled?: boolean;
  title?: string | undefined;
}

/**
 * The repository chip on the left of the prompt: a button naming the repository, and under it a
 * searchable list. Keyboard: Enter or Space opens it, typing filters, Up and Down move, Enter picks,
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
    return q ? repos.filter((r) => r.name.toLowerCase().includes(q)) : [...repos];
  }, [repos, query]);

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

  return (
    <div className="bd-chip" ref={root}>
      <button
        ref={chip}
        type="button"
        className="bd-chip-btn"
        aria-label={current ? `Repository: ${current.name}. Change` : "Choose a repository (none chosen yet)"}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        title={title}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="bd-chip-name">{current ? current.name : "Choose a repository"}</span>
        <span aria-hidden="true" className="bd-chip-caret">▾</span>
      </button>
      {open && (
        <div className="bd-chip-pop">
          <input
            ref={search}
            type="text"
            role="combobox"
            className="bd-chip-search"
            aria-label="Search repositories"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
            placeholder="Search repositories"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {repos.length === 0 ? (
            <p className="bd-chip-empty small muted">No repositories found. Add a folder that holds them under Repo folders in Setup.</p>
          ) : shown.length === 0 ? (
            <p className="bd-chip-empty small muted">No repository matches that.</p>
          ) : (
            <ul id={listId} role="listbox" aria-label="Repositories" className="bd-chip-list">
              {shown.map((r, i) => (
                <li
                  key={r.path}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={r.path === value}
                  aria-disabled={r.available ? undefined : true}
                  data-active={i === active ? "true" : undefined}
                  className="bd-chip-opt"
                  onMouseEnter={() => r.available && setActive(i)}
                  onClick={() => pick(r)}
                >
                  <span className="bd-chip-opt-name">{r.name}</span>
                  {r.available ? <span className="bd-chip-opt-meta small muted">{r.project_name ? "" : "no project yet"}</span> : <span className="bd-chip-opt-meta small">{UNAVAILABLE_REASON}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
