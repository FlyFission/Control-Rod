import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";
import { Refusal } from "./refusal.js";

/**
 * Reading one file in a card's own folder, for a file:line link in its run log (the web's
 * clickable run log). The person who may open a terminal in that folder may read a file in it;
 * this is narrower than the terminal: one regular text file, inside the folder after every link is
 * followed, no larger than FOLDER_FILE_MAX, and never a file that usually holds secrets.
 */

/** The most bytes sent back. A larger file shows its first part and says it was cut. */
export const FOLDER_FILE_MAX = 1024 * 1024;

/** A path as an agent prints it: no NUL, not too long. */
const PATH_MAX = 4096;

/**
 * Names that usually hold credentials. The terminal can still open them; a click in a log never
 * puts one on screen. Matched against every part of the path, case-insensitively.
 */
const SECRET_NAME = /^(?:\.env(?:\..*)?|\.envrc|\.netrc|\.npmrc|\.pypirc|\.pgpass|\.git-credentials|credentials(?:\.json)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|.*\.(?:pem|key|p12|pfx|jks|keystore|kdbx|asc|gpg))$/i;
const SECRET_DIR = /^(?:\.git|\.ssh|\.gnupg|\.aws|\.docker|\.kube)$/i;

export interface FolderFile {
  /** The path inside the folder, with "/" between parts. */
  path: string;
  content: string;
  /** The file's whole size in bytes. */
  size: number;
  /** Only the first FOLDER_FILE_MAX bytes were sent. */
  truncated: boolean;
}

const notHere = () => new Refusal(404, "file-not-in-folder", "This file is not in the card's folder. It may have been moved, or the agent worked on a copy elsewhere.");

/** Whether `inner` is `outer` or inside it. Both are canonical absolute paths. */
function inside(outer: string, inner: string): boolean {
  const rel = relative(outer, inner);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Reads `asked` (relative to `folder`, or absolute inside it) from the card folder `folder`, which
 * the caller has already checked (cardFolder). Refuses anything outside the folder after links are
 * followed, anything that is not a regular file, binary files and secret-holding names.
 */
export function readFolderFile(folder: string, asked: unknown): FolderFile {
  if (typeof asked !== "string" || asked.trim() === "" || asked.length > PATH_MAX || asked.includes("\0")) {
    throw new Refusal(400, "invalid-path", "Give the path of a file in the card's folder.");
  }
  const root = realpathSync(folder);
  const wanted = isAbsolute(asked) ? resolve(asked) : resolve(folder, asked);
  // Lexically inside first, so a path that names somewhere else is refused before anything is read.
  if (!inside(resolve(folder), wanted) && !inside(root, wanted)) throw notHere();
  let real: string;
  try {
    real = realpathSync(wanted);
  } catch {
    throw notHere();
  }
  // After every link is followed it must still be inside the folder.
  if (!inside(root, real)) throw notHere();
  const rel = relative(root, real);
  const parts = rel.split(sep).filter(Boolean);
  if (parts.length === 0) throw new Refusal(400, "not-a-file", "That is the card's folder itself, not a file in it.");
  if (parts.slice(0, -1).some((p) => SECRET_DIR.test(p)) || SECRET_NAME.test(basename(real)) || SECRET_DIR.test(basename(real))) {
    throw new Refusal(403, "secret-file", "This file usually holds passwords or keys, so it is not shown here. Open it from the card's terminal if you need it.");
  }
  const before = statSync(real);
  if (!before.isFile()) throw new Refusal(400, "not-a-file", "That is not a file.");
  // O_NOFOLLOW and the same inode: a link swapped in after the check above is refused, not followed.
  let fd: number;
  try {
    fd = openSync(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    throw notHere();
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.ino !== before.ino || st.dev !== before.dev) throw notHere();
    const want = Math.min(st.size, FOLDER_FILE_MAX);
    const buf = Buffer.alloc(want);
    let got = 0;
    while (got < want) {
      const n = readSync(fd, buf, got, want - got, got);
      if (n === 0) break;
      got += n;
    }
    const bytes = buf.subarray(0, got);
    if (bytes.subarray(0, Math.min(got, 8000)).includes(0)) {
      throw new Refusal(422, "not-text", "This is not a text file, so it cannot be shown here.");
    }
    return { path: parts.join("/"), content: bytes.toString("utf8"), size: st.size, truncated: st.size > got };
  } finally {
    closeSync(fd);
  }
}
