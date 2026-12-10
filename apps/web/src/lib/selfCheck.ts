/**
 * A project whose Drafting and Agent check columns name the same agent has that agent check its own
 * work. It is allowed (the checker still works blind, in a fresh context), but a second agent from
 * another maker catches the mistakes the first one is blind to, which is the point of the check. The
 * Dec 5 scoreboard ran ten cards on such a project without anyone noticing, so the board says so in
 * one line and offers the one press that fixes it.
 */
export interface SelfCheck {
  /** The agent that both writes and checks. */
  agent: string;
  /** Another agent that is ready on this machine, to check instead; undefined when none is ready. */
  instead?: string;
}

/**
 * Whether the author checks its own work, and which ready agent could check instead. `ready` is the
 * daemon's report of agents that can take work now; `choosable` lists, in the picker's order, the
 * agents the column picker offers on this machine. A ready agent the picker does not offer is never
 * suggested, so the press always lands on a choice the picker shows.
 */
export function selfCheck(author: string | undefined, checker: string | undefined, ready: readonly string[], choosable: readonly string[]): SelfCheck | null {
  if (!author || !checker || author !== checker) return null;
  const instead = choosable.find((a) => a !== author && ready.includes(a));
  return instead ? { agent: author, instead } : { agent: author };
}
