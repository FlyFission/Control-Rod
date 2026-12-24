import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Db } from "./db/index.js";
import { FOLDER_EXCLUDES, isPlainFolder, withFolderLock } from "./folder-history.js";
import { Refusal } from "./refusal.js";
import { getOriginRemoteUrl, gh, git } from "./repo-git.js";
import { assertValidBranch, isContainedIn, parseGithubOwnerRepoFromUrl, resolveSafeWorkspaceRoot, resolveWithoutSymlinks } from "./repo-paths.js";
import { secretInChange } from "./repo-publish.js";
import { environmentSecrets, findSecrets } from "./secret-mask.js";
import { localRepoName } from "./repos.js";
import { listWorkspaceProjects } from "./workspace-projects.js";
import { stackSecret } from "./stack-secrets.js";

/**
 * Put on GitHub (folders-or-repos spec, "Switching without losing cards"): a project in a plain folder
 * or a local Git repository gets a private GitHub repository with its work on it, and keeps its id,
 * name and cards. Nothing that could hold a secret leaves: every commit that would be pushed is checked.
 */

export type WhereWorkLands =
  | { kind: "folder" | "git"; name: string; path: string; github_name: string; open_cards: number; commits: number }
  | { kind: "github"; name: string; path: string; github: string }
  | { kind: "other"; name: string; path: string; detail: string };

/** More commits than this are not checked one by one; the fresh start is offered instead. */
export const MAX_COMMITS = 2000;
const NEXT = "Nothing was sent to GitHub.";
const FRESH = "Start GitHub from today's files to send only what is in the folder now; its older history stays on this computer.";
const KEPT_BRANCH = "controlrod/before-github";

const WHO = {
  GIT_AUTHOR_NAME: "Control Rod", GIT_AUTHOR_EMAIL: "controlrod@localhost",
  GIT_COMMITTER_NAME: "Control Rod", GIT_COMMITTER_EMAIL: "controlrod@localhost",
};

/** A GitHub repository name made from a folder name: letters, digits, dot, dash, underscore. */
export function githubNameFor(folder: string): string {
  const n = folder.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 100);
  return n && n !== "." && n !== ".." ? n : "project";
}

async function locateProject(db: Db, orgId: string, projectId: string): Promise<{ root: string; name: string; path: string }> {
  const p = (await listWorkspaceProjects(db, orgId)).find((x) => x.id === projectId);
  if (!p) throw new Refusal(404, "not-found", "No such project.");
  if (!p.repo) throw new Refusal(409, "not-movable", `${p.name} has no folder yet. Add a task to it first.`);
  const root = resolveSafeWorkspaceRoot(p.workspaceRoot || undefined);
  const name = localRepoName(p.repo);
  const path = resolveWithoutSymlinks(join(root, name));
  if (path === root || !isContainedIn(root, path) || !existsSync(path)) throw new Refusal(409, "not-movable", `${p.name}'s folder ${name} is not in ${root}.`);
  return { root, name, path };
}

/** Cards still working in their own copy: each open card has one under .worktrees until it is tidied. */
function openCards(root: string, name: string): number {
  try {
    return readdirSync(join(root, ".worktrees", name), { withFileTypes: true }).filter((d) => d.isDirectory()).length;
  } catch {
    return 0;
  }
}

async function remoteUrls(path: string, root: string): Promise<string> {
  // Read the URLs themselves: the hardened git arguments name an origin on every call.
  return git(["config", "--get-regexp", "^remote\\..*\\.(url|pushurl)$"], { cwd: path, workspaceRoot: root }).catch(() => "");
}

async function headCommit(path: string, root: string): Promise<string> {
  return git(["rev-parse", "-q", "--verify", "HEAD^{commit}"], { cwd: path, workspaceRoot: root }).catch(() => "");
}

/** What the project's folder is now, and what Put on GitHub would do with it. */
export async function whereWorkLands(db: Db, orgId: string, projectId: string): Promise<WhereWorkLands> {
  return whereIs(await locateProject(db, orgId, projectId));
}

export interface ProjectFolder { root: string; name: string; path: string }

export async function whereIs({ root, name, path }: ProjectFolder): Promise<WhereWorkLands> {
  const github_name = githubNameFor(name);
  if (isPlainFolder(path)) return { kind: "folder", name, path, github_name, open_cards: openCards(root, name), commits: 0 };
  const origin = parseGithubOwnerRepoFromUrl(await getOriginRemoteUrl(path, root));
  if (origin) return { kind: "github", name, path, github: origin.replace(/\.git$/i, "") };
  if ((await remoteUrls(path, root)).trim()) return { kind: "other", name, path, detail: `${name} already sends its work to another server, so Control Rod leaves it as it is.` };
  const head = await headCommit(path, root);
  const commits = head ? Number(await git(["rev-list", "--count", head], { cwd: path, workspaceRoot: root })) : 0;
  return { kind: "git", name, path, github_name, open_cards: openCards(root, name), commits };
}

/** The empty tree of this repository's hash kind. */
async function emptyTree(path: string, root: string): Promise<string> {
  return git(["hash-object", "-t", "tree", "/dev/null"], { cwd: path, workspaceRoot: root });
}

/** The first secret in any commit reachable from head, named with its short commit id. */
async function secretInHistory(path: string, root: string, head: string): Promise<string | null> {
  // The real parents, as the push sends them: never a replaced or grafted history.
  const common = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: path, workspaceRoot: root });
  if (existsSync(join(common, "info", "grafts")) || existsSync(join(common, "shallow"))) {
    return `This repository's history is grafted or shallow, so Control Rod cannot check all of it. ${FRESH}`;
  }
  const opts = { cwd: path, workspaceRoot: root, timeout: 120_000, extraEnv: { GIT_NO_REPLACE_OBJECTS: "1" } };
  const empty = await emptyTree(path, root);
  // Commit messages go to GitHub too.
  const known = environmentSecrets();
  for (const entry of (await git(["log", "--format=%H%x00%B%x1e", head], opts)).split("\x1e")) {
    const [c, message] = entry.trim().split("\0");
    const found = c && message ? findSecrets(message, { known })[0] : undefined;
    if (found) return `In commit ${c!.slice(0, 7)}: its message has ${found.kind} in it. ${NEXT}`;
  }
  const lines = (await git(["rev-list", "--parents", head], opts)).split("\n").filter(Boolean);
  for (const line of lines) {
    const [c, first] = line.split(" ");
    const why = await secretInChange(first ?? empty, c!, opts, NEXT);
    if (why) return `In commit ${c!.slice(0, 7)}: ${why}`;
  }
  return null;
}

export interface PutOnGithubDeps {
  /** Makes the empty GitHub repository and returns owner/name. */
  create?: (name: string, visibility: "private" | "public", root: string) => Promise<string>;
  /** Sends commit to refs/heads/branch of owner/name. */
  push?: (input: { path: string; root: string; github: string; commit: string; branch: string }) => Promise<void>;
  /** Where the push goes (tests: a local bare repository). */
  pushUrl?: (github: string) => string;
}

export interface PutOnGithubResult { github: string; branch: string; commit: string; fresh: boolean; url: string }

/**
 * Makes a GitHub repository for the project's folder and sends its work there. A plain folder gets Git
 * with one commit of today's files (its Control Rod history stays local, for Undo of older cards). A
 * local repository sends its branch's history once every commit in it passes the secret check, or,
 * with fresh, one commit of today's files; its old history then stays on the branch controlrod/before-github.
 */
export async function putOnGithub(db: Db, orgId: string, projectId: string, body: Record<string, unknown>, deps: PutOnGithubDeps = {}): Promise<PutOnGithubResult> {
  return putFolderOnGithub(await locateProject(db, orgId, projectId), body, deps);
}

export async function putFolderOnGithub(at0: ProjectFolder, body: Record<string, unknown>, deps: PutOnGithubDeps = {}): Promise<PutOnGithubResult> {
  // One press at a time per folder: a second waits, then finds the folder already on GitHub.
  return withFolderLock(at0.root, `.put:${at0.name}`, () => putLocked(at0, body, deps));
}

async function putLocked(at0: ProjectFolder, body: Record<string, unknown>, deps: PutOnGithubDeps): Promise<PutOnGithubResult> {
  const fresh = body.fresh === true;
  const visibility = body.visibility === "public" ? "public" : "private";
  const where = await whereIs(at0);
  const { root } = at0;
  if (where.kind === "github") throw new Refusal(409, "not-movable", `${where.name} is already on GitHub as ${where.github}.`);
  if (where.kind === "other") throw new Refusal(409, "not-movable", where.detail);
  if (where.open_cards > 0) {
    throw new Refusal(409, "cards-open", `${where.open_cards === 1 ? "One card is" : `${where.open_cards} cards are`} still working in ${where.name}. Finish or close ${where.open_cards === 1 ? "it" : "them"} first, so every card lands the way it started.`);
  }
  const { path, name } = where;
  const at = { cwd: path, workspaceRoot: root };
  const made = where.kind === "folder";
  let commit: string;
  let branch: string;
  let before: string | null = null;
  let originSet = false;
  let freshTree = "";
  try {
    if (made) {
      // Git in the folder, with Control Rod's usual leave-outs, and one commit of today's files.
      await git(["init", "-q", "-b", "main"], at);
      writeFileSync(join(path, ".git", "info", "exclude"), `${FOLDER_EXCLUDES.filter((p) => p !== ".git").join("\n")}\n`);
      await git(["add", "-A"], { ...at, timeout: 120_000 });
      const tree = await git(["write-tree"], at);
      commit = await git(["commit-tree", tree, "-m", `Start ${name} on GitHub`], { ...at, extraEnv: WHO });
      branch = "main";
      const why = await secretInChange(await emptyTree(path, root), commit, { ...at, timeout: 120_000 }, NEXT);
      if (why) throw new Refusal(409, "secret-found", `${why} Take it out of the folder, then try again.`);
      await git(["update-ref", "refs/heads/main", commit, ""], at);
    } else {
      const head = await headCommit(path, root);
      if (!head) throw new Refusal(409, "not-movable", `${name} has no commits yet. Commit something first.`);
      const ref = await git(["symbolic-ref", "-q", "HEAD"], at).catch(() => "");
      if (!ref.startsWith("refs/heads/")) throw new Refusal(409, "not-movable", `${name} has no branch checked out. Check out the branch to send, then try again.`);
      branch = ref.slice("refs/heads/".length);
      assertValidBranch(branch);
      if (fresh && branch === KEPT_BRANCH) throw new Refusal(409, "not-movable", `${KEPT_BRANCH} holds ${name}'s earlier history. Check out the branch to send, then try again.`);
      if (fresh) {
        // Today's files: what is in the folder now, saved or not, in a private index (the person's own
        // index and files are untouched until the branch moves).
        const scratchIndex = join(mkdtempSync(join(tmpdir(), "controlrod-fresh-")), "index");
        try {
          await git(["read-tree", head], { ...at, extraEnv: { GIT_INDEX_FILE: scratchIndex } });
          // The usual junk (.DS_Store, node_modules/ and the like) stays out, as for a folder.
          const junk = FOLDER_EXCLUDES.filter((x) => x !== ".git").map((x) => `:(exclude,glob)**/${x.endsWith("/") ? `${x}**` : x}`);
          // Tracked files as they are now (edited or deleted, junk-named or not), then new files.
          await git(["add", "-u"], { ...at, timeout: 120_000, extraEnv: { GIT_INDEX_FILE: scratchIndex } });
          await git(["add", "-A", "--", ".", ...junk], { ...at, timeout: 120_000, extraEnv: { GIT_INDEX_FILE: scratchIndex } });
          freshTree = await git(["write-tree"], { ...at, extraEnv: { GIT_INDEX_FILE: scratchIndex } });
        } finally {
          rmSync(dirname(scratchIndex), { recursive: true, force: true });
        }
        commit = await git(["commit-tree", freshTree, "-m", `Start ${name} on GitHub`, "-m", `Earlier history stays on this computer in ${KEPT_BRANCH}.`], { ...at, extraEnv: WHO });
        const why = await secretInChange(await emptyTree(path, root), commit, { ...at, timeout: 120_000 }, NEXT);
        if (why) throw new Refusal(409, "secret-found", `${why} Take it out of the files, then try again.`);
        const kept = await git(["rev-parse", "-q", "--verify", `refs/heads/${KEPT_BRANCH}^{commit}`], at).catch(() => "");
        if (kept && kept !== head) throw new Refusal(409, "not-movable", `${KEPT_BRANCH} already exists. Rename or delete it, then try again.`);
        // The earlier history is kept on its branch first: if that cannot be done, nothing is sent.
        await git(["update-ref", `refs/heads/${KEPT_BRANCH}`, head, ""], at).catch(async () => {
          const keptNow = await git(["rev-parse", "-q", "--verify", `refs/heads/${KEPT_BRANCH}^{commit}`], at).catch(() => "");
          if (keptNow !== head) throw new Refusal(409, "not-movable", `${name}'s earlier history could not be kept on ${KEPT_BRANCH} (a branch named controlrod may be in the way), so nothing was sent.`);
        });
        before = head;
      } else {
        if (where.commits > MAX_COMMITS) throw new Refusal(409, "history-too-long", `${name} has ${where.commits} commits, too many to check for passwords and keys. ${FRESH}`);
        const why = await secretInHistory(path, root, head);
        if (why) throw new Refusal(409, "secret-found", `${why} ${FRESH}`);
        commit = head;
      }
    }
    // Large files kept with Git LFS need their own upload, which this push does not do.
    const lfs = await git(["grep", "-q", "-e", "filter=lfs", commit, "--", ":(glob)**/.gitattributes"], at).then(() => true, () => false);
    if (lfs) throw new Refusal(409, "not-movable", `${name} keeps large files with Git LFS, which Control Rod does not send. Make the GitHub repository and push it yourself (git lfs push), then its next cards open pull requests there.`);
    const github = await (deps.create ?? createRepo)(githubNameFor(name), visibility, root);
    await (deps.push ?? pushTo)({ path, root, github, commit, branch, url: deps.pushUrl?.(github) ?? `https://github.com/${github}.git` });
    // The branch moves to what was sent before origin is set: a folder that reads as GitHub never
    // holds an unchecked history that the next pull request would carry.
    if (before) {
      await git(["update-ref", `refs/heads/${branch}`, commit, before], at).catch(() => {
        throw new Refusal(409, "not-movable", `${branch} changed while it was being sent, so ${name} was not switched to GitHub. Its files are on GitHub as ${github}; to finish, delete that repository there and try again.`);
      });
      // The index follows the branch, so the folder reads as saved; the files themselves are untouched.
      await git(["read-tree", commit], at);
    }
    originSet = true;
    await git(["config", "remote.origin.url", `https://github.com/${github}.git`], at);
    await git(["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], at);
    await git(["update-ref", `refs/remotes/origin/${branch}`, commit], at);
    await git(["config", `branch.${branch}.remote`, "origin"], at);
    await git(["config", `branch.${branch}.merge`, `refs/heads/${branch}`], at);
    return { github, branch, commit, fresh: made || fresh, url: `https://github.com/${github}` };
  } catch (e) {
    // A folder that was plain before stays plain when nothing reached GitHub.
    if (made) rmSync(join(path, ".git"), { recursive: true, force: true });
    else if (originSet) await git(["config", "--remove-section", "remote.origin"], at).catch(() => undefined);
    if (e instanceof Refusal) throw e;
    throw new Refusal(409, "github-create-failed", `Could not put ${name} on GitHub. ${githubProblem(e)}`);
  }
}

async function createRepo(name: string, visibility: "private" | "public", root: string): Promise<string> {
  const opts = { timeout: 60_000, ceilingDir: root, host: "github.com" };
  // An empty repository of this name in the person's account (an earlier try whose push failed) is used again.
  // Only when it is as private (or public) as asked: a private press never sends into a public repository.
  const there = await gh(["repo", "view", name, "--json", "nameWithOwner,isEmpty,isPrivate", "--jq", `select(.isEmpty and .isPrivate == ${visibility === "private"}) | .nameWithOwner`], opts).catch(() => "");
  if (there.trim()) return there.trim();
  const out = await gh(["repo", "create", name, `--${visibility}`], opts);
  const made = parseGithubOwnerRepoFromUrl(out.split("\n").map((l) => l.trim()).find((l) => l.startsWith("https://github.com/")) ?? "");
  if (!made) throw new Error("GitHub did not say where the new repository is.");
  return made.replace(/\.git$/i, "");
}

/** Sends one commit from a scratch repository of our own that borrows the folder's objects (as repo-publish does). */
async function pushTo(input: { path: string; root: string; github: string; commit: string; branch: string; url: string }): Promise<void> {
  const common = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: input.path, workspaceRoot: input.root });
  const scratch = mkdtempSync(join(tmpdir(), "controlrod-github-"));
  try {
    const repo = join(scratch, "repo.git");
    const home = join(scratch, "home");
    mkdirSync(home, { mode: 0o700 });
    const clean = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_SYSTEM: "/dev/null", GIT_NO_REPLACE_OBJECTS: "1", HOME: home, XDG_CONFIG_HOME: home };
    await git(["init", "-q", "--bare", repo], { cwd: scratch, workspaceRoot: scratch, extraEnv: clean });
    writeFileSync(join(repo, "objects", "info", "alternates"), `${join(common, "objects")}\n`, { mode: 0o600 });
    const token = stackSecret("GH_TOKEN") || (await gh(["auth", "token", "--hostname", "github.com"], { timeout: 30_000, ceilingDir: input.root, host: "github.com" }).catch(() => ""));
    const pinned = ["-c", "push.followTags=false", "-c", "push.recurseSubmodules=no", "-c", "push.gpgSign=false", "-c", "http.followRedirects=false", "-c", "http.sslVerify=true", "-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential"];
    await git([...pinned, "push", "--no-follow-tags", "--no-recurse-submodules", "--no-verify", input.url, `${input.commit}:refs/heads/${input.branch}`], {
      cwd: scratch, workspaceRoot: scratch, timeout: 10 * 60_000, extraEnv: { ...clean, GIT_DIR: repo, ...(token ? { GH_TOKEN: token } : {}) },
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function githubProblem(e: unknown): string {
  const said = e instanceof Error ? `${e.message} ${String((e as { stderr?: unknown }).stderr ?? "")}` : String(e);
  if (/ENOENT/.test(said) && /\bgh\b/.test(said)) return "The GitHub CLI (gh) isn't installed. Install it from https://cli.github.com, then run gh auth login.";
  if (/auth login|not logged|authentication/i.test(said)) return "The GitHub CLI isn't signed in. Run gh auth login in a terminal, then try again.";
  if (/Name already exists|already exists on this account/i.test(said)) return "A GitHub repository with this name already exists in your account. Rename the folder or that repository, then try again.";
  if (/Could not resolve host|network|timed out|ETIMEDOUT/i.test(said)) return "GitHub couldn't be reached. Check the connection, then try again.";
  const first = said.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return first.slice(0, 200);
}
