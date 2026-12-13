import { createContext, useContext } from "react";

/**
 * Comments a person leaves on lines of a card's change, then sends back to the author as one note.
 * The idea (review comments on a diff that go straight back to the agent) is the most-asked open
 * review request in Zed's tracker (zed-industries/zed#59157). Ideas only, no code (Zed is GPL-3.0).
 * See docs/patterns/zed.md.
 *
 * A comment names a file and a line on one side of the diff, quotes that line, and says what to do.
 * Comments live in this browser tab only (sessionStorage), per card and version, like the draft note.
 */
export interface DiffComment {
  path: string;
  /** Which side's line number: "new" for an added or unchanged line, "old" for a removed one. */
  side: "new" | "old";
  line: number;
  /** The line's text as the diff showed it, so the author sees exactly which line was meant. */
  code: string;
  text: string;
}

/** A decision's reason may be up to 4000 characters (spec Decision.reason); the note keeps under it. */
export const NOTE_MAX = 4000;
const QUOTE_MAX = 80;

const storageKey = (packageId: string, revision: number) => `cr.diff-comments.${packageId}.${revision}`;

function isComment(v: unknown): v is DiffComment {
  if (!v || typeof v !== "object") return false;
  const c = v as Record<string, unknown>;
  return (
    typeof c.path === "string" &&
    (c.side === "new" || c.side === "old") &&
    typeof c.line === "number" &&
    Number.isInteger(c.line) &&
    typeof c.code === "string" &&
    typeof c.text === "string"
  );
}

export function readComments(packageId: string, revision: number): DiffComment[] {
  try {
    const raw = sessionStorage.getItem(storageKey(packageId, revision));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter(isComment) : [];
  } catch {
    return [];
  }
}

export function writeComments(packageId: string, revision: number, comments: readonly DiffComment[]): void {
  try {
    if (comments.length > 0) sessionStorage.setItem(storageKey(packageId, revision), JSON.stringify(comments));
    else sessionStorage.removeItem(storageKey(packageId, revision));
  } catch {
    // Comments are a convenience; storage may be unavailable.
  }
}

/** Where a comment points, in the words the note uses: "src/a.ts line 12" or "src/a.ts removed line 7". */
export function commentPlace(c: Pick<DiffComment, "path" | "side" | "line">): string {
  return `${c.path || "(unnamed file)"} ${c.side === "old" ? "removed line" : "line"} ${c.line}`;
}

function quote(code: string): string {
  const t = code.trim().replace(/\s+/g, " ");
  if (t === "") return "";
  return t.length > QUOTE_MAX ? `${t.slice(0, QUOTE_MAX - 1)}…` : t;
}

/**
 * The send-back note: one numbered item per comment, in file and line order, each with the quoted
 * line. Kept under the note limit: items that do not fit are counted at the end instead.
 */
export function composeNote(comments: readonly DiffComment[], max = NOTE_MAX): string {
  const sorted = [...comments].sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line || a.side.localeCompare(b.side));
  const head = sorted.length === 1 ? "Please fix this, from my comment on the change:" : "Please fix these, from my comments on the change:";
  const items = sorted.map((c, i) => {
    const q = quote(c.code);
    return `${i + 1}. ${commentPlace(c)}${q ? ` (\`${q}\`)` : ""}: ${c.text.trim()}`;
  });
  let out = head;
  for (let i = 0; i < items.length; i++) {
    const left = items.length - i;
    const more = `\n…and ${left} more ${left === 1 ? "comment" : "comments"} that did not fit.`;
    const tail = i < items.length - 1 ? more.length : 0;
    let item = items[i]!;
    // The first item is always kept, cut short if it alone is too long.
    if (i === 0 && out.length + 1 + item.length + tail > max) item = `${item.slice(0, Math.max(0, max - out.length - 2 - tail))}…`;
    const next = `${out}\n${item}`;
    if (next.length + tail > max) return out + more;
    out = next;
  }
  return out;
}

/**
 * The note Send back starts from: what the person already wrote, with the comments' note in the room
 * left, so their own words are never dropped. `last` is the comments note this button wrote before:
 * where it is still in the box, the new one takes its place and everything typed around it stays.
 * Null when their note leaves too little room to name even one comment: they shorten it first.
 */
export function mergeNote(
  existing: string,
  comments: readonly DiffComment[],
  last = "",
  max = NOTE_MAX,
): { note: string; written: string } | null {
  const at = last === "" ? -1 : existing.indexOf(last);
  const before = (at < 0 ? existing : existing.slice(0, at)).trim();
  const after = at < 0 ? "" : existing.slice(at + last.length).trim();
  const kept = before.length + after.length + (before ? 2 : 0) + (after ? 2 : 0);
  if (kept === 0) {
    const written = composeNote(comments, max);
    return { note: written, written };
  }
  const room = max - kept;
  if (room < MIN_ROOM) return null;
  const written = composeNote(comments, room);
  return { note: [before, written, after].filter((x) => x !== "").join("\n\n"), written };
}

/** The comments note Send back last wrote for this card version, so pressing again replaces only it. */
const lastNoteKey = (pkg: string, rev: number) => `cr.diff-comments-note.${pkg}.${rev}`;

export function readLastNote(pkg: string, rev: number): string {
  try {
    return sessionStorage.getItem(lastNoteKey(pkg, rev)) ?? "";
  } catch {
    return "";
  }
}

export function writeLastNote(pkg: string, rev: number, note: string): void {
  try {
    sessionStorage.setItem(lastNoteKey(pkg, rev), note);
  } catch {
    // Only a convenience; without it a second press adds the note after the first.
  }
}

/** Enough for the header and the "…and N more comments" line. */
const MIN_ROOM = 120;

/** What a diff needs to offer comments. Absent (null) means the diff is read-only. */
export interface DiffCommenting {
  comments: readonly DiffComment[];
  add: (c: DiffComment) => void;
  remove: (c: DiffComment) => void;
}

export const DiffCommentContext = createContext<DiffCommenting | null>(null);

export function useDiffCommenting(): DiffCommenting | null {
  return useContext(DiffCommentContext);
}

export const sameComment = (a: DiffComment, b: DiffComment) =>
  a.path === b.path && a.side === b.side && a.line === b.line && a.text === b.text;
