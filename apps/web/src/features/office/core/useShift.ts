import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../api/client.js";
import type { CrEvent } from "../../../api/types.js";

const HOURS = 12;
/** A page is up to 500 events. A shift longer than this many pages starts where the last page did. */
const PAGES = 12;
const REFRESH_MS = 30_000;

export interface ShiftLog { from: number; events: CrEvent[] }

/** Keep the same time and page limits on incremental reads as on the first load. */
export function trimShift(log: ShiftLog, now: number): ShiftLog {
  const from = Math.max(log.from, now - HOURS * 3_600_000);
  const recent = log.events.filter((e) => Date.parse(e.at) >= from);
  const events = recent.slice(-PAGES * 500);
  return { from: events.length < recent.length ? Date.parse(events[0]!.at) : from, events };
}

interface Cursor extends ShiftLog {
  head: number;
  readAt: number;
}

/** Both endpoints use exclusive sequence cursors. A full page may have a successor. */
export async function readShift(cached: Cursor | undefined, signal: AbortSignal): Promise<Cursor> {
  // Zero means latest on the backward endpoint, but oldest on the forward one.
  const previous = cached && cached.head > 0 ? cached : undefined;
  let from = previous?.from ?? Date.now() - HOURS * 3_600_000;
  let cursor = previous?.head ?? 0;
  const batch: CrEvent[] = [];
  for (let page = 0; page < PAGES; page++) {
    signal.throwIfAborted();
    const rows = previous ? await api.eventsAfter(cursor) : await api.eventsBefore(cursor);
    signal.throwIfAborted();
    const last = rows.at(-1);
    if (!last) break;
    if (previous ? last.seq <= cursor : cursor && last.seq >= cursor) break;
    batch.push(...rows);
    cursor = last.seq;
    if (rows.length < 500 || (!previous && (cursor <= 1 || Date.parse(last.at) < from))) break;
    if (!previous && page === PAGES - 1) from = Math.max(from, Date.parse(last.at));
  }
  const events = previous ? [...previous.events, ...batch] : batch.reverse();
  const readAt = Date.now();
  return { head: events.at(-1)?.seq ?? previous?.head ?? 0, readAt, ...trimShift({ from, events }, readAt) };
}

/** Live events invalidate this key along with packages. Never reuse another viewer's cursor. */
export function useShift(member: string | undefined) {
  const client = useQueryClient();
  const queryKey = ["events", "plant", member] as const;
  return useQuery({
    queryKey,
    enabled: member !== undefined,
    gcTime: 0,
    retry: false,
    refetchInterval: REFRESH_MS,
    queryFn: ({ signal }) => readShift(client.getQueryData<Cursor>(queryKey), signal),
  });
}
