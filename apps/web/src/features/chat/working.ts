import { running } from "./session.js";
import type { Turn } from "./client.js";

/**
 * Whether an assistant is known to be working on this answer right now. A question still being sent,
 * one being stopped, a table look-up (no assistant is asked) and a lost or retried connection are not.
 */
export function atWork(live: { turn: Turn; status: string; stopping: boolean; disconnected?: boolean } | undefined): boolean {
  return !!live && running(live.turn) && live.turn.turnId !== "" && !live.turn.lookup &&
    !live.stopping && !live.disconnected && live.status !== "Reconnecting";
}
