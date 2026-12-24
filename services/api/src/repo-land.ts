import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { historyRepo, withFolderLock } from "./folder-history.js";
import { landIntoFolder, undoInFolder } from "./folder-land.js";
import { git } from "./repo-git.js";
import { assertValidBranch, isContainedIn, resolveSafeWorkspaceRoot, resolveWithoutSymlinks } from "./repo-paths.js";

/**
 * Accepted work for a git repository that is not on GitHub lands in the repository itself: one
 * commit on the branch the person has checked out, the way a local merge would. Nothing leaves the
 * computer. The commit the checker reviewed is built exactly as a pull request's would be (the bound
 * commit plus the accepted patch, fixed identity, accept time). When the branch has moved on since the
 * card started, that commit is merged onto it with `git merge-tree`; a conflict changes nothing. The
 * person's branch only ever moves by fast-forward (`merge --ff-only --no-autostash`), so Git itself
 * refuses when a file the work touches has unsaved edits.
 */

export type LandResult =
  | { landed: true; commit: string; reviewed: string; branch: string; merged: boolean; files: number; already: boolean }
  | { landed: false; reason: "no-changes" | "conflict" | "failed"; detail: string; kept?: string }
  /** Not a card copy of a local-only repository: the work stays on its branch, as before landing existed. */
  | { landed: false; reason: "not-local"; detail: string; kept?: undefined };

export interface LandInput {
  root: string;
  /** The card's linked worktree, used only to find its repository. */
  path: string;
  /** The repository's Git folder recorded when the card started (its binding's common_dir). */
  commonDir?: string;
  boundHead: string;
  finalHead: string;
  patch: Buffer | null;
  title: string;
  acceptedAt: string;
  /** Git trailers naming the card, its agents and its acceptance (commitTrailers). */
  trailers?: string;
  /** The same trailers in the words an earlier version used, so a retry finds a commit made with them. */
  trailersBefore?: string;
  /** Where the reviewed commit is kept when it cannot land, e.g. controlrod/WP-12-r0. */
  keepBranch: string;
}

const RUN_DIR_PATH = /(^|\/)\.controlrod-run-[^/]*(\/|$)/i;
const OID = /^[0-9a-f]{40,64}$/;

/** A fixed author and committer at a given time, so a retry rebuilds the very same commit. */
function identity(when: Date): Record<string, string> {
  const date = `${Math.floor(when.getTime() / 1000)} +0000`;
  return {
    GIT_AUTHOR_NAME: "Control Rod", GIT_AUTHOR_EMAIL: "controlrod@localhost", GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: "Control Rod", GIT_COMMITTER_EMAIL: "controlrod@localhost", GIT_COMMITTER_DATE: date,
  };
}

/** The main repository a linked worktree belongs to: the folder holding its common `.git`. */
async function repositoryOf(root: string, path: string, bound?: string): Promise<{ repo: string; common: string; folder?: string }> {
  const common = resolveWithoutSymlinks(await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: path, workspaceRoot: root }));
  // The card's folder, .git entry included, is the agent's to write, so it must still lead to the
  // repository recorded when the card started; another repository in the Repo folder never receives it.
  if (bound !== undefined && bound !== "" && resolveWithoutSymlinks(bound) !== common) {
    throw new Error("the card's folder no longer leads to the repository it started in");
  }
  if (basename(common) !== ".git") throw new Error("the card's repository keeps its Git folder somewhere unusual");
  const repo = dirname(common);
  if (!isContainedIn(root, repo) || repo === root) throw new Error("the card's repository is not inside its Repo folder");
  // A plain folder's card works in the history Control Rod keeps beside the folder (folder-history.ts).
  const name = basename(repo);
  return { repo, common, ...(repo === historyRepo(root, name) ? { folder: name } : {}) };
}

/** What the person's repository is in the middle of, if anything: a branch only moves when it is in none. */
function busyWith(common: string): string | null {
  if (existsSync(join(common, "MERGE_HEAD"))) return "a merge";
  if (existsSync(join(common, "rebase-merge")) || existsSync(join(common, "rebase-apply"))) return "a rebase";
  if (existsSync(join(common, "CHERRY_PICK_HEAD"))) return "a cherry-pick";
  if (existsSync(join(common, "REVERT_HEAD"))) return "a revert";
  return null;
}

/** The checked-out branch's short name, or null when HEAD is detached. */
async function currentBranch(repo: string, root: string): Promise<string | null> {
  const ref = await git(["symbolic-ref", "-q", "HEAD"], { cwd: repo, workspaceRoot: root }).catch(() => "");
  return ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
}

/** `git merge-tree --write-tree`: the merged tree, or null on a conflict. */
async function mergeTree(args: string[], opts: Parameters<typeof git>[1]): Promise<string | null> {
  try {
    const out = await git(["merge-tree", "--write-tree", "--no-messages", ...args], opts);
    const tree = out.split("\n")[0]?.trim() ?? "";
    if (!OID.test(tree)) throw new Error("git merge-tree did not print a tree");
    return tree;
  } catch (e) {
    // Exit status 1 is "the merge has conflicts"; anything else is an error.
    if ((e as { code?: unknown }).code === 1) return null;
    throw e;
  }
}

/** Moves the person's branch by fast-forward only; Git refuses unsaved edits in touched files. */
async function fastForward(repo: string, root: string, to: string): Promise<{ ok: true } | { ok: false; why: string }> {
  try {
    await git(["merge", "--ff-only", "--no-autostash", "--no-edit", "--quiet", to], { cwd: repo, workspaceRoot: root, timeout: 120_000 });
    return { ok: true };
  } catch (e) {
    const said = String((e as { stderr?: unknown }).stderr ?? "");
    if (/would be overwritten|untracked working tree files/i.test(said)) return { ok: false, why: "unsaved" };
    if (/not possible to fast-forward|diverging|non-fast-forward/i.test(said)) return { ok: false, why: "moved" };
    throw e;
  }
}

async function keep(repo: string, root: string, branch: string, commit: string): Promise<string | undefined> {
  try {
    assertValidBranch(branch);
    // Only made when absent, or already exactly this commit (a retry): never moves someone's branch.
    const there = await git(["rev-parse", "-q", "--verify", `refs/heads/${branch}^{commit}`], { cwd: repo, workspaceRoot: root }).catch(() => "");
    if (there && there !== commit) return undefined;
    if (!there) await git(["update-ref", `refs/heads/${branch}`, commit, ""], { cwd: repo, workspaceRoot: root });
    return branch;
  } catch {
    return undefined;
  }
}

/** Lands the accepted work on the person's checked-out branch. */
export async function landCheckout(input: LandInput): Promise<LandResult> {
  const root = resolveSafeWorkspaceRoot(input.root);
  const path = resolveWithoutSymlinks(input.path);
  if (path === root || !isContainedIn(root, path)) return { landed: false, reason: "failed", detail: "The card's folder is not inside its Repo folder, so nothing was applied." };
  if (!OID.test(input.boundHead) || !OID.test(input.finalHead)) return { landed: false, reason: "failed", detail: "The recorded commits are not commit ids." };
  if (input.finalHead !== input.boundHead) return { landed: false, reason: "failed", detail: "The author committed on the card's branch, and the check reviewed only its changes, so nothing was applied. Review those commits and merge them yourself." };
  if (!input.patch || input.patch.toString("utf8").trim() === "") return { landed: false, reason: "no-changes", detail: "The accepted work has no changes for the repository, so there is nothing to apply." };
  const when = new Date(input.acceptedAt);
  if (Number.isNaN(when.getTime())) return { landed: false, reason: "failed", detail: "The accept decision has no usable time." };

  // Only a card's own linked copy under .worktrees lands; any other checkout keeps its branch.
  if (!isContainedIn(join(root, ".worktrees"), path)) return { landed: false, reason: "not-local", detail: "The card did not work in its own copy, so its work stays on its branch." };
  const { repo, common, folder } = await repositoryOf(root, path, input.commonDir);
  const own = resolveWithoutSymlinks(await git(["rev-parse", "--path-format=absolute", "--git-dir"], { cwd: path, workspaceRoot: root }));
  if (own === common) return { landed: false, reason: "not-local", detail: "The card did not work in its own copy, so its work stays on its branch." };
  // A repository with any remote may be GitHub under another name (an SSH alias, Enterprise):
  // only one with no remote at all is local-only, so only that one gets work on its branch.
  // (Read the URLs themselves: the hardened git arguments name an origin on every call.)
  const urls = await git(["config", "--get-regexp", "^remote\\..*\\.(url|pushurl)$"], { cwd: repo, workspaceRoot: root }).catch(() => "");
  if (folder === undefined && urls.trim() !== "") {
    return { landed: false, reason: "not-local", detail: "The repository has a remote, so its work stays on its branch." };
  }
  const scratch = mkdtempSync(join(tmpdir(), "controlrod-land-"));
  try {
    // The reviewed commit, built in a private index straight into the repository's object store.
    const index = join(scratch, "index");
    const patchFile = join(scratch, "accepted.patch");
    writeFileSync(patchFile, input.patch, { mode: 0o600 });
    const plumb = { cwd: scratch, workspaceRoot: root, extraEnv: { GIT_DIR: common, GIT_INDEX_FILE: index } };
    await git(["read-tree", input.boundHead], plumb);
    await git(["apply", "--cached", "--whitespace=nowarn", patchFile], plumb);
    const tree = await git(["write-tree"], plumb);
    if (tree === (await git(["rev-parse", `${input.boundHead}^{tree}`], plumb))) return { landed: false, reason: "no-changes", detail: "The accepted work changes nothing in the repository, so there is nothing to apply." };
    const touched = (await git(["diff-tree", "-r", "-z", "--no-renames", "--name-only", input.boundHead, tree], plumb)).split("\0").filter(Boolean);
    if (touched.some((p) => RUN_DIR_PATH.test(p))) return { landed: false, reason: "failed", detail: "The accepted work touches a .controlrod-run-* folder, so nothing was applied." };
    const build = (trailers?: string) => git(["commit-tree", tree, "-p", input.boundHead, "-m", input.title.slice(0, 200), "-m", "Accepted in Control Rod.", ...(trailers ? ["-m", trailers] : [])], { ...plumb, extraEnv: { ...plumb.extraEnv, ...identity(when) } });
    const reviewed = await build(input.trailers);
    // The same work built before commits carried trailers, or carried today's words in them, so a
    // retry finds it already landed.
    const earlier = input.trailers ? [await build(input.trailersBefore), await build()] : [];

    if (folder !== undefined) {
      const card = input.keepBranch.replace(/^controlrod\//, "");
      const r = await withFolderLock(root, folder, () => landIntoFolder({ root, name: folder, bound: input.boundHead, reviewed, title: input.title, scratch, card, earlier }));
      if (!r.landed) return { landed: false, reason: "conflict", detail: r.detail };
      return { landed: true, commit: r.commit, reviewed: r.already && earlier.includes(r.commit) ? r.commit : reviewed, branch: "", merged: r.merged, files: touched.length, already: r.already };
    }

    // One landing at a time per repository, so two accepts never race for the same branch.
    return await withFolderLock(root, `.repo:${basename(repo)}`, () => landOnBranch(repo, root, common, input, reviewed, touched.length, earlier));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function landOnBranch(repo: string, root: string, common: string, input: LandInput, reviewed: string, files: number, earlier: readonly string[] = []): Promise<LandResult> {
  {
    const busy = busyWith(common);
    if (busy) return held(`Your repository is in the middle of ${busy}, so nothing was applied.`, await keptAs(repo, root, input.keepBranch, reviewed));
    const branch = await currentBranch(repo, root);
    if (!branch) return held("Your repository has no branch checked out (a detached HEAD), so nothing was applied.", await keptAs(repo, root, input.keepBranch, reviewed));
    const head = await git(["rev-parse", "--verify", "HEAD^{commit}"], { cwd: repo, workspaceRoot: root });

    // A retry after the work already landed finds it in the branch's history and changes nothing.
    const holds = (c: string) => git(["merge-base", "--is-ancestor", c, head], { cwd: repo, workspaceRoot: root }).then(() => true, () => false);
    if (await holds(reviewed)) return { landed: true, commit: reviewed, reviewed, branch, merged: false, files, already: true };
    for (const c of earlier) if (await holds(c)) return { landed: true, commit: c, reviewed: c, branch, merged: false, files, already: true };

    let target = reviewed;
    let merged = false;
    if (head !== input.boundHead) {
      const mergedTree = await mergeTree([head, reviewed], { cwd: repo, workspaceRoot: root, timeout: 120_000 });
      if (mergedTree === null) {
        return held(`${branch} changed in the same places since this card started, so nothing was applied.`, await keptAs(repo, root, input.keepBranch, reviewed));
      }
      target = await git(["commit-tree", mergedTree, "-p", head, "-p", reviewed, "-m", `Land: ${input.title.slice(0, 190)}`, "-m", "Merged by Control Rod onto changes made after the card started."], { cwd: repo, workspaceRoot: root, extraEnv: identity(new Date()) });
      merged = true;
    }
    const moved = await fastForward(repo, root, target);
    if (!moved.ok) {
      const detail = moved.why === "unsaved"
        ? "Some files this work changes have unsaved edits in your folder, so nothing was applied."
        : `${branch} moved while the work was being applied, so nothing was applied.`;
      return held(detail, await keptAs(repo, root, input.keepBranch, reviewed));
    }
    return { landed: true, commit: target, reviewed, branch, merged, files, already: false };
  }
}

/** Nothing changed in the person's branch: says why, and where the accepted work is kept. Final: it is not tried again on its own. */
function held(why: string, k: { kept?: string }): LandResult {
  const where = k.kept ? ` The accepted work is on the branch ${k.kept}: merge it when you are ready.` : " The accepted work is still in the card's folder.";
  return { landed: false, reason: "conflict", detail: `${why}${where}`, ...k };
}

/** Keeps the reviewed commit on a branch of its own and says where, so nothing accepted is lost. */
async function keptAs(repo: string, root: string, branch: string, commit: string): Promise<{ kept?: string }> {
  const k = await keep(repo, root, branch, commit);
  return k ? { kept: k } : {};
}

export type UndoResult = { undone: true; commit: string } | { undone: false; detail: string };

/**
 * Takes landed work back out with a new commit on top (a revert), never by rewriting history. The
 * branch must still hold the landing; anything changed since in the same places refuses.
 */
export async function undoLanding(input: { root: string; path: string; commonDir?: string; commit: string; branch: string; title: string }): Promise<UndoResult> {
  const root = resolveSafeWorkspaceRoot(input.root);
  const path = resolveWithoutSymlinks(input.path);
  if (!OID.test(input.commit)) return { undone: false, detail: "The landing on record is not a commit id." };
  const { repo, common, folder } = await repositoryOf(root, path, input.commonDir);
  if (folder !== undefined) {
    const scratch = mkdtempSync(join(tmpdir(), "controlrod-undo-"));
    try {
      return await withFolderLock(root, folder, () => undoInFolder({ root, name: folder, commit: input.commit, title: input.title, scratch }));
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  const busy = busyWith(common);
  if (busy) return { undone: false, detail: `Your repository is in the middle of ${busy}. Finish it, then press Undo again.` };
  const branch = await currentBranch(repo, root);
  if (branch !== input.branch) return { undone: false, detail: `Check out ${input.branch} to undo this work; ${branch ? `${branch} is checked out now` : "no branch is checked out now"}.` };
  const opts = { cwd: repo, workspaceRoot: root };
  const head = await git(["rev-parse", "--verify", "HEAD^{commit}"], opts);
  const inHistory = await git(["merge-base", "--is-ancestor", input.commit, head], opts).then(() => true, () => false);
  if (!inHistory) return { undone: false, detail: `${input.branch} no longer holds this work, so there is nothing to undo.` };
  const before = await git(["rev-parse", "--verify", `${input.commit}^1`], opts);
  const tree = head === input.commit
    ? await git(["rev-parse", `${before}^{tree}`], opts)
    : await mergeTree(["--merge-base", input.commit, head, before], { ...opts, timeout: 120_000 });
  if (tree === null) return { undone: false, detail: `${input.branch} changed in the same places since this work landed, so it was not undone.` };
  const commit = await git(["commit-tree", tree, "-p", head, "-m", `Undo: ${input.title.slice(0, 190)}`, "-m", "Undone in Control Rod."], { ...opts, extraEnv: identity(new Date()) });
  const moved = await fastForward(repo, root, commit);
  if (!moved.ok) return { undone: false, detail: moved.why === "unsaved" ? "Some files this would change have unsaved edits in your folder, so nothing was undone." : `${input.branch} moved meanwhile, so nothing was undone. Press Undo again.` };
  return { undone: true, commit };
}
