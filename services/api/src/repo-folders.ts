import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Db, Tx } from "./db/index.js";
import { afterCommit } from "./events.js";
import { Refusal } from "./refusal.js";

/**
 * Repo folders: the folders the owner named as where their git repositories live. Agents only work
 * inside them (plus the older rule: a plain folder under $HOME). A folder is stored by its real path,
 * so `~/dev/repos` that links to an external drive is allowed as the drive's path and nothing else
 * the link might later point to.
 */
export interface RepoFolder { typed: string; real: string; available: boolean; /** True for the folder used while the owner has named none. */ default?: true }

const KEY = "repo_folders";
const MAX_FOLDERS = 20;

/** What is saved: the typed path and its real path. Availability is worked out on each read. */
let saved: { typed: string; real: string }[] = [];

const SYSTEM = ["/System", "/usr", "/bin", "/sbin", "/etc", "/private/etc", "/Library"];

/** On-disk spelling (`/library` comes back as `/Library`). */
function canonical(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    return resolve(p);
  }
}

/** The default macOS volume ignores case, so `/library` is `/Library` there. */
const fold = (p: string): string => (process.platform === "darwin" ? p.toLowerCase() : p);

/** True when `real` is still the real path it was saved as (not since replaced by a link). */
function stillReal(real: string): boolean {
  try {
    return realpathSync.native(real) === real;
  } catch {
    return false;
  }
}

/** The relative path when `target` is `base` or inside it, else null. */
export function relativeWithin(base: string, target: string): string | null {
  const rel = relative(base, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel)) ? rel : null;
}

/** Reads the saved folders into the cache. A missing or unreadable setting means none are saved. */
export async function loadRepoFolders(db: Db | Tx): Promise<void> {
  const r = await db.query<{ value: string }>("select value from settings where key = $1", [KEY]);
  saved = parse(r.rows[0]?.value);
  stamp = null;
  // The file, once it exists, is the source of truth: a terminal edit is never overwritten by the stored copy.
  refreshFromFile();
}

/** Where the last read of the file left off, so a change (by `controlrod folders`) is noticed. */
let stamp: string | null = null;
const filePath = (): string => join(controlRodHome(), "repo-folders.json");
const stampOf = (): string | null => {
  try {
    const st = statSync(filePath());
    return `${filePath()}:${st.mtimeMs}:${st.size}:${st.ino}`;
  } catch {
    return null;
  }
};

/**
 * When the file changed since the last look, reads it again, checks every entry with the entry rules
 * (an entry that fails is dropped and logged), and uses the result. The stored setting is only a copy
 * (it catches up at the next signed save), because the file is the source of truth. A missing or
 * unreadable file changes nothing. Cheap: one stat per call.
 */
function refreshFromFile(): void {
  const now = stampOf();
  if (now === null || now === stamp) return;
  stamp = now;
  let list: { typed: string; real: string }[];
  try {
    list = readTrustedFile();
  } catch (e) {
    // The daemon refuses the same files, so the app never holds a wider list than the daemon does.
    console.error("[control-rod] repo folders file ignored:", e instanceof Error ? e.message : "failed");
    return;
  }
  const next: { typed: string; real: string }[] = [];
  for (const f of list) {
    try {
      // A folder on a drive that is not connected stays in the list (shown unavailable, granting nothing).
      const real = checkRepoFolderEntry(f.typed, { allowMissing: true, savedReal: f.real });
      // The daemon trusts the file's real path, so it must be the folder's own real path (when the folder is there).
      if (real !== f.real) throw new Refusal(400, "invalid-repo-folder", `its real path is ${real}, not ${f.real}`);
      if (!next.some((n) => n.real === real)) next.push({ typed: f.typed.trim(), real });
    } catch (e) {
      console.error(`[control-rod] repo folders file: ignored ${f.typed}: ${e instanceof Refusal ? e.message : "failed"}`);
    }
  }
  const same = next.length === saved.length && next.every((f, i) => f.real === saved[i]!.real && f.typed === saved[i]!.typed);
  if (same) return;
  saved = next.slice(0, MAX_FOLDERS);
}
const MAX_FILE_BYTES = 64 * 1024;

/** The file's list, only when it passes the daemon's own gate: a plain file of ours, not writable by others, version 1, not huge. */
function readTrustedFile(): { typed: string; real: string }[] {
  const path = filePath();
  const st = lstatSync(path);
  if (!st.isFile()) throw new Error("it is not a plain file (a link, for one)");
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) throw new Error("it is not owned by this user");
  if ((st.mode & 0o022) !== 0) throw new Error("others can write to it; run chmod 600 on it");
  if (st.size > MAX_FILE_BYTES) throw new Error("it is too large");
  const v = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown; folders?: unknown };
  if (v?.version !== 1) throw new Error("it is not version 1");
  return parse(JSON.stringify(v.folders));
}

function parse(value: string | undefined): { typed: string; real: string }[] {
  if (!value) return [];
  try {
    const v = JSON.parse(value) as unknown;
    if (!Array.isArray(v)) return [];
    return v
      .filter((f): f is { typed: string; real: string } => typeof f?.typed === "string" && typeof f?.real === "string" && isAbsolute(f.real))
      .map((f) => ({ typed: f.typed, real: f.real }));
  } catch {
    return [];
  }
}

/** Where repos live when the owner has named none: CONTROLROD_WORKSPACE_ROOT, else ~/projects. */
function defaultFolder(): RepoFolder {
  const home = canonical(homedir());
  const env = process.env.CONTROLROD_WORKSPACE_ROOT?.trim();
  const path = env ? resolve(env.replace(/^~(?=\/|$)/, home)) : join(home, "projects");
  return { typed: path, real: canonical(path), available: existsSync(path), default: true };
}

/** The folders as of now, in order. Availability is looked up on every call, so a drive coming back shows at once. */
export function repoFolders(): RepoFolder[] {
  refreshFromFile();
  if (saved.length === 0) return [defaultFolder()];
  return saved.map((f) => ({ ...f, available: stillReal(f.real) }));
}

/** The folders the owner named that can be read right now. The default folder is not one: it keeps today's in-home rule. */
export function namedRepoFolders(): RepoFolder[] {
  refreshFromFile();
  return saved.length === 0 ? [] : repoFolders().filter((f) => f.available);
}

/** The first available folder's real path, or null when none can be read. */
export function firstAvailableRepoFolder(): string | null {
  return namedRepoFolders()[0]?.real ?? null;
}

/** A typed folder as an absolute path: `~` is your home folder (as it really is), nothing else is followed. */
export function expandTyped(typed: string): string {
  return resolve(typed.trim().replace(/^~(?=\/|$)/, canonical(homedir())));
}

/** The named folder holding `path` (by its real path, or by the way the owner typed it), or null. */
export function namedFolderHolding(path: string): RepoFolder | null {
  const target = resolve(path);
  for (const f of namedRepoFolders()) {
    if (relativeWithin(f.real, target) !== null || relativeWithin(expandTyped(f.typed), target) !== null) return f;
  }
  return null;
}

function refuse(message: string): never {
  throw new Refusal(400, "invalid-repo-folder", message);
}

/**
 * Checks one typed folder and returns its real path. The folder must exist, be a directory, and not be
 * `/`, your home folder (or a folder that holds it), a hidden folder, or a system folder.
 */
export function checkRepoFolderEntry(typed: string, opts: { allowMissing?: boolean; savedReal?: string } = {}): string {
  if (typeof typed !== "string" || !typed.trim()) refuse("Type the path of a folder, such as ~/projects.");
  const rawHome = homedir();
  const homes = new Set([resolve(rawHome), canonical(rawHome)]);
  const text = typed.trim();
  if (text !== "~" && text.startsWith("~") && !text.startsWith("~/")) refuse("Type the path from your home folder (~/…) or from the top (/…).");
  const expanded = resolve(text.replace(/^~(?=\/|$)/, canonical(rawHome)));
  if (!isAbsolute(expanded)) refuse("Type the full path of the folder.");
  const missing = !existsSync(expanded);
  if (missing && !(opts.allowMissing && opts.savedReal && isAbsolute(opts.savedReal))) refuse(`${expanded} was not found. If it is on an external drive, connect the drive first.`);
  const real = missing ? resolve(opts.savedReal!) : canonical(expanded);
  try {
    if (!missing && !statSync(real).isDirectory()) refuse(`${real} is a file. Choose the folder that holds your repositories.`);
  } catch (e) {
    if (e instanceof Refusal) throw e;
    refuse(`${real} could not be read.`);
  }
  for (const p of new Set([expanded, real])) {
    if (fold(p) === "/") refuse("A Repo folder cannot be the whole disk. Choose the folder that holds your repositories.");
    if (p.split(sep).some((s) => s.startsWith("."))) refuse(`${p} is a hidden folder. Choose a folder whose name does not start with a dot.`);
    for (const home of homes) {
      if (fold(p) === fold(home)) refuse("A Repo folder cannot be your whole home folder. Choose a folder inside it, such as ~/projects.");
      if (relativeWithin(fold(p), fold(home)) !== null) refuse(`${p} holds your home folder. Choose a folder that only holds repositories.`);
    }
    for (const s of SYSTEM) if (relativeWithin(fold(s), fold(p)) !== null) refuse(`${p} is a system folder. Choose a folder that holds your repositories.`);
  }
  return real;
}

/** Validates the whole list, saves it and, once the write commits, makes it the one the API uses. */
export async function saveRepoFolders(c: Tx, typedList: unknown): Promise<RepoFolder[]> {
  if (!Array.isArray(typedList) || typedList.length > MAX_FOLDERS) refuse(`Give a list of at most ${MAX_FOLDERS} folders.`);
  const next: { typed: string; real: string }[] = [];
  for (const typed of typedList as unknown[]) {
    const real = checkRepoFolderEntry(typed as string);
    if (next.some((f) => f.real === real)) continue;
    // Each project lives one level inside a Repo folder, with its cards' copies beside it, so a
    // repository itself cannot be one. A folder saved before keeps working as it did.
    if (existsSync(join(real, ".git")) && !saved.some((f) => f.real === real)) {
      refuse(`${(typed as string).trim()} is itself a repository. Add the folder that holds it, ${dirname(real)}, and ${basename(real)} is listed there; or move it into a folder such as ~/projects first.`);
    }
    next.push({ typed: (typed as string).trim(), real });
  }
  await c.query("insert into settings (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value", [KEY, JSON.stringify(next)]);
  afterCommit(c, () => {
    saved = next;
    try { writeRepoFoldersFile(next); stamp = stampOf(); } catch (e) { console.error("[control-rod] repo folders file:", e instanceof Error ? e.message : "failed"); }
  });
  return next.map((f) => ({ ...f, available: true }));
}

/** Test seam: forget what was loaded. */
export function clearRepoFolders(): void {
  saved = [];
  stamp = null;
}

/** Control Rod's own folder, as the server resolves it. */
const controlRodHome = (): string => process.env.CONTROLROD_HOME ?? join(homedir(), ".controlrod");
const fileBody = (list: { typed: string; real: string }[]): string =>
  JSON.stringify({ version: 1, folders: list.map((f) => ({ typed: f.typed, real: f.real })) });

/** The list for the daemon, which reads it itself: written to a temp file, then renamed over the old one. Owner-only. */
function writeRepoFoldersFile(list: { typed: string; real: string }[]): void {
  const dir = controlRodHome();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, "repo-folders.json");
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, fileBody(list), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** At start: when folders are saved and the file is missing or different, write it. Never throws. */
export function syncRepoFoldersFile(): void {
  if (saved.length === 0) return;
  try {
    const path = filePath();
    let current = "";
    try { current = readFileSync(path, "utf8"); } catch { /* missing */ }
    if (current !== fileBody(saved)) { writeRepoFoldersFile(saved); stamp = stampOf(); }
  } catch (e) {
    console.error("[control-rod] repo folders file:", e instanceof Error ? e.message : "failed");
  }
}
