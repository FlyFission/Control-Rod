import type { WorkPackage } from "../api/types.js";

export interface WaitingOn {
  id: string;
  /** The card's title, or its id when this viewer's list does not have it. */
  title: string;
  /** That card was closed: this one will not start until it is reopened and accepted, or the link is removed. */
  closed?: boolean;
}

/**
 * The cards this one waits for: each `depends_on` whose card is not accepted yet, in the order the
 * card names them. The server starts the work only once all of them are accepted (work.ts,
 * dependenciesReady). A finished card waits for nothing.
 */
export function waitingOn(pkg: WorkPackage, all: readonly WorkPackage[]): WaitingOn[] {
  if (pkg.status === "accepted" || pkg.status === "closed") return [];
  const byId = new Map(all.map((p) => [p.id, p]));
  const out: WaitingOn[] = [];
  for (const d of pkg.depends_on ?? []) {
    const dep = byId.get(d.package_id);
    if (dep?.status === "accepted") continue;
    out.push({ id: d.package_id, title: dep?.title?.trim() || d.package_id, ...(dep?.status === "closed" ? { closed: true } : {}) });
  }
  return out;
}

/** "Add the login page", "Add the login page and 2 more". */
export function waitingOnText(list: readonly WaitingOn[]): string {
  if (list.length === 0) return "";
  const first = list[0]!.title;
  return list.length === 1 ? first : `${first} and ${list.length - 1} more`;
}
