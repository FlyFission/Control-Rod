import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, explain } from "../../api/client.js";
import { type Passkeys, browserPasskeys, signAdmin } from "../../lib/decide.js";

/** The folder that holds a repository path: everything before the last slash. */
const parentOf = (path: string): string => path.replace(/\/[^/]+\/?$/, "") || "/";

/**
 * Repo folders: where the owner's git repositories live. Agents only work inside these. Saving the
 * list is signed with the passkey, once. Below it, a project whose repository folder cannot be found
 * is offered the same-named repository from a Repo folder, also signed.
 */
export function RepoFolders({ passkeys = browserPasskeys }: { passkeys?: Passkeys }) {
  const qc = useQueryClient();
  const folders = useQuery({ queryKey: ["repo-folders"], queryFn: api.repoFolders });
  const repairs = useQuery({ queryKey: ["project-repairs"], queryFn: api.projectRepairs });
  const [typed, setTyped] = useState<string[] | null>(null);
  const [entry, setEntry] = useState("");
  const [done, setDone] = useState<string | null>(null);
  // The default folder (used while none is named) is shown, never part of the list that is saved.
  const fallback = (folders.data ?? []).find((f) => f.default);
  const saved = (folders.data ?? []).filter((f) => !f.default).map((f) => f.typed);
  const list = typed ?? saved;
  const changed = typed !== null && JSON.stringify(typed) !== JSON.stringify(saved);
  const realOf = (t: string) => folders.data?.find((f) => f.typed === t);

  const add = () => {
    const v = entry.trim();
    if (!v) return;
    setDone(null);
    setTyped(list.includes(v) ? list : [...list, v]);
    setEntry("");
  };

  const save = useMutation({
    mutationFn: () => signAdmin("settings.repo-folders", { folders: list }, passkeys),
    onSuccess: () => {
      setDone("Saved. Agents can work in these folders now.");
      setTyped(null);
      void qc.invalidateQueries({ queryKey: ["repo-folders"] });
      void qc.invalidateQueries({ queryKey: ["project-repairs"] });
    },
  });
  const repoint = useMutation({
    mutationFn: (v: { project_id: string; workspace_root: string }) => signAdmin("project.repoint", v, passkeys),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["project-repairs"] });
      void qc.invalidateQueries({ queryKey: ["workspace-projects"] });
    },
  });

  return (
    <div className="repo-folders">
      <h3>Repo folders</h3>
      <p className="muted small">Where your git repositories live. Agents only ever work inside these.</p>
      {folders.isError && <p className="error" role="alert">The Repo folders could not be loaded. Is Control Rod still running?</p>}
      <ul className="repo-folder-list">
        {fallback && list.length === 0 && (
          <li>
            <span className="mono">{fallback.typed}</span>
            <span className="muted small block">Default until you name a folder</span>
            {!fallback.available && <span className="tag warn">Not found right now</span>}
          </li>
        )}
        {list.map((t) => {
          const f = realOf(t);
          return (
            <li key={t}>
              <span className="mono">{t}</span>
              {f && f.real !== t && <span className="muted small block">Real path <span className="mono">{f.real}</span></span>}
              {f && f.real === t && <span className="muted small block mono">{f.real}</span>}
              {f && !f.available && <span className="tag warn">Not found right now (is the drive connected?)</span>}
              <button type="button" className="btn small" aria-label={`Remove ${t}`} disabled={save.isPending} onClick={() => { setDone(null); setTyped(list.filter((x) => x !== t)); }}>
                Remove
              </button>
            </li>
          );
        })}
      </ul>
      <div className="row">
        <label className="small" htmlFor="repo-folder-add">Add a folder</label>
        <input id="repo-folder-add" type="text" value={entry} placeholder="~/dev/repos" disabled={save.isPending}
          onChange={(e) => setEntry(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        <button type="button" className="btn small" disabled={!entry.trim() || save.isPending} onClick={add}>Add</button>
      </div>
      <div className="row">
        <button type="button" className="btn primary" disabled={!changed || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Waiting for your passkey" : "Sign and save"}
        </button>
      </div>
      {done && <p className="small" role="status">{done}</p>}
      {save.isError && <p className="error" role="alert">{explain(save.error, "The folders were not saved.")}</p>}

      {(repairs.data ?? []).length > 0 && (
        <div className="repo-repairs">
          <h3>Projects that cannot find their repository</h3>
          <ul className="repo-folder-list">
            {repairs.data!.map((r) => (
              <li key={r.project_id}>
                <strong>{r.name}</strong>
                <span className="muted small block">Looked for it at <span className="mono">{r.missing_path}</span></span>
                {r.suggested_path ? (
                  <button type="button" className="btn small" disabled={repoint.isPending}
                    onClick={() => repoint.mutate({ project_id: r.project_id, workspace_root: parentOf(r.suggested_path!) })}>
                    Use {r.suggested_path}
                  </button>
                ) : (
                  <span className="muted small block">No repository named {r.repo} was found in your Repo folders. Add the folder that holds it above.</span>
                )}
              </li>
            ))}
          </ul>
          {repoint.isError && <p className="error" role="alert">{explain(repoint.error, "The project was not moved.")}</p>}
        </div>
      )}
    </div>
  );
}
