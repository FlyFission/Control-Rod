import { useQuery } from "@tanstack/react-query";
import { liveFallback, usageInterval } from "./live.js";
import { api } from "../api/client.js";
import type { RuntimeStatus, UsageLimitsView } from "../api/types.js";
import { agentLabel } from "./council.js";
import { PRACTICE_NAMES } from "./practice.js";

/**
 * What happens right now to work for a chosen agent, when it isn't what the choice says: the same
 * rules the claim follows. A chosen checker that is used up or not ready is stood in for by another
 * agent; a chosen author that is used up waits for its reset, and one that is not ready is stood in for.
 * Undefined when the chosen agent can take the work.
 */
export function agentNowNote(
  agent: string,
  role: "author" | "checker",
  usedUp: UsageLimitsView["used_up"],
  runtimes: readonly RuntimeStatus[] | undefined,
  partner?: string,
  formatTime: (iso: string) => string = localTime,
): string | undefined {
  const name = agentLabel(agent);
  const spent = usedUp?.find((u) => u.agent === agent);
  const status = runtimes?.find((r) => r.runtime === agent);
  const notReady = status !== undefined && !status.ready;
  // Another agent that can take the work now: ready, not used up, and for a check never the author's.
  // The practice agents never take real work, so they stand in for nobody.
  const spare = (runtimes ?? []).some(
    (r) => r.ready && r.runtime !== agent && r.runtime !== "fake" && !PRACTICE_NAMES[r.runtime] && !usedUp?.some((u) => u.agent === r.runtime) && (role === "author" || r.runtime !== partner),
  );
  if (role === "author") {
    // A chosen author that can't run at all is stood in for; one that is ready but used up holds its cards.
    if (notReady) return spare ? `${name} isn't ready, so another agent writes new cards for now.` : `${name} isn't ready, so new cards wait until an agent is ready.`;
    if (spent) return `${name}'s usage limit is used up until ${formatTime(spent.until)}, so new cards wait until then.`;
    return undefined;
  }
  if (spent) {
    const until = formatTime(spent.until);
    return spare
      ? `${name}'s usage limit is used up until ${until}, so another agent checks new work until then.`
      : `${name}'s usage limit is used up until ${until}, and no other agent is ready, so checks wait until then.`;
  }
  if (notReady) return spare ? `${name} isn't ready, so another agent checks new work for now.` : `${name} isn't ready, so checks wait until an agent is ready.`;
  return undefined;
}

/** Both notes for a writer and checker pair, in one line; undefined when both can take the work. */
export function pairNowNote(note: (agent: string, role: "author" | "checker", partner?: string) => string | undefined, author: string, checker: string): string | undefined {
  const notes = [note(author, "author"), note(checker, "checker", author)].filter(Boolean);
  return notes.length ? notes.join(" ") : undefined;
}

function localTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** The live note for a chosen agent, from the same reads the control room and the daemon banner use. */
export function useAgentNow(): (agent: string, role: "author" | "checker", partner?: string) => string | undefined {
  const usage = useQuery({ queryKey: ["usage-limits"], queryFn: () => api.usageLimits(), refetchInterval: usageInterval(60_000) });
  const runtimes = useQuery({ queryKey: ["runtimes"], queryFn: () => api.runtimes(), refetchInterval: () => liveFallback(5_000) });
  return (agent, role, partner) => agentNowNote(agent, role, usage.data?.used_up, runtimes.data?.runtimes, partner);
}
