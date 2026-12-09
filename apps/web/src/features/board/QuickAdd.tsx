import { type ClipboardEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useActionLock } from "../../lib/scramLock.js";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { OPEN_MODAL, singleKeysOn } from "../../lib/singleKeys.js";
import { ApiError, api, explain } from "../../api/client.js";
import { CAPTURE_LIMIT } from "../../components/CaptureBox.js";
import { useMode } from "../../lib/mode.js";
import { useActiveProject } from "../../lib/projects.js";
import { LOCAL_ONLY, defaultLaneFor, laneLabel } from "../../components/LanePicker.js";
import { cardBranchName } from "../../lib/branch.js";
import type { WorkspaceProject } from "../../api/types.js";

/**
 * How a quick-added card goes in. In a project, it takes the project's lane (the person chose it
 * when they made the project, and the field says so), and in a project bound to a repository each
 * card gets its own worktree and branch, so accepted work can go out as a draft pull request with no
 * further steps. Worktree is the only strategy a run can be bound to, so a project saved with another
 * one prepares a worktree too. Outside a project it takes the standard lane
 * (Internal). The server keeps it at or above its project's lane and classifies only for a sender
 * with lane authority (M-0).
 */
export async function quickCapture(text: string, title: string, project: WorkspaceProject | null): Promise<string | undefined> {
  const lane = defaultLaneFor(project);
  if (!project) {
    return (await api.capture({ text, source: "web", lane }))?.id;
  }
  let checkout: { repo: string; local_path: string; branch: string; workspace_root?: string } | undefined;
  if (project.repo) {
    const root = project.workspaceRoot || (await api.repos()).workspace_root;
    const made = await api.materializeRepo({
      repo: project.repo,
      branch: cardBranchName(title),
      strategy: "worktree",
      mode: project.mode === "capital-projects" ? "capital-projects" : "software",
      ...(root ? { workspace_root: root } : {}),
    });
    checkout = { repo: project.repo, local_path: made.local_path, branch: made.branch, ...(root ? { workspace_root: root } : {}) };
    try {
      return (await api.capture({ text, source: "web", lane, checkout }))?.id;
    } catch (e) {
      // Only a clear refusal means nothing owns the worktree just made for it; after a lost reply or a
      // server error the capture may have been saved, so the worktree stays.
      const refused = e instanceof ApiError && e.status >= 400 && e.status < 500;
      if (refused && made.repo_path) await api.removeRepo({ worktree_path: made.local_path, repo_path: made.repo_path, ...(root ? { workspace_root: root } : {}) }).catch(() => undefined);
      throw e;
    }
  }
  return (await api.capture({ text, source: "web", lane }))?.id;
}

/** The lines of a paste, one card each: trimmed, empty lines dropped. */
export function splitPaste(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
}

/** Whether a key press landed in something that takes typing, so a single-letter shortcut must not fire. */
export function inTypingContext(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/**
 * Quick add at the top of Ready (spec 6.3): "+ Quick add" or the `c` key opens an inline title field.
 * Enter posts one capture and leaves a fresh, focused field for the next; Escape closes; a typed draft
 * survives losing focus. Pasting several lines offers one card per line. Each card takes the active
 * project's default data lane (Internal when no project is active), so adding a card is one step; a
 * card's lane can still be raised from its drawer. The disclosure gate (M-0) is unchanged: the server
 * classifies only for a sender with lane authority, and anyone else's card waits unclassified.
 */
export function QuickAdd({ onEditSent }: { onEditSent?: (cardId: string) => void } = {}) {
  const scramLock = useActionLock();
  const lockedRef = useRef(scramLock.locked);
  lockedRef.current = scramLock.locked;
  const qc = useQueryClient();
  const mode = useMode();
  const activeProject = useActiveProject();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [many, setMany] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The card the last single add made, so a typo is one press from the editor.
  const [sentId, setSentId] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  // Set by close(): the opener is not in the tree while the field is open, so it is focused after the swap.
  const returnFocus = useRef(false);
  // Set by onSuccess/onError: the input is disabled while pending, so focus runs once React clears disabled.
  const refocusInput = useRef(false);
  const batchProgress = useRef<{ titles: string[]; sent: number }>({ titles: [], sent: 0 });

  useEffect(() => {
    if (open) input.current?.focus();
    else if (returnFocus.current) {
      returnFocus.current = false;
      opener.current?.focus();
    }
  }, [open]);

  // `c` anywhere on the board, outside a field and with no modifier, opens the field.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== "c" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (!singleKeysOn()) return;
      if (inTypingContext(e.target)) return;
      if (document.querySelector(OPEN_MODAL)) return;
      if (lockedRef.current) return;
      e.preventDefault();
      setOpen(true);
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const lane = defaultLaneFor(activeProject);
  const capturePrefix = `[mode:${mode}]${
    activeProject
      ? ` [project-id:${activeProject.id}]${activeProject.repo ? ` [repo:${activeProject.repo}]` : ""}`
      : ""
  }\n\n`;

  const send = useMutation({
    mutationFn: async (titles: string[]) => {
      batchProgress.current = { titles, sent: 0 };
      let lastId: string | undefined;
      // Cards are posted in the order typed, one request at a time, so a failure says which one stopped.
      for (const t of titles) {
        lastId = await quickCapture(`${capturePrefix}${t}`, t, activeProject ?? null);
        batchProgress.current.sent += 1;
      }
      return titles.length === 1 ? lastId : undefined;
    },
    onSuccess: (id) => {
      setSentId(id ?? null);
      batchProgress.current = { titles: [], sent: 0 };
      setText("");
      setMany(null);
      setError(null);
      refocusInput.current = true;
      void qc.invalidateQueries({ queryKey: ["captures"] });
    },
    onError: (e) => {
      setSentId(null);
      const { titles, sent } = batchProgress.current;
      batchProgress.current = { titles: [], sent: 0 };
      if (titles.length > 1) {
        const remaining = titles.slice(sent);
        if (sent > 0) void qc.invalidateQueries({ queryKey: ["captures"] });
        if (remaining.length <= 1) {
          setMany(null);
          setText(remaining[0] ?? "");
        } else {
          setMany(remaining);
          setText(remaining.join(" / "));
        }
      }
      setError(explain(e, "Could not add the card."));
      refocusInput.current = true;
    },
  });

  useEffect(() => {
    if (open && !send.isPending && refocusInput.current) {
      refocusInput.current = false;
      input.current?.focus();
    }
  }, [open, send.isPending]);

  function close() {
    returnFocus.current = true;
    setSentId(null);
    refocusInput.current = false;
    batchProgress.current = { titles: [], sent: 0 };
    setOpen(false);
    setMany(null);
    setError(null);
  }

  function validateMany(titles: string[]): string | null {
    const maxTitle = Math.max(0, CAPTURE_LIMIT - capturePrefix.length);
    const over = titles.find((t) => capturePrefix.length + t.length > CAPTURE_LIMIT);
    return over === undefined
      ? null
      : `Too long for one card (${over.length.toLocaleString()} of ${maxTitle.toLocaleString()} available characters).`;
  }

  function submitMany() {
    if (many === null || many.length === 0 || send.isPending || scramLock.locked) return;
    const problem = validateMany(many);
    if (problem !== null) {
      setError(problem);
      return;
    }
    setError(null);
    send.mutate(many);
  }

  function submitOne() {
    const title = text.trim();
    if (title.length === 0 || send.isPending || scramLock.locked) return;
    const maxTitle = Math.max(0, CAPTURE_LIMIT - capturePrefix.length);
    if (capturePrefix.length + title.length > CAPTURE_LIMIT) {
      setError(`Too long for one card (${title.length.toLocaleString()} of ${maxTitle.toLocaleString()} available characters).`);
      return;
    }
    setError(null);
    send.mutate([title]);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (many !== null) submitMany();
      else submitOne();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }

  function onPaste(e: ClipboardEvent<HTMLInputElement>) {
    const lines = splitPaste(e.clipboardData.getData("text"));
    if (lines.length < 2) return;
    e.preventDefault();
    batchProgress.current = { titles: [], sent: 0 };
    setError(null);
    setMany(lines);
    setText(lines.join(" / "));
  }

  if (!open) {
    return (
      <button ref={opener} type="button" className="btn small bd-add" onClick={() => setOpen(true)} disabled={scramLock.locked} title={scramLock.why} aria-keyshortcuts="c">
        + Quick add
      </button>
    );
  }
  const descId = "bd-add-desc";
  return (
    <form
      className="bd-add-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (many !== null) submitMany();
        else submitOne();
      }}
    >
      <label className="sr-only" htmlFor="bd-add-input">
        Card title
      </label>
      <input
        ref={input}
        id="bd-add-input"
        className="bd-add-input"
        type="text"
        value={text}
        placeholder="What needs doing? Enter adds it"
        aria-describedby={descId}
        onChange={(e) => {
          setText(e.target.value);
          setSentId(null);
          if (many !== null) setMany(null);
          batchProgress.current = { titles: [], sent: 0 };
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        disabled={send.isPending}
      />
      <p id={descId} className="sr-only">
        Enter adds the card and opens a fresh field. Escape closes. Paste several lines for one card each.
      </p>
      <div className="bd-add-row">
        {many !== null ? (
          <button type="submit" className="btn primary small" disabled={send.isPending || scramLock.locked} title={scramLock.why}>
            {send.isPending ? "Adding" : `Add ${many.length} cards`}
          </button>
        ) : (
          <button type="submit" className="btn primary small" disabled={send.isPending || scramLock.locked || text.trim().length === 0} title={scramLock.why}>
            {send.isPending ? "Adding" : "Add"}
          </button>
        )}
        <button type="button" className="btn ghost small" onClick={close} disabled={send.isPending}>
          Close
        </button>
        <span className="muted small">
          {laneLabel(lane)} data lane{activeProject ? " (project default)" : ""}
          {activeProject?.repo ? `, in its own branch of ${activeProject.repo}` : ""}.
          {LOCAL_ONLY.has(lane) ? " Stays on this computer; no cloud agent sees it." : " Cloud agents may work on it."}
        </span>
      </div>
      {sentId !== null && onEditSent && error === null && (
        <p role="status" className="small muted">
          Added.{" "}
          <button type="button" className="bd-link small" aria-label="Edit the card you just added" onClick={() => onEditSent(sentId)}>
            Edit
          </button>
        </p>
      )}
      {error !== null && (
        <p role="alert" className="error small">
          {error}
        </p>
      )}
    </form>
  );
}
