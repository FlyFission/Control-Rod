import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { api } from "../api/client.js";
import { WorkflowEditor } from "../components/WorkflowEditor.js";
import { useActiveProject, useProjects } from "../lib/projects.js";
import { projectSteps } from "../lib/signing.js";
import { useAgents } from "../lib/useAgents.js";

/**
 * Your workflow: interactive swim-lane block flow editor, council diagram, and decision matrix.
 * Reads council seats from Setup / Agents roster as stage defaults and lets users override
 * per-skill agents, reorder stages, compose workflow presets with Light/Nuclear context depth,
 * and fork or import skill swim lanes.
 */
export function Workflow() {
  const agents = useAgents();
  const activeProject = useActiveProject();
  const projects = useProjects();
  const search = useLocation({ select: location => location.searchStr });
  const packageId = new URLSearchParams(search).get("package") || undefined;
  const card = useQuery({
    queryKey: ["package", packageId],
    queryFn: () => api.packageView(packageId!),
    enabled: !!packageId,
  });
  const project = packageId ? projects.find(p => p.id === card.data?.package.project) : activeProject;
  const checkIn = agents.setup?.check_in ?? "start-and-merge";
  return (
    <div className="place workflow">
      <header className="place-head">
        <h1>Your workflow</h1>
        <p className="muted">
          {packageId
            ? `Card scope: ${packageId} (applies to this card only).`
            : project
              ? `Project scope: ${project.name} (applies to every card in this project).`
              : "Default scope (applies to every project without its own workflow)."}{" "}
          The steps every card goes through, and which agent takes each. Choose and install agents in <Link to="/setup">Setup</Link>.
        </p>
      </header>
      {agents.error && (
        <p role="alert" className="error">
          The agent checks could not be loaded. Is Control Rod still running?
        </p>
      )}
      {agents.loading ? <p className="muted">Looking for agents</p> : (
        <section className="panel" aria-label="Workflow">
          <WorkflowEditor
            key={packageId ? "card:" + packageId : "project:" + (project?.id ?? "")}
            planningSeat={agents.setup?.seats.find(s => s.seated)?.runtime ?? null}
            practice={project?.practice === true}
            rows={agents.rows}
            initialCheckIn={checkIn}
            {...(packageId ? { packageId } : {})}
            {...(project ? { projectId: project.id, projectName: project.name, signingSteps: projectSteps(project) } : {})}
          />
          <p className="muted small wf-note">
            Each step starts with the agents you picked in Setup. Saving checks the workflow first. Product names and logos
            belong to their owners; Control Rod is not affiliated with them.
          </p>
        </section>
      )}
    </div>
  );
}
