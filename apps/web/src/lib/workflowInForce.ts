import { useQuery } from "@tanstack/react-query";
import { type WorkflowSpecResponse, workflowApi } from "./workflowApi.js";

/**
 * Which workflow new work in a project follows, in words, so the Board, New card and the Workflow
 * page say the same thing. A run reads the card's own saved spec, else its project's, else the default
 * saved for every project; with none saved it follows the card's or project's preset, else Playbook
 * (services/api work.ts resolveRunWorkflow).
 */
export interface WorkflowInForce {
  /** The workflow's name, as the Workflow page shows it. */
  name: string;
  /** A saved spec is in force, so a per-card workflow choice does not apply. */
  saved: boolean;
  /** Where it comes from, in words: "saved for this project", "your default, saved for every project". */
  from: string;
}

export function describeWorkflowInForce(res: WorkflowSpecResponse, scope: "project" | "default" | "package"): WorkflowInForce {
  if (res.offline) return { name: res.spec.name, saved: false, from: "not saved" };
  if (res.source === "inherited" && res.inheritedFrom === "default") {
    return { name: res.spec.name, saved: true, from: "your default, saved for every project" };
  }
  if (scope === "package" && res.source !== "inherited" && (res.saved || res.source === "saved")) {
    return { name: res.spec.name, saved: true, from: "saved for this card" };
  }
  if (res.saved || res.source === "saved" || res.source === "inherited") {
    return { name: res.spec.name, saved: true, from: scope !== "default" ? "saved for this project" : "your default, saved for every project" };
  }
  return { name: res.spec.name, saved: false, from: "not saved yet" };
}

export function workflowInForceKey(projectId: string | null | undefined) {
  return ["workflow-in-force", projectId ?? "default"] as const;
}

/** The workflow in force for a project's new cards, or for work with no project when none is given. */
export function useWorkflowInForce(projectId: string | null | undefined, enabled = true) {
  const scope = projectId ? "project" : "default";
  return useQuery({
    queryKey: workflowInForceKey(projectId),
    queryFn: async () =>
      describeWorkflowInForce(await workflowApi.getSpec(projectId ? { scope: "project", id: projectId } : undefined), scope),
    staleTime: 30_000,
    enabled,
  });
}
