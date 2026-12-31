import { useContext, useMemo } from "react";
import { useMode } from "../../lib/mode.js";
import { useActiveProject, WorkspaceProjectUser } from "../../lib/projects.js";
import { readSession, readString, writeSession, writeString } from "../../lib/storage.js";

export type Origin = { thread: string; turn: string };
export type Space = { user: string; scope: string };
type Placement = { scope: string; origin: Origin | undefined; tabOnly: boolean };
type Summary = { id: string; title: string };

declare module "@tanstack/react-router" {
  interface HistoryState {
    sideChat?: Origin & Space;
    showRequest?: Origin & Space;
  }
}

export function useThreadSpace() {
  const user = useContext(WorkspaceProjectUser);
  const project = useActiveProject();
  const mode = useMode();
  const scope = JSON.stringify([mode, project?.id ?? ""]);
  const space = useMemo(() => user ? { user, scope } : undefined, [user, scope]);
  return { name: project?.name ?? "Workspace", space };
}

function key(space: Space, id: string) {
  return "cr.thread.v1:" + JSON.stringify([space.user, id]);
}

export function isOrigin(value: Partial<Origin> | undefined): value is Origin {
  return typeof value?.thread === "string" && !!value.thread && typeof value.turn === "string" && !!value.turn;
}

function decode(raw: string | undefined, id: string, tabOnly: boolean): Placement | undefined {
  if (!raw) return;
  try {
    const data = JSON.parse(raw);
    if (typeof data?.scope !== "string" || !data.scope) return;
    const value = data.origin;
    const origin = isOrigin(value) && value.thread !== id ? { thread: value.thread, turn: value.turn } : undefined;
    return { scope: data.scope, origin, tabOnly };
  } catch { return; }
}

export function placement(space: Space, id: string): Placement | undefined {
  const storage = key(space, id);
  return decode(readString(storage), id, false) ?? decode(readSession(storage), id, true);
}

export function draftScope(space: Space | undefined, thread: string, pending?: Origin) {
  return JSON.stringify([space?.scope, thread, pending?.thread, pending?.turn]);
}

function store(space: Space, id: string, origin?: Origin) {
  const storage = key(space, id);
  const value = JSON.stringify({ scope: space.scope, origin });
  writeString(storage, value);
  if (readString(storage) !== value) writeSession(storage, value);
}

// Store only navigation IDs. Never assign a project just because a chat was viewed.
export function rememberThread(space: Space, id: string, source?: Origin) {
  const origin = source && source.thread !== id ? { thread: source.thread, turn: source.turn } : undefined;
  if (origin) {
    const parent = placement(space, origin.thread);
    if (parent && parent.scope !== space.scope) return false;
    if (!parent) store(space, origin.thread);
  }
  store(space, id, origin);
  const saved = placement(space, id);
  return saved?.scope === space.scope && saved.origin?.thread === origin?.thread && saved.origin?.turn === origin?.turn;
}

// History is already in activity order. Keep families together in order of
// their most recently touched member. Only render IDs returned by History.
export function families(space: Space, threads: Summary[]) {
  const other: Summary[] = [];
  const local = new Map<string, Summary & { origin: Origin | undefined }>();
  for (const t of threads) {
    const p = placement(space, t.id);
    if (!p) other.push(t);
    else if (p.scope === space.scope) local.set(t.id, { ...t, origin: p.origin });
  }
  const children = new Map<string, string[]>();
  for (const { id, origin } of local.values()) {
    if (origin) children.set(origin.thread, [...(children.get(origin.thread) ?? []), id]);
  }
  const rows: (Summary & { depth: number; missing: boolean; count: number })[] = [];
  const seen = new Set<string>();
  function visit(id: string, depth: number) {
    if (seen.has(id)) return;
    seen.add(id);
    const item = local.get(id)!;
    const next = children.get(id) ?? [];
    rows.push({ ...item, depth, missing: !!item.origin && !depth, count: next.length });
    for (const child of next) visit(child, depth + 1);
  }
  for (const item of local.values()) {
    if (seen.has(item.id)) continue;
    let root = item;
    const path = new Set<string>();
    while (root.origin && local.has(root.origin.thread) && !path.has(root.id)) {
      path.add(root.id);
      root = local.get(root.origin.thread)!;
    }
    visit(root.id, 0);
  }
  return { rows, other };
}
