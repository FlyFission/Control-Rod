import { createHash } from "node:crypto";
import type { Citation, TextSource } from "./evidence.js";

export interface TableCell extends Citation {
  row: number;
  column: number;
  keyHeader: string;
  rowKey: string;
  header: string;
  label: string;
  unit: string | null;
}

export interface CellDependency {
  cellId: string;
  claimId: string;
  blockId: string;
  proposalId?: string;
}

type ReadGrant = (sourceId: string, revision: string) => boolean;
type Change =
  | { kind: "added"; after: TableCell }
  | { kind: "removed"; before: TableCell }
  | { kind: "changed"; before: TableCell; after: TableCell };

function digest(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

function identifier(text: string) {
  return !!text && text === text.trim() && text.length <= 512 && !/[\p{Cc}\p{Cs}]/u.test(text);
}

/** Strict, unquoted UTF-8 TSV. Row 1 contains labels with optional explicit
 * bracketed units. Column 1 contains unique keys. Never infer, parse, round or
 * convert a value. Any structural ambiguity rejects the entire snapshot. */
export function readTable(source: TextSource, mayRead: ReadGrant): TableCell[] | null {
  if (!identifier(source.id) || !identifier(source.revision) || mayRead(source.id, source.revision) !== true)
    return null;
  if (
    !identifier(source.title) ||
    [source.lineage, source.date, source.authority].some((field) => field !== undefined && !identifier(field)) ||
    Buffer.byteLength(source.text) > 1_000_000 ||
    /["\p{Cs}\u2028\u2029]/u.test(source.text)
  )
    return null;
  // Include an overflow slot beyond a possible trailing newline. A blank row
  // at the limit must never hide additional data that follows it.
  const lines = source.text.split(/\r\n?|\n/, 2003);
  if (lines.at(-1) === "") lines.pop();
  if (lines.length < 2 || lines.length > 2001) return null;

  const labels = new Set<string>();
  const headers = lines[0]!.split("\t", 66);
  if (headers.length < 2 || headers.length > 65 || (lines.length - 1) * (headers.length - 1) > 10_000) return null;
  const keyHeader = headers[0]!;
  const columns = [];
  for (const header of headers) {
    if (!identifier(header)) return null;
    const parts = /^([^\[\]]+?)(?: \[([^\[\]]+)\])?$/.exec(header);
    if (!parts || !identifier(parts[1]!) || labels.has(parts[1]!)) return null;
    const label = parts[1]!;
    const unit = parts[2] ?? null;
    if (unit !== null && (!identifier(unit) || header === keyHeader)) return null;
    labels.add(label);
    columns.push({ header, label, unit });
  }

  const sourceDigest = digest(source.text);
  const cells: TableCell[] = [];
  const keys = new Set<string>();
  for (let index = 1; index < lines.length; index++) {
    const fields = lines[index]!.split("\t", columns.length + 1);
    const rowKey = fields[0]!;
    if (fields.length !== columns.length || !identifier(rowKey) || keys.has(rowKey)) return null;
    keys.add(rowKey);
    for (let c = 1; c < columns.length; c++) {
      const quote = fields[c]!;
      if (!quote.trim() || quote.length > 2048 || /\p{Cc}/u.test(quote)) return null;
      const row = index + 1,
        column = c + 1;
      const ref = {
        sourceId: source.id,
        revision: source.revision,
        title: source.title,
        authority: source.authority ?? "Attached text",
        date: source.date ?? null,
        historical: source.historical ?? false,
        digest: sourceDigest,
        excerptDigest: digest(quote),
        locator: "R" + row + "C" + column,
        row,
        column,
        keyHeader,
        rowKey,
        ...columns[c]!,
      };
      const id = "cell_" + digest(JSON.stringify([ref, source.lineage ?? source.id]));
      cells.push({ ...ref, id, quote });
    }
  }
  return cells;
}

function identity(cell: TableCell) {
  return JSON.stringify([cell.keyHeader, cell.rowKey, cell.label]);
}

/** Pure preview for one source. Each dependency pins a prior cell. Unchanged
 * values get candidate replacement locators, never silent citation rewrites.
 * Operations on a hypothesis remain distinct from a source revision. */
export function compareTables(
  before: TextSource,
  after: TextSource,
  dependencies: readonly CellDependency[],
  mayRead: ReadGrant,
  kind: "revision" | "hypothesis" = "revision",
) {
  if (
    (kind !== "hypothesis" && kind !== "revision") ||
    before.id !== after.id ||
    before.lineage !== after.lineage ||
    before.revision === after.revision ||
    dependencies.length > 50_000 ||
    after.historical
  )
    return null;
  const previous = readTable(before, mayRead);
  const current = readTable(after, mayRead);
  if (!previous || !current) return null;

  const pending = new Map(current.map((cell) => [identity(cell), cell]));
  const changes: Change[] = [];
  const relocations: { before: TableCell; after: TableCell }[] = [];
  const invalid = new Set<string>();
  const pinned = new Set(previous.map((cell) => cell.id));
  for (const old of previous) {
    const key = identity(old);
    const replacement = pending.get(key);
    pending.delete(key);
    if (!replacement) {
      changes.push({ kind: "removed", before: old });
    } else if (
      old.quote !== replacement.quote ||
      old.unit !== replacement.unit ||
      old.authority !== replacement.authority ||
      old.date !== replacement.date ||
      old.historical !== replacement.historical
    ) {
      changes.push({ kind: "changed", before: old, after: replacement });
    } else {
      relocations.push({ before: old, after: replacement });
      continue;
    }
    invalid.add(old.id);
  }
  for (const added of pending.values()) changes.push({ kind: "added", after: added });

  const claims = new Set<string>(),
    blocks = new Set<string>(),
    proposals = new Set<string>();
  for (const link of dependencies) {
    if (
      !pinned.has(link.cellId) ||
      !identifier(link.claimId) ||
      !identifier(link.blockId) ||
      (link.proposalId !== undefined && !identifier(link.proposalId))
    )
      return null;
    if (invalid.has(link.cellId)) claims.add(link.claimId);
  }
  // A claim may use several cells. Every dependent block and proposal needs
  // review, even if its own edge references an unchanged cell of that claim.
  for (const link of dependencies) if (claims.has(link.claimId)) blocks.add(link.blockId);
  for (const link of dependencies) if (blocks.has(link.blockId) && link.proposalId) proposals.add(link.proposalId);
  return {
    kind,
    changes,
    relocations,
    invalidatedCells: [...invalid],
    affected: { claims: [...claims], blocks: [...blocks], proposals: [...proposals] },
  };
}
