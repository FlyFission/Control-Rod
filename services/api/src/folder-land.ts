import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { historyEnv, historyRepo, snapshotLocked } from "./folder-history.js";
import { git, gitWithBytes } from "./repo-git.js";
import { isContainedIn } from "./repo-paths.js";

/**
 * Accepted work for a plain folder (folder-history.ts) is written back into the folder. The commit
 * the checker reviewed (built by repo-land.ts) is merged onto a fresh snapshot of the folder, so
 * edits the person made since the card started are kept; then only the files the work touches are
 * written, with `git read-tree -m -u` and an index refreshed against the folder, which refuses when
 * any of those files changed after the snapshot. A conflict changes nothing in the folder and puts
 * the card's version of the changed files in .controlrod-conflicts/<card>/ inside it.
 */

export type FolderLandResult =
  | { landed: true; commit: string; merged: boolean; already: boolean }
  | { landed: false; detail: string };

const SPECIAL_MODE = /^:\d{6} (120000|160000) /;

/** Refuses work that would plant a link or a nested repository in the person's folder. */
async function plantsSomething(history: string, root: string, from: string, to: string): Promise<string | null> {
  const raw = await git(["diff-tree", "-r", "-z", "--no-renames", from, to], { cwd: history, workspaceRoot: root });
  const parts = raw.split("\0");
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = parts[i]!;
    const path = parts[i + 1]!;
    if (SPECIAL_MODE.test(meta)) return path;
    if (path.split("/").includes(".git")) return path;
  }
  return null;
}

async function tryMerge(history: string, root: string, args: string[]): Promise<string | null> {
  try {
    return (await git(["merge-tree", "--write-tree", "--no-messages", ...args], { cwd: history, workspaceRoot: root, timeout: 120_000 })).split("\n")[0]!.trim();
  } catch (e) {
    if ((e as { code?: unknown }).code === 1) return null;
    throw e;
  }
}

/** Writes `to` over `from` in the folder, touching only the files that differ. False when one of them was edited since. */
async function writeInto(root: string, name: string, scratch: string, from: string, to: string): Promise<boolean> {
  const env = historyEnv(root, name, { GIT_INDEX_FILE: join(scratch, "folder-index") });
  const opts = { cwd: join(root, name), workspaceRoot: root, timeout: 120_000, extraEnv: env };
  await git(["read-tree", from], opts);
  // Marks files edited since `from` as not up to date; exit status 1 only says some are.
  await git(["update-index", "-q", "--refresh"], opts).catch(() => undefined);
  try {
    await git(["read-tree", "-m", "-u", from, to], opts);
  } catch {
    return false;
  }
  await git(["update-ref", "refs/heads/main", to, from], opts);
  return true;
}

const identityNow = (): Record<string, string> => {
  const date = `${Math.floor(Date.now() / 1000)} +0000`;
  return {
    GIT_AUTHOR_NAME: "Control Rod", GIT_AUTHOR_EMAIL: "controlrod@localhost", GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: "Control Rod", GIT_COMMITTER_EMAIL: "controlrod@localhost", GIT_COMMITTER_DATE: date,
  };
};

/** Puts the card's version of the changed files in .controlrod-conflicts/<card>/, so nothing accepted is lost. */
async function saveCopy(root: string, name: string, reviewed: string, base: string, card: string): Promise<string | null> {
  const history = historyRepo(root, name);
  const into = join(root, name, ".controlrod-conflicts", card.replace(/[^A-Za-z0-9._-]+/g, "-"));
  try {
    const changed = (await git(["diff-tree", "-r", "-z", "--no-renames", "--diff-filter=AM", "--name-only", base, reviewed], { cwd: history, workspaceRoot: root })).split("\0").filter(Boolean);
    for (const path of changed) {
      const out = join(into, path);
      if (!isContainedIn(into, out)) continue;
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, await gitWithBytes(["cat-file", "blob", `${reviewed}:${path}`], { cwd: history, workspaceRoot: root }));
    }
    return `.controlrod-conflicts/${into.split("/").pop()}`;
  } catch {
    return null;
  }
}

function heldWithCopy(why: string, copy: string | null): FolderLandResult {
  return { landed: false, detail: copy ? `${why} The card's version of the changed files is in ${copy} inside your folder.` : `${why} The accepted work is still in the card's copy.` };
}

/** Lands the reviewed commit into the folder. The caller holds the folder lock and removes `scratch`. */
export async function landIntoFolder(a: { root: string; name: string; bound: string; reviewed: string; title: string; scratch: string; card: string; earlier?: readonly string[] }): Promise<FolderLandResult> {
  const history = historyRepo(a.root, a.name);
  const planted = await plantsSomething(history, a.root, a.bound, a.reviewed);
  if (planted) return { landed: false, detail: `The accepted work adds ${planted}, a link or a git repository, which a folder cannot take. Nothing was applied.` };
  const snap = await snapshotLocked(a.root, a.name);
  const holds = (c: string) => git(["merge-base", "--is-ancestor", c, snap], { cwd: history, workspaceRoot: a.root }).then(() => true, () => false);
  if (await holds(a.reviewed)) return { landed: true, commit: a.reviewed, merged: false, already: true };
  // The same work landed with an earlier version's commit message (repo-land.ts): a retry changes nothing.
  for (const c of a.earlier ?? []) if (await holds(c)) return { landed: true, commit: c, merged: false, already: true };
  let target = a.reviewed;
  let merged = false;
  if (snap !== a.bound) {
    const tree = await tryMerge(history, a.root, [snap, a.reviewed]);
    if (tree === null) return heldWithCopy("Your folder changed in the same places since this card started, so nothing was applied.", await saveCopy(a.root, a.name, a.reviewed, a.bound, a.card));
    target = await git(["commit-tree", tree, "-p", snap, "-p", a.reviewed, "-m", `Land: ${a.title.slice(0, 190)}`], { cwd: history, workspaceRoot: a.root, extraEnv: identityNow() });
    merged = true;
  }
  if (!(await writeInto(a.root, a.name, a.scratch, snap, target))) {
    return heldWithCopy("Some files this work changes were edited in your folder just now, so nothing was applied.", await saveCopy(a.root, a.name, a.reviewed, a.bound, a.card));
  }
  return { landed: true, commit: target, merged, already: false };
}

/** Takes landed work back out of the folder. The caller holds the folder lock and removes `scratch`. */
export async function undoInFolder(a: { root: string; name: string; commit: string; title: string; scratch: string }): Promise<{ undone: true; commit: string } | { undone: false; detail: string }> {
  const history = historyRepo(a.root, a.name);
  const snap = await snapshotLocked(a.root, a.name);
  const inHistory = await git(["merge-base", "--is-ancestor", a.commit, snap], { cwd: history, workspaceRoot: a.root }).then(() => true, () => false);
  if (!inHistory) return { undone: false, detail: "Your folder's history no longer holds this work, so there is nothing to undo." };
  const before = await git(["rev-parse", "--verify", `${a.commit}^1`], { cwd: history, workspaceRoot: a.root });
  const tree = snap === a.commit
    ? await git(["rev-parse", `${before}^{tree}`], { cwd: history, workspaceRoot: a.root })
    : await tryMerge(history, a.root, ["--merge-base", a.commit, snap, before]);
  if (tree === null) return { undone: false, detail: "Your folder changed in the same places since this work landed, so it was not undone." };
  const commit = await git(["commit-tree", tree, "-p", snap, "-m", `Undo: ${a.title.slice(0, 190)}`], { cwd: history, workspaceRoot: a.root, extraEnv: identityNow() });
  if (!(await writeInto(a.root, a.name, a.scratch, snap, commit))) return { undone: false, detail: "Some files this would change were edited in your folder just now, so nothing was undone." };
  return { undone: true, commit };
}
