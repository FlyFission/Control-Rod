import type { DiffLine } from "./diff.js";

/**
 * One side-by-side row in a split diff view.
 *
 * - Context lines appear on both `left` and `right` with their shared `leftIndex === rightIndex`.
 * - Adjacent `del` and `add` runs are paired row-for-row; any excess lines on either side leave the
 *   opposite side `undefined`.
 * - Note lines (such as `\ No newline at end of file`) occupy a full-width `note` row.
 */
export interface SplitRow {
  left?: DiffLine | undefined;
  right?: DiffLine | undefined;
  /** Index of `left` in the input `lines` array, when `left` is present. */
  leftIndex?: number | undefined;
  /** Index of `right` in the input `lines` array, when `right` is present. */
  rightIndex?: number | undefined;
  /** Full-width hunk note (e.g. `\ No newline at end of file`). */
  note?: DiffLine | undefined;
  /** Index of `note` in the input `lines` array, when `note` is present. */
  noteIndex?: number | undefined;
}

/**
 * Pairs a hunk's unified `DiffLine` sequence into side-by-side rows for split diff rendering.
 * Consecutive `del` lines immediately followed by consecutive `add` lines are zipped together.
 */
export function pairDiffLines(lines: readonly DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (line.kind === "ctx") {
      rows.push({ left: line, right: line, leftIndex: i, rightIndex: i });
      i++;
      continue;
    }

    if (line.kind === "note") {
      rows.push({ note: line, noteIndex: i });
      i++;
      continue;
    }

    if (line.kind === "del") {
      const delStart = i;
      while (i < lines.length && lines[i]!.kind === "del") i++;
      const delCount = i - delStart;

      const addStart = i;
      while (i < lines.length && lines[i]!.kind === "add") i++;
      const addCount = i - addStart;

      const span = Math.max(delCount, addCount);
      for (let k = 0; k < span; k++) {
        const hasLeft = k < delCount;
        const hasRight = k < addCount;
        rows.push({
          left: hasLeft ? lines[delStart + k] : undefined,
          right: hasRight ? lines[addStart + k] : undefined,
          leftIndex: hasLeft ? delStart + k : undefined,
          rightIndex: hasRight ? addStart + k : undefined,
        });
      }
      continue;
    }

    // Pure `add` line not preceded by a `del` run.
    rows.push({ left: undefined, right: line, leftIndex: undefined, rightIndex: i });
    i++;
  }

  return rows;
}
