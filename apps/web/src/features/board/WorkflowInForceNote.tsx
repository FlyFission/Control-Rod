import { Link } from "@tanstack/react-router";
import { useWorkflowInForce } from "../../lib/workflowInForce.js";

/**
 * The workflow a new card from the prompt will follow, beside who writes and who checks it, linked to
 * the Workflow page where it is set. A card in a project follows the project's saved workflow, else the
 * default saved for every project, else the project's preset.
 */
export function WorkflowInForceNote({ projectId }: { projectId: string | null | undefined }) {
  const inForce = useWorkflowInForce(projectId);
  if (!inForce.data) return null;
  const { name, from } = inForce.data;
  return (
    <span className="bd-prompt-workflow">
      {" · "}Workflow:{" "}
      <Link to="/workflow" title={`${name}, ${from}. Open Workflow to change it.`}>
        {name}
      </Link>
    </span>
  );
}
