import type { WorkPackage, WorkspaceProject } from "../api/types.js";
import { packageMatchesScope } from "./projects.js";
import type { EngineeringMode } from "./mode.js";
import { readString, writeString } from "./storage.js";

// Store only navigation hints. Names and targets always come from the current viewer's package list.
const key = (user: string) => "cr.recentCards.v1:" + encodeURIComponent(user);
const limit = 8;

export function recentIds(user: string | undefined): string[] {
  if (!user) return [];
  try {
    const raw: unknown = JSON.parse(readString(key(user)) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.filter((id): id is string => typeof id === "string" && !!id))].slice(0, limit);
  } catch {
    return [];
  }
}

export function rememberRecent(user: string | undefined, id: string) {
  if (!user || !id) return;
  writeString(key(user), JSON.stringify([id, ...recentIds(user).filter(other => other !== id)].slice(0, limit)));
}

export function recentCards(packages: readonly WorkPackage[], user: string | undefined,
  mode: EngineeringMode, project: WorkspaceProject | null, current?: string): string[] {
  if (!user || (project && project.mode !== mode)) return [];
  const eligible = new Set(packages.filter(p => p.id !== current && p.status !== "accepted" &&
    p.status !== "closed" && packageMatchesScope(p, mode, project)).map(p => p.id));
  return recentIds(user).filter(id => eligible.has(id)).slice(0, 3);
}
