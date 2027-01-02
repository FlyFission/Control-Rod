import { useCallback, useEffect, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "../../api/client.js";
import type { CrEvent } from "../../api/types.js";
import { type DecisionLog, decisionLog } from "./model.js";

/** The server's page size for the chain (GET /events). A shorter page is the last one. */
export const EVENT_PAGE = 500;
/** How many pages are read by themselves on opening, and again on each press of "Look further back". */
export const PAGES_PER_LOOK = 4;

/** Every event after `head`, oldest first. */
async function eventsSince(head: number): Promise<CrEvent[]> {
  const out: CrEvent[] = [];
  for (;;) {
    const page = await api.eventsAfter(out.at(-1)?.seq ?? head);
    out.push(...page);
    if (page.length < EVENT_PAGE) return out;
  }
}

export interface DecisionLogRead {
  log: DecisionLog;
  /** Nothing can be shown yet. */
  loading: boolean;
  /** The history could not be read at all. */
  failed: boolean;
  /** Parts that could not be read or refreshed, in words; the rest still shows. */
  problems: string[];
  /** When the oldest entry read so far was recorded; undefined for an empty history. */
  oldest: string | undefined;
  /** Backward pagination has reached the beginning. Freshness is tracked separately. */
  complete: boolean;
  newestUnavailable: boolean;
  hasEvents: boolean;
  reading: boolean;
  lookFurther: () => void;
  retry: () => void;
}

/**
 * Reads what the log is made of. Entries on the chain never change, so older pages are read once and
 * kept; only what was appended since is read again when the event stream says something happened
 * (lib/live.ts invalidates every "events", "inbox" and "packages" read).
 */
export function useDecisionLog(): DecisionLogRead {
  const history = useInfiniteQuery({
    queryKey: ["decision-history"],
    queryFn: ({ pageParam }) => api.eventsBefore(pageParam),
    initialPageParam: 0,
    getNextPageParam: (last: CrEvent[]) => (last.length < EVENT_PAGE ? undefined : last.at(-1)?.seq),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  });
  const { fetchNextPage, hasNextPage, isFetching, isFetchNextPageError } = history;
  const pages = history.data?.pages;
  const head = pages ? (pages[0]?.[0]?.seq ?? 0) : undefined;
  const fresh = useQuery({ queryKey: ["events", "after", head], queryFn: () => eventsSince(head!), enabled: head !== undefined });
  const inbox = useQuery({ queryKey: ["inbox", "decision-log"], queryFn: () => api.inbox() });
  const packages = useQuery({ queryKey: ["packages"], queryFn: api.packages });

  const [wanted, setWanted] = useState(PAGES_PER_LOOK);
  const read = pages?.length ?? 0;
  useEffect(() => {
    if (read > 0 && read < wanted && hasNextPage && !isFetching && !isFetchNextPageError) void fetchNextPage();
  }, [read, wanted, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);
  const lookFurther = useCallback(() => {
    setWanted(read + PAGES_PER_LOOK);
    // After a failed page the effect waits for this press, so an unreachable server is not asked in a loop.
    if (isFetchNextPageError) void fetchNextPage();
  }, [read, isFetchNextPageError, fetchNextPage]);

  const complete = pages !== undefined && !hasNextPage;
  const events = useMemo(() => [...(pages ?? []).flat(), ...(fresh.data ?? [])], [pages, fresh.data]);
  const log = useMemo(
    () =>
      decisionLog({
        events,
        complete,
        eventsCurrent: fresh.isSuccess,
        inboxCurrent: inbox.isSuccess,
        packagesCurrent: packages.isSuccess,
        waiting: inbox.data && { mine: inbox.data.items, others: inbox.data.waiting_on_others },
        packages: packages.data,
      }),
    [events, complete, fresh.isSuccess, inbox.isSuccess, packages.isSuccess, inbox.data, packages.data],
  );

  const problems = [
    ...(inbox.isError ? [inbox.data ? "The Inbox could not be refreshed. Open decisions may be out of date." : "The Inbox could not be read, so open decisions are missing here."] : []),
    ...(fresh.isError ? ["The newest entries could not be read, so the latest decisions may be missing."] : []),
    ...(packages.isError ? [packages.data ? "The cards could not be refreshed. Titles and versions may be out of date." : "The cards could not be read, so titles and later changes may be missing."] : []),
    ...(isFetchNextPageError ? ["Older entries could not be read."] : []),
  ];
  const retry = () => {
    if (history.isError && !pages) void history.refetch();
    if (inbox.isError) void inbox.refetch();
    if (fresh.isError) void fresh.refetch();
    if (packages.isError) void packages.refetch();
    if (isFetchNextPageError) void fetchNextPage();
  };
  return {
    log,
    // The open list comes first, so nothing is called empty before the Inbox has answered either way.
    loading: (pages === undefined && !history.isError) || inbox.isLoading || packages.isLoading || (head !== undefined && fresh.isLoading),
    failed: history.isError && !pages,
    problems,
    oldest: (pages?.findLast((page) => page.length > 0)?.at(-1) ?? fresh.data?.[0])?.at,
    newestUnavailable: fresh.isError,
    hasEvents: events.length > 0,
    complete,
    reading: history.isFetching,
    lookFurther,
    retry,
  };
}
