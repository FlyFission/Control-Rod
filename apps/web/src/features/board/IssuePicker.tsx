import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, explain } from "../../api/client.js";
import type { WorkspaceProject } from "../../api/types.js";
import { useActionLock } from "../../lib/scramLock.js";
import { useMode } from "../../lib/mode.js";
import { useActiveProject } from "../../lib/projects.js";

const GITHUB_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Brings one issue in: its own worktree, then the card; a refused card gives its worktree back. */
export async function bringInIssue(project: WorkspaceProject, mode: string, number: number, rand: () => number = Math.random): Promise<string> {
  const repo = project.repo!;
  const root = project.workspaceRoot || (await api.repos()).workspace_root;
  const branch = `issue-${number}-${Math.floor(rand() * 0xffffff).toString(16).padStart(6, "0")}`;
  const made = await api.materializeRepo({
    repo, branch, strategy: "worktree", mode: mode === "capital-projects" ? "capital-projects" : "software", ...(root ? { workspace_root: root } : {}),
  });
  const checkout = { repo, local_path: made.local_path, branch: made.branch, ...(root ? { workspace_root: root } : {}) };
  try {
    return (await api.fromIssue({ repo, number, header: `[mode:${mode}] [project-id:${project.id}] [repo:${repo}]`, checkout })).capture_id;
  } catch (e) {
    const refused = e instanceof ApiError && e.status >= 400 && e.status < 500;
    if (refused && made.repo_path) await api.removeRepo({ worktree_path: made.local_path, repo_path: made.repo_path, ...(root ? { workspace_root: root } : {}) }).catch(() => undefined);
    throw e;
  }
}

/**
 * "Bring in issues" under Quick add, for a project bound to a GitHub repository. Lists open issues
 * when opened (never on its own), the person ticks the ones they want, and each becomes a card that
 * waits for Start: no agent sees an issue until the person starts its card.
 */
export function IssuePicker() {
  const project = useActiveProject();
  const mode = useMode();
  const scramLock = useActionLock();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const repo = project?.repo && GITHUB_REPO.test(project.repo) ? project.repo : null;
  const list = useQuery({ queryKey: ["github-issues", repo], queryFn: () => api.githubIssues(repo!), enabled: open && repo !== null, staleTime: 60_000 });
  const bring = useMutation({
    mutationFn: async (numbers: number[]) => {
      for (const n of numbers) await bringInIssue(project!, mode, n);
      return numbers.length;
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["captures"] });
      void qc.invalidateQueries({ queryKey: ["github-issues", repo] });
    },
    onSuccess: () => { setPicked([]); setOpen(false); },
  });
  if (!repo || !project) return null;
  if (!open) {
    return (
      <button type="button" className="btn ghost small bd-issues-open" onClick={() => setOpen(true)} disabled={scramLock.locked} title={scramLock.why}>
        Bring in issues
      </button>
    );
  }
  const issues = list.data ?? [];
  return (
    <section className="bd-issues" aria-label={`Open issues in ${repo}`}>
      <div className="bd-issues-head">
        <strong className="small">Open issues in {repo}</strong>
        <button type="button" className="btn ghost small" aria-label="Close issue list" onClick={() => { setOpen(false); setPicked([]); }}>
          ✕
        </button>
      </div>
      {list.isPending && <p className="small muted">Reading issues from GitHub…</p>}
      {list.isError && <p className="small error">{explain(list.error, "Could not read the issues.")}</p>}
      {list.isSuccess && issues.length === 0 && <p className="small muted">No open issues.</p>}
      {issues.length > 0 && (
        <ul className="bd-issues-list">
          {issues.map((i) => (
            <li key={i.number}>
              <label className={i.on_board ? "muted" : undefined}>
                <input
                  type="checkbox"
                  disabled={i.on_board || bring.isPending}
                  checked={picked.includes(i.number)}
                  onChange={(e) => setPicked((p) => (e.target.checked ? [...p, i.number] : p.filter((n) => n !== i.number)))}
                />{" "}
                #{i.number} {i.title}
                {i.on_board && <span className="small"> (on the board)</span>}
              </label>
            </li>
          ))}
        </ul>
      )}
      {issues.length > 0 && (
        <p className="small muted">Each one becomes a card that waits for you to press Start.</p>
      )}
      <button type="button" className="btn primary small" disabled={picked.length === 0 || bring.isPending || scramLock.locked} onClick={() => bring.mutate([...picked].sort((a, b) => a - b))}>
        {bring.isPending ? "Bringing in…" : picked.length === 1 ? "Bring in 1 issue" : `Bring in ${picked.length} issues`}
      </button>
      {bring.isError && <p role="alert" className="small error">{explain(bring.error, "Could not bring the issue in.")}</p>}
    </section>
  );
}
