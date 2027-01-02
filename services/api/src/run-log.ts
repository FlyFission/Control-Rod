import type { Tx } from "./db/index.js";
import { maskLines, openKeyAfter } from "./secret-mask.js";

/** At most this many raw log lines are kept for a run; past it, the oldest go and a marker says so. */
export const MAX_RUN_LOG_LINES = 5000;
/** One log line keeps at most this many UTF-8 bytes (256 KiB); the rest of the line is cut at a character boundary. */
export const MAX_RUN_LOG_LINE_BYTES = 256 * 1024;
/** A run's stored log (every line, the marker included) holds at most this many UTF-8 bytes (16 MiB); past it, the oldest lines go. */
export const MAX_RUN_LOG_BYTES = 16 * 1024 * 1024;
/** What every marker line starts with. Logs stored before the wording changed start with it too. */
export const LOG_TRIMMED_PREFIX = "[Control Rod kept only the last ";
/** The first line of a run log that went past MAX_RUN_LOG_LINES or MAX_RUN_LOG_BYTES. */
export const LOG_TRIMMED = `${LOG_TRIMMED_PREFIX}part of this log: at most ${MAX_RUN_LOG_LINES - 1} lines and ${MAX_RUN_LOG_BYTES / (1024 * 1024)} MiB, so the earliest lines are gone. The run's events are all kept.]`;

/**
 * A log line cut to MAX_RUN_LOG_LINE_BYTES of UTF-8. The cut falls between characters: it backs up
 * past any continuation bytes, so a multi-byte character or a surrogate pair is kept whole or not at all.
 */
export function cutLogLine(line: string, max = MAX_RUN_LOG_LINE_BYTES): string {
  // A UTF-16 unit is at most 3 bytes, so a line this short cannot be over.
  if (line.length * 3 <= max) return line;
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= max) return line;
  let end = max;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8");
}

// Counts exclude the trim marker. The masking state belongs to the entire stream,
// even after the opening line has fallen out of the retained window.
export interface LogState {
  count: number;
  bytes: number;
  marked: boolean;
  open: boolean;
}

// Old readers still query runs.log directly. Never show them an apparently empty log.
const upgradeNotice = "Run log unavailable in this API version. Upgrade to a version that supports migration 035.";

const size = (lines: string[]) => lines.reduce((n, line) => n + Buffer.byteLength(line), 0);

async function store(c: Tx, id: string, first: number, lines: string[]) {
  if (!lines.length) return;
  // Keep a partial eviction or terminal read from expanding a whole 16 MiB
  // legacy array. Split on either 64 lines or one maximum line's byte budget.
  let start = 0, bytes = 0;
  const starts = lines.map((line, i) => {
    const n = Buffer.byteLength(line);
    if (i - start >= 64 || bytes + n > MAX_RUN_LOG_LINE_BYTES) {
      start = i;
      bytes = 0;
    }
    bytes += n;
    return start;
  });
  await c.query(
    `insert into run_log_chunks (run_id, first_line, lines, bytes)
     select $1, $2::bigint + chunk_start, array_agg(line order by ord), sum(octet_length(line))
       from unnest($3::text[], $4::int[]) with ordinality as t(line,chunk_start,ord) group by chunk_start`,
    [id, first, lines, starts],
  );
}

async function trim(c: Tx, id: string, state: LogState) {
  if (!state.marked && state.count <= MAX_RUN_LOG_LINES && state.bytes <= MAX_RUN_LOG_BYTES) return;
  state.marked = true;
  const room = MAX_RUN_LOG_BYTES - Buffer.byteLength(LOG_TRIMMED);
  const over = () => state.count >= MAX_RUN_LOG_LINES || state.bytes > room;
  while (over()) {
    // Read only sizes for whole chunks. Fetch the text of at most one boundary chunk.
    const { rows } = await c.query<{ first_line: string; line_count: number; bytes: string }>(
      "select first_line, line_count, bytes from run_log_chunks where run_id = $1 order by first_line limit 64",
      [id],
    );
    if (!rows.length) throw new Error("Run log counters disagree with the retained chunks");
    let last = rows[0]!;
    for (const chunk of rows) {
      last = chunk;
      if (state.count - chunk.line_count < MAX_RUN_LOG_LINES && state.bytes - Number(chunk.bytes) <= room) {
        const part = await c.query<{ lines: string[] }>(
          "select lines from run_log_chunks where run_id = $1 and first_line = $2",
          [id, chunk.first_line],
        );
        const lines = part.rows[0]!.lines;
        let drop = 0;
        while (over()) {
          state.bytes -= Buffer.byteLength(lines[drop++]!);
          state.count--;
        }
        await store(c, id, Number(chunk.first_line) + drop, lines.slice(drop));
        break;
      }
      state.count -= chunk.line_count;
      state.bytes -= Number(chunk.bytes);
    }
    await c.query("delete from run_log_chunks where run_id = $1 and first_line <= $2", [id, last.first_line]);
  }
}

/** The caller holds the run row lock until the batch, lease and cursor commit together. */
export async function appendRunLog(
  c: Tx,
  row: { id: string; log_state: LogState | null; log_total: string },
  raw: string[],
  known: string[],
  body: object,
  lease: string,
) {
  const first = Number(row.log_total);
  let state = row.log_state;
  if (!state) {
    const legacy = (await c.query<{ log: string[] }>("select log from runs where id = $1", [row.id])).rows[0]!.log;
    const marked = legacy[0]?.startsWith(LOG_TRIMMED_PREFIX) ?? false;
    if (marked) legacy.shift();
    state = { marked, count: legacy.length, bytes: size(legacy), open: openKeyAfter(legacy) };
    // Runs created before log_total can have a zero cursor and existing lines.
    await store(c, row.id, first - legacy.length, legacy);
  }
  const lines = maskLines(raw, { known, open: state.open }).map((line) => cutLogLine(line));
  state.open = openKeyAfter(raw, state.open);
  state.count += lines.length;
  state.bytes += size(lines);
  await store(c, row.id, first, lines);
  await trim(c, row.id, state);
  const total = first + lines.length;
  await c.query(
    "update runs set log = $2, log_total = $3, log_state = $4, body = $5, lease_expires_at = $6 where id = $1",
    [row.id, state.marked ? [upgradeNotice, LOG_TRIMMED] : [upgradeNotice], total, state, body, lease],
  );
  return { lines, total, stored: state.count + Number(state.marked), marked: state.marked };
}
