import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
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
// Not a complete list (nothing can be): defence in depth beside the terminal, which reads anything.
const SECRET_NAME = /^(?:\.env(?:\..*)?|\.envrc|\.dev\.vars|\.netrc|\.npmrc|\.pypirc|\.pgpass|\.htpasswd|\.git-credentials|kubeconfig|credentials(?:\.json)?|secrets?\..*|service-account.*\.json|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|.*\.(?:pem|key|p12|pfx|jks|keystore|kdbx|asc|gpg|tfstate|tfstate\.backup))$/i;
const SECRET_DIR = /^(?:\.git|\.ssh|\.gnupg|\.aws|\.docker|\.kube)$/i;

/** Whether any part of a path has a name that usually holds passwords or keys. */
export function usuallySecret(path: string): boolean {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.some((p, i) => SECRET_DIR.test(p) || (i === parts.length - 1 && SECRET_NAME.test(p)));
}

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

/** Where an open file really is: from the kernel on Linux, else by resolving its path again. */
function openedPath(fd: number, wanted: string): string {
  try {
    return realpathSync(`/proc/self/fd/${fd}`);
  } catch {
    try {
      return realpathSync(wanted);
    } catch {
      throw notHere();
    }
  }
}

/** Whether `inner` is `outer` or inside it. Both are canonical absolute paths. */
function inside(outer: string, inner: string): boolean {
  const rel = relative(outer, inner);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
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
  let root: string;
  try {
    root = realpathSync(folder);
  } catch {
    throw notHere();
  }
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
  if (usuallySecret(rel)) {
    throw new Refusal(403, "secret-file", "This file usually holds passwords or keys, so it is not shown here. Open it from the card's terminal if you need it.");
  }
  let before: ReturnType<typeof statSync>;
  try {
    before = statSync(real);
  } catch {
    throw notHere();
  }
  if (!before.isFile()) throw new Refusal(400, "not-a-file", "That is not a file.");
  // O_NOFOLLOW: a link swapped in for the file itself is refused. O_NONBLOCK: a pipe swapped in
  // cannot hold the server waiting for a writer (fstat then refuses it as not a file).
  let fd: number;
  try {
    fd = openSync(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch {
    throw notHere();
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.ino !== before.ino || st.dev !== before.dev) throw notHere();
    // A folder above the file swapped for a link between the check and the open: ask where the open
    // file really is (Linux names it under /proc/self/fd) or resolve the path again, and refuse it
    // unless it is still inside the folder.
    if (!inside(root, openedPath(fd, wanted))) throw notHere();
    const want = Math.min(st.size, FOLDER_FILE_MAX);
    const buf = Buffer.alloc(want);
    let got = 0;
    try {
      while (got < want) {
        const n = readSync(fd, buf, got, want - got, got);
        if (n === 0) break;
        got += n;
      }
    } catch {
      throw notHere();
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
