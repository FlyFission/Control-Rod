import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, explain, ApiError } from "../api/client.js";
import type { WorkspaceProject } from "../api/types.js";
import { backdropClose } from "../lib/dismiss.js";
import { CloseX } from "./CloseX.js";

/**
 * Put on GitHub (folders-or-repos): a project in a folder or a local Git repository gets a private
 * GitHub repository, and keeps its cards. One status line, one primary action; Public behind Advanced.
 */
export function PutOnGithubDialog({ project, onClose }: { project: WorkspaceProject; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const where = useQuery({ queryKey: ["where-work-lands", project.id], queryFn: () => api.whereWorkLands(project.id), retry: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; fresh: boolean } | null>(null);
  const [done, setDone] = useState<{ url: string; github: string } | null>(null);
  const [isPublic, setPublic] = useState(false);

  useEffect(() => {
    const dlg = ref.current;
    if (dlg && !dlg.open) dlg.showModal?.();
  }, []);

  async function send(fresh: boolean) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.putOnGithub(project.id, { fresh, visibility: isPublic ? "public" : "private" });
      setDone({ url: r.url, github: r.github });
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      setError({ text: explain(e, "Could not put it on GitHub."), fresh: code === "secret-found" || code === "history-too-long" });
    } finally {
      setBusy(false);
    }
  }

  const w = where.data;
  let line: string;
  let ready = false;
  if (where.isLoading) line = "Looking at the folder…";
  else if (!w) line = explain(where.error, "Could not read the project's folder.");
  else if (w.kind === "github") line = `${w.name} is on GitHub as ${w.github ?? ""}. Accepted work opens a pull request there.`;
  else if (w.kind === "other") line = w.detail ?? "This repository sends its work to another server.";
  else if ((w.open_cards ?? 0) > 0) line = `${w.open_cards === 1 ? "One card is" : `${w.open_cards} cards are`} still working here. Finish or close ${w.open_cards === 1 ? "it" : "them"} first.`;
  else {
    ready = true;
    line = w.kind === "folder"
      ? `Makes a private GitHub repository named ${w.github_name ?? w.name} with today's files. Your cards stay, and accepted work opens pull requests from then on.`
      : `Makes a private GitHub repository named ${w.github_name ?? w.name} and sends ${w.name}'s ${w.commits === 1 ? "commit" : `${w.commits ?? 0} commits`}, once each is checked for passwords and keys.`;
  }

  return (
    <dialog
      ref={ref}
      className="cr-modal"
      aria-labelledby="put-on-github-title"
      onClose={onClose}
      onClick={backdropClose(onClose)}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="cr-modal-head">
        <h2 id="put-on-github-title" className="cr-modal-title">
          Put {project.name} on GitHub
        </h2>
        <CloseX onClose={onClose} />
      </div>
      <div className="cr-modal-body">
        {done ? (
          <p role="status">
            {project.name} is on GitHub now: <a href={done.url} target="_blank" rel="noreferrer">{done.github}</a>.
          </p>
        ) : (
          <>
            <p role="status">{line}</p>
            {error && (
              <p className="error small" role="alert">
                {error.text}
              </p>
            )}
            <div className="cr-modal-foot">
              {error?.fresh ? (
                <button type="button" className="btn primary" disabled={busy} onClick={() => void send(true)}>
                  Start GitHub from today's files
                </button>
              ) : (
                <button type="button" className="btn primary" disabled={!ready || busy} onClick={() => void send(false)}>
                  {busy ? "Putting it on GitHub…" : "Put on GitHub"}
                </button>
              )}
            </div>
            {ready && (
              <details className="small muted">
                <summary>Advanced</summary>
                <label>
                  <input type="checkbox" checked={isPublic} onChange={(e) => setPublic(e.target.checked)} /> Make it public (anyone can see it)
                </label>
              </details>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
