import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { api } from "../../../api/client.js";
import type { AgentFigure, ScramSummary } from "../../../api/types.js";
import { liveFallback } from "../../../lib/live.js";
import { coreCards } from "./model.js";
import { buildShift } from "./shift.js";
import { useShift } from "./useShift.js";

const refresh = () => liveFallback(30_000);

/** Keep one reading while switching between the picture and its text alternative. */
export function usePoolWork(enabled: boolean, member: string | undefined, presenting: boolean, figures: readonly AgentFigure[] | undefined, scrams: readonly ScramSummary[] | undefined, now: number, currentFigures: boolean) {
  const own = enabled && !presenting && member !== undefined;
  const packages = useQuery({ queryKey: ["packages", "plant", member], queryFn: () => api.packages(), enabled: own, refetchInterval: refresh });
  const inbox = useQuery({ queryKey: ["inbox", member ?? "", "badge"], queryFn: () => api.inbox(), enabled: own, refetchInterval: refresh });
  const runs = useQuery({ queryKey: ["active-runs", "plant", member], queryFn: () => api.activeRuns(), enabled: own, refetchInterval: refresh });
  const history = useShift(own ? member : undefined);
  const log = own ? history.data : undefined;
  // A refresh can complete between ticks of the floor clock.
  const through = Math.max(now, log?.readAt ?? 0);
  const items = own ? inbox.data?.items : undefined;
  const packagesFailed = own && (packages.isError || packages.failureCount > 0);
  const cards = useMemo(() => enabled ? coreCards({
    figures: figures ?? [], packages: own ? packages.data : undefined, inbox: items, runs: own ? runs.data : undefined, scrams, currentFigures, packagesFailed,
  }) : [], [enabled, figures, own, packages.data, items, runs.data, scrams, currentFigures, packagesFailed]);
  // A package refresh can beat the event invalidation (or arrive on its own).
  // Ask once for a newly accepted set, never poll for an undated acceptance.
  const previous = useRef<{ member: string; accepted: Set<string> } | undefined>(undefined);
  const { refetch } = history;
  useEffect(() => {
    if (!own || !packages.data) {
      previous.current = undefined;
      return;
    }
    const accepted = new Set(packages.data.filter((p) => p.status === "accepted").map((p) => p.id));
    const was = previous.current;
    previous.current = { member, accepted };
    if (was?.member === member && [...accepted].some((id) => !was.accepted.has(id))) {
      void refetch({ cancelRefetch: false });
    }
  }, [member, own, packages.data, refetch]);
  const shift = useMemo(() => log && through > log.from ? buildShift(log.events, cards, log.from, through) : undefined, [log, cards, through]);
  return {
    cards, items, shift, through,
    signedOut: member === undefined,
    loading: own && (packages.isLoading || inbox.isLoading),
    historyFailed: own && history.isError,
    inboxFailed: own && (inbox.isError || inbox.failureCount > 0),
    cardWarning: packagesFailed || (own && (runs.isError || runs.failureCount > 0))
      ? "Card or run data may be missing or out of date." : undefined,
  };
}
