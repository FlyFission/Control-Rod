import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import type { RuntimeStatus, UsageLimitsView } from "../api/types.js";
import { agentLabel } from "./council.js";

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
  formatTime: (iso: string) => string = localTime,
): string | undefined {
  const name = agentLabel(agent);
  const spent = usedUp?.find((u) => u.agent === agent);
  if (spent) {
    return role === "checker"
      ? `${name}'s usage limit is used up until ${formatTime(spent.until)}, so another agent checks new work until then.`
      : `${name}'s usage limit is used up until ${formatTime(spent.until)}, so new cards wait until then.`;
  }
  const status = runtimes?.find((r) => r.runtime === agent);
  if (status && !status.ready) {
    return role === "checker"
      ? `${name} isn't ready, so another agent checks new work for now.`
      : `${name} isn't ready, so another agent writes new cards for now.`;
  }
  return undefined;
}

function localTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/** The live note for a chosen agent, from the same reads the control room and the daemon banner use. */
export function useAgentNow(): (agent: string, role: "author" | "checker") => string | undefined {
  const usage = useQuery({ queryKey: ["usage-limits"], queryFn: () => api.usageLimits(), refetchInterval: 60_000 });
  const runtimes = useQuery({ queryKey: ["runtimes"], queryFn: () => api.runtimes(), refetchInterval: 5_000 });
  return (agent, role) => agentNowNote(agent, role, usage.data?.used_up, runtimes.data?.runtimes);
}
