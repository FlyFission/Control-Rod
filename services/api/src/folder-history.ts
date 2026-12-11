import { existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Refusal } from "./refusal.js";
import { git } from "./repo-git.js";
import { isContainedIn } from "./repo-paths.js";

/**
 * A plain folder (no git) used as a project. Control Rod keeps the folder's history beside it, in a
 * repository of its own at <Repo folder>/.worktrees/.history/<name>, next to the card copies that
 * already live in <Repo folder>/.worktrees. The person's folder itself never gets a .git. Each card
 * starts from a snapshot of the folder and works in a linked worktree of the history repository,
 * exactly like a card in a git repository; accepted work is written back into the folder
 * (folder-land.ts). The pattern is a shadow repository, as Cline's and Roo's checkpoints keep one.
 *
 * The history repository is an ordinary (non-bare) repository whose own working tree is never used:
 * every command that reads the person's folder names it with GIT_WORK_TREE, and core.worktree is
 * never set, because linked worktrees share the repository's config.
 */

/** Files that are never part of a folder's history. */
export const FOLDER_EXCLUDES = [
  ".DS_Store", "Thumbs.db", "desktop.ini", "~$*", "*.tmp", ".~lock.*#", "node_modules/", ".controlrod-conflicts/", ".git",
];
/** Above these, each card's full copy of the folder costs too much disk. */
export const FOLDER_MAX_FILES = 10_000;
export const FOLDER_MAX_BYTES = 1024 * 1024 * 1024;

export function historyRepo(root: string, name: string): string {
  return join(root, ".worktrees", ".history", name);
}

/** True when this common Git directory is the history repository Control Rod keeps for <root>/<name>. */
export function isHistoryCommonDir(root: string, name: string, commonDir: string): boolean {
  return commonDir === join(historyRepo(root, name), ".git");
}

/** A plain folder: a directory with no .git entry of any kind. */
export function isPlainFolder(dir: string): boolean {
  try {
    if (!lstatSync(dir).isDirectory()) return false;
  } catch {
    return false;
  }
  return !existsSync(join(dir, ".git"));
}

const DEFAULT_SKIP = new Set(["node_modules", ".controlrod-conflicts"]);
const SKIP_FILE = /^(\.DS_Store|Thumbs\.db|desktop\.ini|~\$.*|.*\.tmp|\.~lock\..*#)$/;

/**
 * Walks the folder and refuses, with the first offending path, what a card copy cannot hold: a
 * symbolic link (a card's copy would follow it outside the folder, and landed work could plant one),
 * a nested git repository (it would be recorded as an empty folder), or more files or bytes than the
 * limits. Stops at the first problem, so a huge folder is refused quickly.
 */
export function checkFolder(folder: string, limits = { files: FOLDER_MAX_FILES, bytes: FOLDER_MAX_BYTES }): void {
  let files = 0;
  let bytes = 0;
  const stack: string[] = [""];
  while (stack.length > 0) {
    const rel = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(join(folder, rel), { withFileTypes: true });
    } catch {
      throw new Refusal(409, "folder-not-usable", `${rel || "The folder"} cannot be read, so it cannot be used for cards.`);
    }
    for (const e of entries) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) {
        throw new Refusal(409, "folder-not-usable", `${path} is a shortcut (symbolic link). Cards work on a copy of the folder, so it cannot hold links. Move or remove it, or pick a folder inside this one.`);
      }
      if (e.isDirectory()) {
        if (e.name === ".git") {
          if (rel) throw new Refusal(409, "folder-not-usable", `${rel} is a git repository inside this folder. Pick it on its own, or pick a folder without one inside.`);
          continue;
        }
        if (!DEFAULT_SKIP.has(e.name)) stack.push(path);
        continue;
      }
      if (e.name === ".git" && rel) throw new Refusal(409, "folder-not-usable", `${rel} is a git repository inside this folder. Pick it on its own, or pick a folder without one inside.`);
      if (!e.isFile() || SKIP_FILE.test(e.name)) continue;
      files += 1;
      try { bytes += lstatSync(join(folder, path)).size; } catch { /* gone meanwhile */ }
      if (files > limits.files) throw new Refusal(409, "folder-too-big", `This folder has more than ${limits.files.toLocaleString("en-US")} files. Each card gets its own copy of the folder, so pick a smaller folder inside it.`);
      if (bytes > limits.bytes) throw new Refusal(409, "folder-too-big", `This folder holds more than ${Math.round(limits.bytes / 1024 ** 3)} GB. Each card gets its own copy of the folder, so pick a smaller folder inside it.`);
    }
  }
}

/** Makes the history repository for <root>/<name> when it is missing. */
async function ensureHistory(root: string, name: string): Promise<string> {
  const repo = historyRepo(root, name);
  if (!isContainedIn(root, repo)) throw new Refusal(400, "invalid-repo-path", "The folder's history must stay inside its Repo folder.");
  if (!existsSync(join(repo, ".git"))) {
    mkdirSync(repo, { recursive: true, mode: 0o700 });
    await git(["init", "-q", "-b", "main", repo], { cwd: repo, workspaceRoot: root });
  }
  writeFileSync(join(repo, ".git", "info", "exclude"), `${FOLDER_EXCLUDES.join("\n")}\n`, { mode: 0o600 });
  return repo;
}

/** The environment that points git at the history repository and the person's folder. */
export function historyEnv(root: string, name: string, extra: Record<string, string> = {}): Record<string, string> {
  return { GIT_DIR: join(historyRepo(root, name), ".git"), GIT_WORK_TREE: join(root, name), ...extra };
}

const snapshotIdentity = (): Record<string, string> => {
  const date = `${Math.floor(Date.now() / 1000)} +0000`;
  return {
    GIT_AUTHOR_NAME: "Control Rod", GIT_AUTHOR_EMAIL: "controlrod@localhost", GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: "Control Rod", GIT_COMMITTER_EMAIL: "controlrod@localhost", GIT_COMMITTER_DATE: date,
  };
};

const locks = new Map<string, Promise<unknown>>();
/** One snapshot or landing per folder at a time in this server. */
export async function withFolderLock<T>(root: string, name: string, work: () => Promise<T>): Promise<T> {
  const key = join(root, name);
  const before = locks.get(key) ?? Promise.resolve();
  const run = before.catch(() => undefined).then(work);
  locks.set(key, run);
  try {
    return await run;
  } finally {
    if (locks.get(key) === run) locks.delete(key);
  }
}

/**
 * Records the folder as it is now on the history's main branch and returns that commit (the same
 * commit when nothing changed). The caller holds the folder lock.
 */
export async function snapshotLocked(root: string, name: string): Promise<string> {
  const folder = join(root, name);
  if (!isPlainFolder(folder)) throw new Refusal(404, "repo-not-found", `${name} is not a plain folder any more.`);
  checkFolder(folder);
  await ensureHistory(root, name);
  const opts = { cwd: folder, workspaceRoot: root, timeout: 120_000, extraEnv: historyEnv(root, name) };
  await git(["add", "-A", "--", "."], opts);
  // A nested repository or a link that appeared between the walk and the add is still refused.
  const special = (await git(["ls-files", "-s", "-z"], opts)).split("\0").find((l) => /^(120000|160000) /.test(l));
  if (special) throw new Refusal(409, "folder-not-usable", `${special.split("\t")[1]} is a link or a git repository inside this folder, so it cannot be used for cards.`);
  const tree = await git(["write-tree"], opts);
  const parent = await git(["rev-parse", "-q", "--verify", "refs/heads/main^{commit}"], opts).catch(() => "");
  if (parent && tree === (await git(["rev-parse", `${parent}^{tree}`], opts))) return parent;
  const commit = await git(["commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", "Snapshot of the folder"], { ...opts, extraEnv: { ...opts.extraEnv, ...snapshotIdentity() } });
  await git(["update-ref", "refs/heads/main", commit, parent || ""], opts);
  return commit;
}

/** snapshotLocked under the folder lock. */
export function snapshotFolder(root: string, name: string): Promise<string> {
  return withFolderLock(root, name, () => snapshotLocked(root, name));
}
