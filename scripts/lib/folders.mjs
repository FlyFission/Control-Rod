// `controlrod folders`: the Repo folders file, <Control Rod home>/repo-folders.json, edited from a terminal.
// The running app and the run daemon read this file (services/api/src/repo-folders.ts,
// daemon/internal/runner/repofolders.go), and the app takes it as the source of truth. The entry
// rules are the app's own, ported as they are there: a folder must exist, be a directory, and not be
// `/`, your home folder (or one that holds it), a hidden folder, or a system folder.
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export class FolderError extends Error {}

const SYSTEM = ["/System", "/usr", "/bin", "/sbin", "/etc", "/private/etc", "/Library"];
const refuse = (message) => {
  throw new FolderError(message);
};
const canonical = (p) => {
  try {
    return realpathSync.native(p);
  } catch {
    return resolve(p);
  }
};
// The default macOS disk ignores case, so `/library` is `/Library` there.
const fold = (p) => (platform() === "darwin" ? p.toLowerCase() : p);
const within = (base, target) => {
  const rel = relative(base, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel)) ? rel : null;
};

/** Checks one typed folder and returns its real path, or throws a FolderError that says what to change. */
export function checkEntry(typed, { userHome = homedir() } = {}) {
  if (typeof typed !== "string" || !typed.trim()) refuse("Type the path of a folder, such as ~/projects.");
  const homes = new Set([resolve(userHome), canonical(userHome)]);
  const text = typed.trim();
  if (text !== "~" && text.startsWith("~") && !text.startsWith("~/")) refuse("Type the path from your home folder (~/…) or from the top (/…).");
  const expanded = resolve(text.replace(/^~(?=\/|$)/, canonical(userHome)));
  if (!isAbsolute(expanded)) refuse("Type the full path of the folder.");
  if (!existsSync(expanded)) refuse(`${expanded} was not found. If it is on an external drive, connect the drive first.`);
  const real = canonical(expanded);
  try {
    if (!statSync(real).isDirectory()) refuse(`${real} is a file. Choose the folder that holds your repositories.`);
  } catch (e) {
    if (e instanceof FolderError) throw e;
    refuse(`${real} could not be read.`);
  }
  for (const p of new Set([expanded, real])) {
    if (fold(p) === "/") refuse("A Repo folder cannot be the whole disk. Choose the folder that holds your repositories.");
    if (p.split(sep).some((s) => s.startsWith("."))) refuse(`${p} is a hidden folder. Choose a folder whose name does not start with a dot.`);
    for (const home of homes) {
      if (fold(p) === fold(home)) refuse("A Repo folder cannot be your whole home folder. Choose a folder inside it, such as ~/projects.");
      if (within(fold(p), fold(home)) !== null) refuse(`${p} holds your home folder. Choose a folder that only holds repositories.`);
    }
    for (const s of SYSTEM) if (within(fold(s), fold(p)) !== null) refuse(`${p} is a system folder. Choose a folder that holds your repositories.`);
  }
  return real;
}

const fileOf = (crHome) => join(crHome, "repo-folders.json");

/**
 * The saved folders as typed and real paths. Only a missing file means none are saved. A file that can't
 * be trusted (the run daemon refuses the same ones: a link, not ours, writable by others, not version 1,
 * over 64 KB, not JSON) throws, so add and remove never write over a list they could not read.
 */
export function readFolders(crHome) {
  const path = fileOf(crHome);
  const bad = (why) => refuse(`repo-folders.json can't be used: ${why}. Fix or delete ${path}, then try again.`);
  let st;
  try {
    st = lstatSync(path);
  } catch (e) {
    if (e?.code === "ENOENT") return [];
    return bad(e?.message ?? "it can't be read");
  }
  if (!st.isFile()) bad("it is not a plain file (a link, for one)");
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) bad("it is not owned by you");
  if ((st.mode & 0o022) !== 0) bad("others can write to it; run chmod 600 on it");
  if (st.size > 64 * 1024) bad("it is too large");
  let v;
  try {
    v = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    return bad(e?.message ?? "it can't be read");
  }
  if (v?.version !== 1 || !Array.isArray(v.folders)) bad("it is not a version 1 list of folders");
  return v.folders
    .filter((f) => typeof f?.typed === "string" && typeof f?.real === "string" && isAbsolute(f.real))
    .map((f) => ({ typed: f.typed, real: f.real }));
}

/** The saved folders, each with whether it can be read now (a drive that is gone, or a link since moved, is not available). */
export function listFolders(crHome) {
  return readFolders(crHome).map((f) => {
    let available = false;
    try {
      available = realpathSync.native(f.real) === f.real;
    } catch {
      // not there
    }
    return { ...f, available };
  });
}

/** Writes the file as the app does: a temp file, then a rename over the old one, owner-only. */
function writeFolders(crHome, list) {
  mkdirSync(crHome, { recursive: true, mode: 0o700 });
  const path = fileOf(crHome);
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, folders: list.map((f) => ({ typed: f.typed, real: f.real })) }), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

/** Adds a folder (by its real path; the same folder is kept once). Returns the entry. */
export function addFolder(crHome, typed, opts) {
  const real = checkEntry(typed, opts);
  const list = readFolders(crHome);
  // Each project lives one level inside a Repo folder, with its cards' copies beside it, so a
  // repository itself cannot be one (the app refuses it the same way). A folder saved before stays.
  if (existsSync(join(real, ".git")) && !list.some((f) => f.real === real)) {
    refuse(`${typed.trim()} is itself a repository. Add the folder that holds it, ${dirname(real)}, and ${basename(real)} is listed there; or move it into a folder such as ~/projects first.`);
  }
  if (list.length >= 20) refuse("Give a list of at most 20 folders. Remove one first with: controlrod folders remove <path>");
  if (!list.some((f) => f.real === real)) list.push({ typed: typed.trim(), real });
  writeFolders(crHome, list);
  return list.find((f) => f.real === real);
}

/** Removes a folder named by the way it was typed or by its real path. Returns what was removed. */
export function removeFolder(crHome, path, { userHome = homedir() } = {}) {
  const list = readFolders(crHome);
  const text = String(path ?? "").trim();
  const expanded = text ? resolve(text.replace(/^~(?=\/|$)/, canonical(userHome))) : "";
  const real = existsSync(expanded) ? canonical(expanded) : expanded;
  const keep = list.filter((f) => !(f.typed === text || f.real === text || f.real === expanded || f.real === real || resolve(f.typed) === expanded));
  if (keep.length === list.length) refuse(`${text || "That folder"} is not one of your Repo folders. List them with: controlrod folders`);
  writeFolders(crHome, keep);
  return list.filter((f) => !keep.includes(f));
}
