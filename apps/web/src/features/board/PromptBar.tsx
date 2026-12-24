import { PRACTICE_NAMES, usePracticeProjectIds } from "../../lib/practice.js";
import { type ClipboardEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, explain } from "../../api/client.js";
import type { LocalRepo, WorkspaceProject, WorkspaceProjectCreatePayload } from "../../api/types.js";
import { presetLabel, useDefaultSigning } from "../../lib/defaultSigning.js";
import type { EngineeringMode } from "../../lib/mode.js";
import { useOpenNewWork } from "../../lib/newWork.js";
import { useActiveProject } from "../../lib/projects.js";
import { CLI_ECOSYSTEMS } from "../../lib/runtimes.js";
import { pairNowNote, useAgentNow } from "../../lib/agentNow.js";
import { useDraft } from "../../lib/drafts.js";
import { useActionLock } from "../../lib/scramLock.js";
import { sessionGeneration, stillCurrent } from "../../lib/session.js";
import { OPEN_MODAL, singleKeysOn } from "../../lib/singleKeys.js";
import { readString, writeString } from "../../lib/storage.js";
import { PHONE_QUERY, useMedia } from "../../lib/useMedia.js";
import { loadWorkDefaults } from "../../lib/workDefaults.js";
import { RepoChip } from "./RepoChip.js";
import { WorkflowInForceNote } from "./WorkflowInForceNote.js";
import { inTypingContext, splitPaste } from "./QuickAdd.js";

/** The last repository picked, by its real path. With a project selected, the key carries its id. */
export const PROMPT_REPO_KEY = "cr.prompt.repo";

/** Where the pick is remembered: one per sidebar project, and one for the all-projects board. */
export function promptRepoKey(projectId: string | undefined): string {
  return projectId ? `${PROMPT_REPO_KEY}:${encodeURIComponent(projectId)}` : PROMPT_REPO_KEY;
}

/**
 * The listed repository a project works in: the one bound to the project, else the one named as its
 * default repo (a clone's name, or the tail of owner/name), preferring its own Repo folder.
 */
export function projectRepo(list: readonly LocalRepo[], project: WorkspaceProject): LocalRepo | undefined {
  const bound = list.find((r) => r.project_id === project.id);
  if (bound) return bound;
  const want = (project.repo ?? "").trim().split("/").pop()?.toLowerCase();
  if (!want) return undefined;
  const named = list.filter((r) => r.name.toLowerCase() === want);
  const root = (project.workspaceRoot ?? "").trim().replace(/\/+$/, "");
  return named.find((r) => root && (r.folder === root || r.folder_path === root)) ?? named[0];
}

/** Shown while a repository has no project: what its project will follow. */
function needsLine(known: boolean, preset: string | undefined): string {
  if (!known) return "";
  return preset
    ? ` It follows your default signing settings (${presetLabel(preset)}).`
    : " You have not set your default signing settings yet, so every step asks for your passkey. Set it once in Setup.";
}

interface NeedsProject {
  repo_name: string;
  workspace_root: string;
  suggested: { name: string; preset: string; author: string; checker: string };
}

/** "Claude Code", "Codex": the agent's name without the "CLI" tail some carry. */
function agentName(id: string): string {
  if (PRACTICE_NAMES[id]) return PRACTICE_NAMES[id]!;
  const eco = CLI_ECOSYSTEMS.find((c) => c.id === id);
  return eco ? eco.label.replace(/\s+CLI\b.*$/, "") : id;
}

function asNeedsProject(e: unknown): NeedsProject | null {
  if (!(e instanceof ApiError) || e.status !== 409 || e.code !== "project-needs-passkey" || !e.detail) return null;
  const d = e.detail as Partial<NeedsProject>;
  if (typeof d.repo_name !== "string" || typeof d.workspace_root !== "string" || !d.suggested) return null;
  return { repo_name: d.repo_name, workspace_root: d.workspace_root, suggested: d.suggested };
}

/**
 * The prompt at the top of the board: pick a repository, type a task, press Enter. The repository's
 * project and the card's own worktree are made behind the scenes; the first task in a repo with no
 * project takes one press (project.workspace-create), then goes on its way. Running,
 * checking and needs-you cards stay where the board shows them.
 */
export function PromptBar({ mode = "software", onEditSent }: { mode?: EngineeringMode; onEditSent?: (cardId: string) => void }) {
  const qc = useQueryClient();
  const scramLock = useActionLock();
  const defaultSigning = useDefaultSigning();
  const openNewWork = useOpenNewWork();
  const lockedRef = useRef(scramLock.locked);
  lockedRef.current = scramLock.locked;
  const box = useRef<HTMLTextAreaElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const phone = useMedia(PHONE_QUERY);
  // Set the moment a send starts, so a second Enter in the same tick finds it taken.
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  // Kept until sent, so an interrupted thought is still here after a reload. A pasted list is kept as
  // a list: the mark beside it says each line is its own card.
  const [text, setText] = useDraft("prompt");
  const [listMark, setListMark] = useDraft("prompt-list");
  const many = listMark && text.includes("\n") ? text.split("\n") : null;
  const setMany = (lines: string[] | null) => setListMark(lines ? "1" : "");
  const activeProject = useActiveProject();
  const pickKey = promptRepoKey(activeProject?.id);
  // Picks made in this view, by remembered-pick key, so switching projects switches the pick too.
  const [picks, setPicks] = useState<Record<string, string>>({});
  const chosen: string | null = picks[pickKey] ?? readString(pickKey) ?? null;
  const [needs, setNeeds] = useState<{ detail: NeedsProject; texts: string[]; target: LocalRepo } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // The card a single send just made, so a typo is one press from the editor.
  const [sentId, setSentId] = useState<string | null>(null);

  const repos = useQuery({ queryKey: ["local-repos"], queryFn: () => api.localRepos() });
  // GitHub repositories not on this computer yet. Asked once the chip is in use; a slow or failed
  // answer never holds the local list back.
  const github = useQuery({ queryKey: ["github-repos"], queryFn: () => api.githubRepos(), staleTime: 5 * 60_000, retry: false });
  // The GitHub repository being copied onto this computer, while it is.
  const [cloning, setCloning] = useState<string | null>(null);
  const list: LocalRepo[] = repos.data ?? [];
  // A remembered pick wins, but never one that is not listed (an unplugged drive): it is not swapped
  // for another, the owner picks again. With nothing picked, a selected project offers its own
  // repository, never another project's; the all-projects board offers the first one.
  const fallback = activeProject ? projectRepo(list, activeProject) : list.find((r) => r.available);
  const repo: LocalRepo | undefined =
    chosen === null ? (fallback?.available ? fallback : undefined) : list.find((r) => r.path === chosen && r.available);

  // On a phone, focusing on load would open the keyboard over the board.
  useEffect(() => {
    if (!phone) box.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // `/` from anywhere outside a field, with no modifier and no dialog open, goes to the prompt.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!singleKeysOn()) return;
      if (inTypingContext(e.target)) return;
      if (document.querySelector(OPEN_MODAL)) return;
      if (lockedRef.current) return;
      e.preventDefault();
      box.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const saved = loadWorkDefaults(mode);
  // A practice project is worked by the practice agents, whatever the saved defaults say.
  const onPractice = usePracticeProjectIds().has(repo?.project_id ?? "");
  const author = onPractice ? "practice" : repo?.project_id && repo.author ? repo.author : saved.author.ecosystem;
  const checker = onPractice ? "practice-check" : repo?.project_id && repo.checker ? repo.checker : saved.checker.ecosystem;
  // Said beside the pick when the chosen agent can't take new work now, so the line never promises what dispatch won't do.
  const agentNow = useAgentNow();

  function refresh() {
    void qc.invalidateQueries({ queryKey: ["captures"] });
    void qc.invalidateQueries({ queryKey: ["packages"] });
    void qc.invalidateQueries({ queryKey: ["local-repos"] });
    void qc.invalidateQueries({ queryKey: ["workspace-projects"] });
  }

  /** Sends each task in order. A refusal keeps what was not sent in the box, so nothing typed is lost. */
  async function run(texts: string[], target: LocalRepo) {
    if (sending.current || texts.length === 0) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    setNote(null);
    setSentId(null);
    setNeeds(null);
    let sent = 0;
    let waits = false;
    let lastId: string | null = null;
    try {
      for (const t of texts) {
        // A repo with no project gets one in the same request, with the owner's saved choices.
        const saved = loadWorkDefaults(mode);
        const r = await api.prompt({ repo_path: target.path, text: t, new_project: { mode, author: saved.author, checker: saved.checker } });
        lastId = r.card_id ?? null;
        sent += 1;
        if (!r.expected_to_start) waits = true;
      }
      setText("");
      setMany(null);
      setNote(waits ? "Added. It waits for you to start it." : texts.length > 1 ? `Added ${texts.length} cards.` : "Added.");
      setSentId(texts.length === 1 ? lastId : null);
    } catch (e) {
      const remaining = texts.slice(sent);
      setText(remaining.join("\n"));
      setMany(remaining.length > 1 ? remaining : null);
      const detail = asNeedsProject(e);
      if (detail) setNeeds({ detail, texts: remaining, target });
      else setError(explain(e, "Could not add the card."));
    } finally {
      if (sent > 0) refresh();
      sending.current = false;
      setBusy(false);
    }
  }

  // The box is disabled while a send is out. When the send ends, focus comes back only if it was
  // left on the page body (what a disabled box leaves) or inside the bar, never if the owner moved on.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (busy) { wasBusy.current = true; return; }
    if (!wasBusy.current) return;
    wasBusy.current = false;
    const at = document.activeElement;
    if (!at || at === document.body || bar.current?.contains(at)) box.current?.focus();
  }, [busy]);

  function pickRepo(r: LocalRepo) {
    setPicks((p) => ({ ...p, [pickKey]: r.path }));
    writeString(pickKey, r.path);
    setNeeds(null);
    setError(null);
    box.current?.focus();
  }

  /** Copies a GitHub repository onto this computer, then picks it like any other. */
  async function pickGithub(name: string) {
    if (cloning || scramLock.locked) return;
    setCloning(name);
    setError(null);
    setNote(null);
    try {
      const r = await api.cloneRepo(name);
      await qc.invalidateQueries({ queryKey: ["local-repos"] });
      void qc.invalidateQueries({ queryKey: ["github-repos"] });
      pickRepo(r);
      setNote(`${r.name} is on this computer now. Type a task.`);
    } catch (e) {
      setError(explain(e, `Could not get ${name} onto this computer.`));
    } finally {
      setCloning(null);
    }
  }

  function submit() {
    if (scramLock.locked || sending.current || cloning || !repo) return;
    const texts = many ?? (text.trim() ? [text.trim()] : []);
    void run(texts, repo);
  }

  const make = useMutation({
    mutationFn: async ({ detail, startedUnder }: { detail: NeedsProject; startedUnder: number }) => {
      const defaults = loadWorkDefaults(mode);
      const payload: WorkspaceProjectCreatePayload = {
        name: detail.suggested.name,
        mode,
        repo: detail.repo_name,
        repoStrategy: "worktree",
        workspaceRoot: detail.workspace_root,
        lane: "internal",
        // The owner's saved agents, not the server's suggestion: the choice is the owner's.
        author: defaults.author,
        checker: defaults.checker,
      };
      await api.createWorkspaceProject(payload);
      return stillCurrent(startedUnder);
    },
  });

  async function makeProjectAndStart() {
    if (!needs || sending.current || scramLock.locked) return;
    const { detail, texts, target } = needs;
    sending.current = true;
    setBusy(true);
    setError(null);
    let made = false;
    try {
      made = await make.mutateAsync({ detail, startedUnder: sessionGeneration() });
    } catch (e) {
      setError(explain(e, "Could not make the project. Your text is kept."));
    } finally {
      sending.current = false;
      setBusy(false);
    }
    if (!made) return;
    void qc.invalidateQueries({ queryKey: ["workspace-projects"] });
    void qc.invalidateQueries({ queryKey: ["local-repos"] });
    // The same text, once more.
    await run(texts, target);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      // Leaves the box (the text stays) so the board's single keys, J K N C, work again.
      e.currentTarget.blur();
    }
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const lines = splitPaste(e.clipboardData.getData("text"));
    if (lines.length < 2) return;
    e.preventDefault();
    setError(null);
    setNote(null);
    setNeeds(null);
    setMany(lines);
    setText(lines.join("\n"));
  }

  const locked = scramLock.locked;
  const noRepo = !repo;
  const rows = Math.min(6, Math.max(1, text.split("\n").length));
  const canSend = !locked && !busy && !cloning && !noRepo && (many !== null || text.trim().length > 0);

  return (
    <div ref={bar} className="bd-prompt" role="group" aria-label="Start a task">
      <form
        className="bd-prompt-row"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <RepoChip
          repos={list}
          value={repo?.path ?? null}
          disabled={locked || cloning !== null}
          title={scramLock.why}
          github={github.data}
          onPickGithub={(name) => void pickGithub(name)}
          onChange={pickRepo}
        />
        <label className="sr-only" htmlFor="bd-prompt-input">
          What should it do?
        </label>
        <textarea
          ref={box}
          id="bd-prompt-input"
          className="bd-prompt-input"
          rows={rows}
          value={text}
          placeholder={cloning ? `Getting ${cloning} onto this computer…` : noRepo ? "Choose a repository first" : "What should it do? Enter adds it, Shift+Enter is a new line"}
          title={scramLock.why}
          disabled={locked || busy}
          onChange={(e) => {
            setText(e.target.value);
            // The offer holds the text it was made for; an edit makes it stale. Enter asks again.
            setNeeds(null);
            if (many !== null) setMany(null);
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <button type="submit" className="btn primary small" disabled={!canSend} title={scramLock.why}>
          {busy ? "Adding" : many !== null ? `Add ${many.length} cards` : "Add"}
        </button>
      </form>
      <p className="bd-prompt-line small muted">
        <span>{`${agentName(author)} → checked by ${agentName(checker)}`}</span>
        {pairNowNote(agentNow, author, checker) && (
          <span className="bd-prompt-now" role="status">
            {" · "}
            {pairNowNote(agentNow, author, checker)}
          </span>
        )}
        <WorkflowInForceNote projectId={repo?.project_id} />
        {openNewWork && (
          <>
            {" · "}
            <button
              type="button"
              className="bd-prompt-gear"
              aria-label="More settings for this task"
              title="Agents, reasoning, lane and workflow for this task"
              disabled={locked || !repo}
              onClick={() => repo && openNewWork({ repo: repo.name, folder: repo.folder_path, objective: text, project_id: repo.project_id })}
            >
              ⚙
            </button>
          </>
        )}
      </p>
      {locked && scramLock.why && <p className="small muted">{scramLock.why}</p>}
      {list.length === 0 && repos.isSuccess && (
        <p className="small muted">No repositories found. Add the folder that holds them under Repo folders in Setup.</p>
      )}
      {repos.isError && <p role="alert" className="error small">{explain(repos.error, "Could not list your repositories.")}</p>}
      {needs && (
        <p className="bd-prompt-needs small">
          <span>{`First task in ${needs.detail.repo_name}: make its project.${needsLine(defaultSigning.known, defaultSigning.policy?.preset)}`}</span>{" "}
          <button type="button" className="btn primary small" disabled={busy || locked} onClick={() => void makeProjectAndStart()}>
            Make project and start
          </button>
        </p>
      )}
      {note && (
        <p role="status" className="small muted">
          {note}
          {sentId && onEditSent && (
            <>
              {" "}
              <button type="button" className="bd-link small" aria-label="Edit the card you just added" disabled={locked} onClick={() => onEditSent(sentId)}>
                Edit
              </button>
            </>
          )}
        </p>
      )}
      {error && <p role="alert" className="error small">{error}</p>}
    </div>
  );
}
