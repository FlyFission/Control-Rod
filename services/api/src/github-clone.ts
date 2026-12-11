import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Refusal } from "./refusal.js";
import { repoFolders, type RepoFolder } from "./repo-folders.js";
import { getOriginRemoteUrl, gh } from "./repo-git.js";
import { SAFE_OWNER_REPO, parseGithubOwnerRepoFromUrl, resolveSafeWorkspaceRoot } from "./repo-paths.js";
import { githubListError, listGithubRepos } from "./repos.js";

/**
 * GitHub repositories that are not on this computer yet, and getting one onto it with one press.
 * A person who works from GitHub never has to clone by hand: the board lists their repositories,
 * and picking one clones it into the first Repo folder, where it is then an ordinary local repository.
 */

export interface GithubRepoChoice { name_with_owner: string; is_private: boolean; updated_at: string }
export interface GithubRepoList { repos: GithubRepoChoice[]; error?: string; folder?: string }

/** Folder names one level under the available Repo folders, lower-cased (the default macOS volume ignores case). */
function localNames(folders: RepoFolder[]): Set<string> {
  const names = new Set<string>();
  for (const f of folders) {
    if (!f.available) continue;
    try {
      for (const e of readdirSync(f.real, { withFileTypes: true })) if (e.isDirectory()) names.add(e.name.toLowerCase());
    } catch { /* an unreadable folder lists nothing */ }
  }
  return names;
}

/** Where a clone goes: the first Repo folder that can be read now, else the default folder (made if missing). */
export function cloneFolder(folders: RepoFolder[] = repoFolders()): RepoFolder | null {
  const ready = folders.find((f) => f.available);
  if (ready) return ready;
  const fallback = folders.length === 1 && folders[0]!.default ? folders[0]! : null;
  return fallback;
}

/** The person's GitHub repositories that no Repo folder holds a folder of the same name for. */
export async function githubRepoChoices(list: typeof listGithubRepos = listGithubRepos): Promise<GithubRepoList> {
  const folders = repoFolders();
  const target = cloneFolder(folders);
  const { repos, error } = await list(target?.available ? target.real : undefined);
  if (error) return { repos: [], error };
  const here = localNames(folders);
  return {
    repos: repos
      .filter((r) => !here.has(repoName(r.name_with_owner).toLowerCase()))
      .map((r) => ({ name_with_owner: r.name_with_owner, is_private: r.is_private, updated_at: r.updated_at })),
    ...(target ? { folder: target.typed } : {}),
  };
}

function repoName(ownerRepo: string): string {
  return ownerRepo.split("/")[1]!.replace(/\.git$/i, "");
}

export interface CloneDeps {
  clone?: (ownerRepo: string, dir: string, root: string) => Promise<void>;
  origin?: (dir: string, root: string) => Promise<string>;
}

/**
 * Clones owner/name into the first Repo folder and returns where it landed. A folder of that name
 * already there is used when it is that repository, and refused in plain words when it is not.
 */
export async function cloneGithubRepo(body: unknown, deps: CloneDeps = {}): Promise<{ path: string; folder: string; name: string }> {
  const b = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const wanted = typeof b.github === "string" ? b.github.trim().replace(/\.git$/i, "") : "";
  if (!SAFE_OWNER_REPO.test(wanted) || wanted.split("/").some((s) => s === "." || s === ".." || s.startsWith("."))) {
    throw new Refusal(400, "invalid-repo", "Name a GitHub repository as owner/name.");
  }
  const target = cloneFolder();
  if (!target) {
    throw new Refusal(409, "repo-folder-unavailable", "None of your Repo folders can be read right now. If one is on an external drive, connect it, or add a folder under Repo folders in Setup.");
  }
  if (!target.available) mkdirSync(target.real, { recursive: true, mode: 0o755 });
  const root = resolveSafeWorkspaceRoot(target.real);
  const name = repoName(wanted);
  const dir = join(root, name);
  const origin = deps.origin ?? ((d: string, r: string) => getOriginRemoteUrl(d, r));
  if (existsSync(dir)) {
    const st = lstatSync(dir);
    const same = st.isDirectory() && !st.isSymbolicLink() && parseGithubOwnerRepoFromUrl(await origin(dir, root)) === wanted.toLowerCase();
    if (same) return { path: dir, folder: target.typed, name };
    throw new Refusal(409, "workspace-exists", `${target.typed} already has a folder named ${name} that is not ${wanted}. Rename or move that folder, then pick ${wanted} again.`);
  }
  const clone = deps.clone ?? (async (o: string, d: string, r: string) => {
    // Large repositories take a while; the board says so while this runs.
    await gh(["repo", "clone", o, d], { timeout: 10 * 60_000, ceilingDir: r, host: "github.com" });
  });
  // One copy per destination at a time. The clone goes into a folder of its own beside the
  // destination and is moved into place only when it is complete and the name is still free, so a
  // failure only ever removes that folder and never someone else's.
  return onePerDestination(dir, async () => {
    if (existsSync(dir)) return cloneGithubRepo(body, deps);
    const staging = mkdtempSync(join(root, `.controlrod-clone-${name}-`));
    const into = join(staging, name);
    try {
      try {
        await clone(wanted, into, root);
      } catch (e) {
        throw new Refusal(409, "clone-failed", `Could not get ${wanted} onto this computer. ${cloneProblem(e)}`);
      }
      if (parseGithubOwnerRepoFromUrl(await origin(into, root)) !== wanted.toLowerCase()) {
        throw new Refusal(409, "repo-identity-mismatch", `The copy of ${wanted} does not point to ${wanted}, so it was not kept.`);
      }
      if (existsSync(dir)) throw new Refusal(409, "workspace-exists", `${target.typed} got a folder named ${name} while ${wanted} was being copied. Pick ${wanted} again.`);
      renameSync(into, dir);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    return { path: dir, folder: target.typed, name };
  });
}

const busy = new Map<string, Promise<unknown>>();
/** Runs one copy per destination folder at a time in this server; a second asks after the first. */
async function onePerDestination<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const before = busy.get(dir) ?? Promise.resolve();
  const run = before.catch(() => undefined).then(work);
  busy.set(dir, run);
  try {
    return await run;
  } finally {
    if (busy.get(dir) === run) busy.delete(dir);
  }
}

/** Why a clone failed, with the fix: the same cases as listing (gh missing, signed out, offline), else gh's first line. */
export function cloneProblem(e: unknown): string {
  const said = githubListError(e);
  if (said.includes("isn't installed")) return "The GitHub CLI (gh) isn't installed. Install it from https://cli.github.com, then run gh auth login.";
  if (said.includes("isn't signed in")) return "The GitHub CLI isn't signed in. Run gh auth login in a terminal, then try again.";
  if (said.startsWith("GitHub couldn't be reached")) return "GitHub couldn't be reached. Check your internet connection, then try again.";
  return said;
}
