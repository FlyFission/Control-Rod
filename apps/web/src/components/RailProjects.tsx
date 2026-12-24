import { useContext, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, explain } from "../api/client.js";
import type { WorkspaceProject } from "../api/types.js";
import { usePopover } from "../lib/popover.js";
import { PutOnGithubDialog } from "./PutOnGithub.js";
import { sessionGeneration, stillCurrent } from "../lib/session.js";
import { WorkspaceProjectUser, deleteProject, hydrateServerProjects, loadProjects, replaceProject, selectProject } from "../lib/projects.js";

/**
 * The rail's projects (owner, 2026-12-05: "I can't close things out, whether it's a project or ...").
 * Every project has the same "⋯" menu beside it: Rename, Project settings, Archive. Archive is undone
 * from the line it leaves behind, and every archived project stays listed under Archived with Restore.
 */
export function RailProjects({ projects, active, allLabel, needsYou, onNew }: { projects: WorkspaceProject[]; active: WorkspaceProject | null; allLabel: string; needsYou?: ReadonlyMap<string, number>; onNew: () => void }) {
  const user = useContext(WorkspaceProjectUser);
  const qc = useQueryClient();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [toGithub, setToGithub] = useState<WorkspaceProject | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justArchived, setJustArchived] = useState<{ id: string; name: string } | null>(null);
  const archived = useQuery({ queryKey: ["workspace-projects-archived", user], queryFn: api.archivedWorkspaceProjects, enabled: Boolean(user) });

  // The undo line goes away on its own after a while; Archived keeps the way back.
  useEffect(() => {
    if (!justArchived) return;
    const t = setTimeout(() => setJustArchived(null), 12000);
    return () => clearTimeout(t);
  }, [justArchived]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["workspace-projects", user] });
    void qc.invalidateQueries({ queryKey: ["workspace-projects-archived", user] });
    void qc.invalidateQueries({ queryKey: ["admin"] });
  };

  /**
   * Runs one change. `current()` turns false once the signed-in person changes mid-flight: from then
   * on nothing is read or written for the person who started it (lib/session.ts).
   */
  async function run(fallback: string, step: (current: () => boolean) => Promise<void>) {
    if (busy) return;
    const startedUnder = sessionGeneration();
    const current = () => stillCurrent(startedUnder);
    setBusy(true);
    setError(null);
    try {
      await step(current);
    } catch (err) {
      if (current()) setError(explain(err, fallback));
    } finally {
      if (current()) setBusy(false);
    }
  }

  const rename = (p: WorkspaceProject, name: string) =>
    run("Could not rename the project.", async (current) => {
      const trimmed = name.trim();
      setRenaming(null);
      if (!user || !trimmed || trimmed === p.name) return;
      const saved = await api.updateWorkspaceProject({ project_id: p.id, patch: { name: trimmed } });
      if (!current()) return;
      replaceProject(user, saved);
      refresh();
    });

  const archive = (p: WorkspaceProject) =>
    run("Could not archive the project.", async (current) => {
      await api.archiveWorkspaceProject({ project_id: p.id });
      if (!current()) return;
      if (user) deleteProject(user, p.id);
      setJustArchived({ id: p.id, name: p.name });
      refresh();
    });

  const restore = (id: string) =>
    run("Could not restore the project.", async (current) => {
      await api.restoreWorkspaceProject(id);
      if (!current()) return;
      setJustArchived(null);
      // Read the list now rather than wait for the shell's next refetch, so it is back at once.
      const list = await api.workspaceProjects();
      if (!current()) return;
      if (user) {
        hydrateServerProjects(user, list);
        qc.setQueryData(["workspace-projects", user], list);
      }
      refresh();
      if (user && loadProjects(user).some((p) => p.id === id)) selectProject(user, id);
    });

  const others = (archived.data ?? []);
  return (
    <div className="rail-projects" aria-label="Projects">
      <div className="rail-projects-head">
        <span className="places-group-label" style={{ padding: 0 }}>
          Projects
        </span>
        <button type="button" className="rail-proj-add" title="New project" aria-label="New project" onClick={onNew}>
          +
        </button>
      </div>
      <ul className="rail-projects-list">
        <li>
          <button
            type="button"
            className={active === null ? "rail-proj-btn active" : "rail-proj-btn"}
            aria-pressed={active === null}
            onClick={() => selectProject(user, null)}
          >
            <span className="rail-proj-name">All {allLabel}</span>
          </button>
        </li>
        {projects.map((proj) => (
          <li key={proj.id} className="rail-proj-row">
            {renaming === proj.id ? (
              <RenameField project={proj} onDone={(name) => (name === null ? setRenaming(null) : void rename(proj, name))} />
            ) : (
              <button
                type="button"
                className={active?.id === proj.id ? "rail-proj-btn active" : "rail-proj-btn"}
                aria-pressed={active?.id === proj.id}
                title={proj.repo ? `${proj.name} (${proj.repo})` : proj.name}
                onClick={() => selectProject(user, proj.id)}
              >
                <span className="rail-proj-name">{proj.name}</span>
                <NeedsDot count={(needsYou?.get(proj.id.toLowerCase()) ?? 0) + (needsYou?.get(proj.name.toLowerCase()) ?? 0)} />
                {proj.repo && <span className="rail-proj-repo mono">{proj.repo.split("/").pop()}</span>}
              </button>
            )}
            <ProjectMenu project={proj} busy={busy} onRename={() => setRenaming(proj.id)} onArchive={() => void archive(proj)} onGithub={() => setToGithub(proj)} />
          </li>
        ))}
      </ul>
      {toGithub && <PutOnGithubDialog project={toGithub} onClose={() => setToGithub(null)} />}
      {justArchived && (
        <p className="rail-proj-note small" role="status">
          <span>Archived {justArchived.name}.</span>
          <button type="button" className="bd-link small" disabled={busy} onClick={() => void restore(justArchived.id)}>
            Undo
          </button>
        </p>
      )}
      {error && (
        <p className="rail-proj-note small error" role="alert">
          <span>{error}</span>
          <button type="button" className="bd-link small" onClick={() => setError(null)}>
            OK
          </button>
        </p>
      )}
      {others.length > 0 && (
        <details className="rail-proj-archived">
          <summary className="small muted">Archived ({others.length})</summary>
          <ul>
            {others.map((a) => (
              <li key={a.id}>
                <span className="rail-proj-name small">{a.name}</span>
                {a.restorable ? (
                  <button type="button" className="bd-link small" disabled={busy} onClick={() => void restore(a.id)} aria-label={`Restore ${a.name}`}>
                    Restore
                  </button>
                ) : (
                  <span className="small muted" title="Archived before archives could be undone">Kept as a record</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** The "⋯" beside a project: the same three choices on every project. */
function ProjectMenu({ project, busy, onRename, onArchive, onGithub }: { project: WorkspaceProject; busy: boolean; onRename: () => void; onArchive: () => void; onGithub: () => void }) {
  const ref = useRef<HTMLDetailsElement>(null);
  usePopover(ref);
  const user = useContext(WorkspaceProjectUser);
  const navigate = useNavigate();
  const pick = (fn: () => void) => () => {
    if (ref.current) ref.current.open = false;
    fn();
  };
  return (
    <details className="rail-proj-more" ref={ref}>
      <summary aria-label={`Options for ${project.name}`} title="Rename, settings, archive">
        <span aria-hidden="true">⋯</span>
      </summary>
      <div className="rail-proj-menu" role="group" aria-label={`${project.name} options`}>
        <button type="button" onClick={pick(onRename)} disabled={busy || project.practice === true}>
          Rename
        </button>
        <button
          type="button"
          onClick={pick(() => {
            selectProject(user, project.id);
            // The hash opens it when the Board mounts; on the Board already, open it here, since the
            // same address again changes nothing the Board can see.
            void navigate({ to: "/", hash: "project-settings" }).then(() => {
              const el = document.getElementById("project-settings");
              if (el instanceof HTMLDetailsElement) {
                el.open = true;
                el.scrollIntoView({ block: "nearest" });
              }
            });
          })}
        >
          Project settings
        </button>
        {/* A project in a folder or a local repository can move to GitHub; one already there says so. */}
        {project.repo && !project.repo.includes("/") && project.practice !== true && (
          <button type="button" onClick={pick(onGithub)} disabled={busy}>
            Put on GitHub…
          </button>
        )}
        <button type="button" className="bd-danger-text" onClick={pick(onArchive)} disabled={busy}>
          Archive project
        </button>
        <p className="small muted">Archive hides it and its cards. Undo or restore any time.</p>
      </div>
    </details>
  );
}

function RenameField({ project, onDone }: { project: WorkspaceProject; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(project.name);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(name);
  };
  return (
    <form
      className="rail-proj-rename"
      onSubmit={(e) => {
        e.preventDefault();
        finish(value);
      }}
    >
      <input
        autoFocus
        aria-label={`New name for ${project.name}`}
        value={value}
        maxLength={120}
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => finish(value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            finish(null);
          }
        }}
      />
    </form>
  );
}

/** One amber dot on a project with something waiting on the person; nothing at all otherwise. */
function NeedsDot({ count }: { count: number }) {
  if (count === 0) return null;
  const words = `${count} waiting on you`;
  return <span className="rail-proj-needs" role="img" aria-label={words} title={words} />;
}
