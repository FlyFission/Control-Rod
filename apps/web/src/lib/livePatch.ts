/**
 * Applying the stream's data-carrying frames to what the page already holds, so an open view shows
 * a new log line or agent event without reading it again. Pure functions over cached query data:
 * each answers the next data, `undefined` when the frame is already held, or "gap" when the held
 * data does not end where the frame begins (a frame was missed, or the cache is from before a trim
 * it cannot follow). On a gap the caller reads the view again, so a missed frame costs one read.
 */

/** A run log as GET .../log answers it, with the line cursor from its x-controlrod-log-total header. */
export interface RunLogData {
  lines: string[];
  /** Lines this run has ever stored, as of this data. Absent from a server without cursors: such data is never patched. */
  total?: number;
}

/** The `run-log` frame (services/api/src/live-frames.ts RunLogNotice, without the organization). */
export interface RunLogFrame {
  runId: string;
  packageId: string;
  from: number;
  total: number;
  stored: number;
  marker?: string;
  lines?: string[];
}

export type Patched<T> = T | undefined | "gap";

/**
 * The log after a frame. Appends the frame's lines and, when the server's stored log was trimmed,
 * trims the same way: the marker line first, then the newest `stored - 1` lines.
 */
export function patchRunLog(held: RunLogData | undefined, frame: RunLogFrame): Patched<RunLogData> {
  if (held === undefined) return undefined;
  if (typeof held.total !== "number") return "gap";
  if (held.total >= frame.total) return undefined;
  if (held.total !== frame.from || !Array.isArray(frame.lines)) return "gap";
  const marked = frame.marker !== undefined && held.lines.length > 0 && held.lines[0] === frame.marker;
  const body = marked ? held.lines.slice(1) : held.lines;
  const combined = body.concat(frame.lines);
  let lines: string[];
  if (frame.marker !== undefined) {
    const keep = frame.stored - 1;
    if (combined.length < keep) return "gap";
    lines = [frame.marker, ...combined.slice(combined.length - keep)];
  } else {
    if (marked || combined.length !== frame.stored) return "gap";
    lines = combined;
  }
  return { ...held, lines, total: frame.total };
}

export type SeqEvent<E = unknown> = { seq: number; event: E };

/** The events a `run-activity` frame carries, in sequence order, ending at `maxSeq`. */
export interface RunActivityFrame<E = unknown> {
  runId: string;
  packageId: string;
  maxSeq: number;
  events?: SeqEvent<E>[];
}

/** The events after a frame, for a list that holds every event from the first (`run-events`, `card-run-events`). */
export function patchEventList<E>(held: readonly SeqEvent<E>[] | undefined, frame: RunActivityFrame<E>): Patched<SeqEvent<E>[]> {
  if (held === undefined) return undefined;
  const last = held.at(-1)?.seq ?? 0;
  if (last >= frame.maxSeq) return undefined;
  const events = frame.events;
  if (!events || events.length === 0) return "gap";
  const fresh = events.filter((e) => e.seq > last);
  if (fresh[0]?.seq !== last + 1) return "gap";
  for (let i = 1; i < fresh.length; i++) if (fresh[i]!.seq !== fresh[i - 1]!.seq + 1) return "gap";
  return [...held, ...fresh];
}

/** The same for a transcript window (`run-transcript`), which may start anywhere but must end where the frame begins. */
export function patchTranscript<E, T extends { events: SeqEvent<E>[] }>(held: T | undefined, frame: RunActivityFrame<E>): Patched<T> {
  if (held === undefined) return undefined;
  const last = held.events.at(-1)?.seq;
  if (last === undefined) return "gap";
  const next = patchEventList(held.events, frame);
  if (next === undefined || next === "gap") return next;
  return { ...held, events: next };
}

/** The same for a full read with a failure flag (`card-run-events`, lib/usage.ts RunEventsRead). A failed read is never patched. */
export function patchEventsRead<E, T extends { events: SeqEvent<E>[]; failed: boolean }>(held: T | undefined, frame: RunActivityFrame<E>): Patched<T> {
  if (held === undefined) return undefined;
  if (held.failed) return "gap";
  const next = patchEventList(held.events, frame);
  if (next === undefined || next === "gap") return next;
  return { ...held, events: next };
}

/** The last event sequence a cached event view holds, whatever its shape; undefined when it holds none. */
export function lastSeqOf(data: unknown): number | undefined {
  const list = Array.isArray(data) ? data : (data as { events?: unknown } | undefined)?.events;
  if (!Array.isArray(list)) return undefined;
  const seq = (list.at(-1) as { seq?: unknown } | undefined)?.seq;
  return typeof seq === "number" ? seq : undefined;
}
