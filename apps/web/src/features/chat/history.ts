import { useContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../../api/client.js";
import { WorkspaceProjectUser } from "../../lib/projects.js";
import { sessionGeneration, stillCurrent } from "../../lib/session.js";
import { chat } from "./client.js";
import { filingOf, isFiled, learnPlaces, placement, type Origin, type Space } from "./threads.js";

/** Recent chats, with each one's place learned before anything is grouped. */
export function useHistory(enabled = true) {
  const user = useContext(WorkspaceProjectUser);
  return useQuery({
    queryKey: ["chat", "history"], enabled, retry: false,
    queryFn: async () => {
      const generation = sessionGeneration();
      const data = await chat.history();
      if (user && stillCurrent(generation)) {
        learnPlaces(user, data.threads);
        void handOver(user, data.threads.map(t => t.id));
      }
      return data;
    },
  });
}

async function file(user: string, id: string, scope: string, origin?: Origin) {
  const place = filingOf(scope, origin);
  if (!place) return;
  const generation = sessionGeneration();
  const kept = await chat.place(id, place).catch((error: unknown) => {
    // The request a side chat came from can be gone. The chat still belongs to its project.
    if (origin && error instanceof ApiError && error.status === 404) return chat.place(id, filingOf(scope)!);
    throw error;
  });
  if (stillCurrent(generation)) learnPlaces(user, [{ id, place: kept }]);
}

// Chats filed before the server kept places are known only to the browser that filed
// them. Each is handed over once per visit, one at a time.
const tried = new Set<string>();
async function handOver(user: string, ids: string[]) {
  const generation = sessionGeneration();
  for (const id of ids) {
    const local = placement({ user }, id);
    const once = JSON.stringify([user, id]);
    if (!local || isFiled(user, id) || tried.has(once)) continue;
    tried.add(once);
    try { await file(user, id, local.scope, local.origin); } catch { /* The browser's copy still groups it here. */ }
    if (!stillCurrent(generation)) return;
  }
}

/** File a chat that was just opened. Resolves to whether the server kept its project and any link back. */
export async function fileNewThread(space: Space, id: string, origin?: Origin) {
  try {
    if (origin && !isFiled(space.user, origin.thread)) {
      // The chat it came from can be a side chat itself. A chat is filed once, so its own link goes with it.
      const parent = placement(space, origin.thread);
      await file(space.user, origin.thread, parent?.scope ?? space.scope, parent?.origin);
    }
    // A side chat of a chat filed elsewhere is kept here, without the link.
    const linked = origin && placement(space, origin.thread)?.scope === space.scope ? origin : undefined;
    await file(space.user, id, space.scope, linked);
    const saved = isFiled(space.user, id) ? placement(space, id) : undefined;
    return saved?.scope === space.scope && saved.origin?.turn === origin?.turn;
  } catch { return false; }
}
