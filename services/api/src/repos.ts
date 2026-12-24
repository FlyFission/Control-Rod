import { execFile } from "node:child_process";
import { namedFolderHolding } from "./repo-folders.js";
import { historyRepo, isPlainFolder, snapshotFolder, withFolderLock } from "./folder-history.js";
import { HOST_GIT_ARGS, getOriginRemoteUrl, gh, git, gitWithBytes, hostGitEnv, pairsToGitConfigEnv } from "./repo-git.js";
import {
  SAFE_OWNER_REPO,
  assertValidBranch,
  canonicalPathOrResolve,
  defaultWorkspaceRoot,
  expandHomePath,
  isContainedIn,
  isSafeRepoIdentifier,
  isWithinOrEqual,
  parseGithubOwnerRepoFromUrl,
  resolveSafeWorkspaceRoot,
  resolveWithoutSymlinks,
} from "./repo-paths.js";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { freezeWorkspace } from "./outfall.js";
import { Refusal } from "./refusal.js";

const execFileAsync = promisify(execFile);

/**
 * How a local workspace is prepared. Only "worktree" can be bound to a card's run (bindCheckout); the
 * other two still prepare a folder but are not offered in the app until they can be bound (API-1).
 */
export type MaterializeStrategy = "worktree" | "fresh-clone" | "branch";
export type WorkspaceMode = "software" | "capital-projects";

export const CAPITAL_PROJECT_DIRS = ["calculations", "drawings", "specifications"] as const;

export interface LocalRepoInfo {
  name: string;
  path: string;
  branch: string;
  remote_url: string | null;
  dirty: boolean;
}

export interface GithubRepoInfo {
  name_with_owner: string;
  default_branch: string;
  is_private: boolean;
  url: string;
  updated_at: string;
}


/** The local folder name a repository lives in: the name part of a GitHub `owner/name` (without `.git`), or the folder name itself. */
export function localRepoName(repo: string): string {
  return SAFE_OWNER_REPO.test(repo) ? repo.split("/")[1]!.replace(/\.git$/i, "") : repo;
}

/** Checks path existence with lstat so dangling symlinks still report as existing. */
export function pathExistsAny(p: string): boolean {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}


function assertContainedIn(
  root: string,
  candidate: string,
  message = "Path must stay inside workspace root.",
): void {
  if (!isContainedIn(root, candidate)) {
    throw new Refusal(400, "invalid-workspace-root", message);
  }
}

function ensureDirectorySafe(dir: string, label = "Directory"): void {
  if (pathExistsAny(dir) && !lstatSync(dir).isDirectory()) {
    throw new Refusal(400, "invalid-workspace-root", `${label} is not a directory: ${dir}`);
  }
  try {
    mkdirSync(dir, { recursive: true });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Refusal(400, "invalid-workspace-root", `Cannot create ${label.toLowerCase()} ${dir}: ${detail}`);
  }
}


function asBodyRecord(rawBody: unknown): Record<string, unknown> {
  if (rawBody !== null && typeof rawBody === "object" && !Array.isArray(rawBody)) {
    return rawBody as Record<string, unknown>;
  }
  return {};
}


const CRLF_DISABLE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["core.autocrlf", "false"],
  ["core.safecrlf", "false"],
  ["core.eol", "lf"],
];

/**
 * Queries configured `filter.<driver>.*` entries in `repoDir` and returns transient
 * `GIT_CONFIG_COUNT`/`KEY_i`/`VALUE_i` overrides that neutralize clean/smudge/process
 * filters (including `required=true` and driver names with `=`). Line-ending overrides
 * are scoped cleanly: status checks use `"none"`, checkouts use `"safecrlf-only"`, and
 * raw-byte checkpoints use `"all"`.
 */
export async function filterDisableEnv(
  repoDir: string,
  workspaceRoot?: string,
  crlfMode: "none" | "safecrlf-only" | "all" = "none",
): Promise<Record<string, string>> {
  let rawKeys = "";
  try {
    rawKeys = await git(
      ["config", "--name-only", "--get-regexp", "^filter\\..*\\.(clean|smudge|process|required)$"],
      { cwd: repoDir, workspaceRoot },
    );
  } catch (err) {
    // `git config --get-regexp` exits with status 1 when no keys match.
    if ((err as { code?: unknown }).code !== 1) {
      throw err;
    }
  }

  const drivers = new Set<string>();
  for (const line of rawKeys.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^(filter\..+)\.(clean|smudge|process|required)$/i.exec(trimmed);
    if (match?.[1]) {
      drivers.add(match[1]);
    }
  }

  const pairs: Array<readonly [string, string]> =
    crlfMode === "all"
      ? [...CRLF_DISABLE_PAIRS]
      : crlfMode === "safecrlf-only"
        ? [["core.safecrlf", "false"]]
        : [];
  for (const prefix of drivers) {
    pairs.push(
      [`${prefix}.clean`, ""],
      [`${prefix}.smudge`, ""],
      [`${prefix}.process`, ""],
      [`${prefix}.required`, "false"],
    );
  }
  return pairsToGitConfigEnv(pairs);
}

function safeSlug(branch: string): string {
  return branch.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "work";
}


function assertDirectoryOrMissing(dir: string, label = "Directory"): void {
  if (pathExistsAny(dir) && !lstatSync(dir).isDirectory()) {
    throw new Refusal(400, "invalid-workspace-root", `${label} is not a directory: ${dir}`);
  }
}

const STANDARD_LFS_FILTERS: Readonly<Record<string, string>> = {
  "filter.lfs.clean": "git-lfs clean -- %f",
  "filter.lfs.smudge": "git-lfs smudge -- %f",
  "filter.lfs.process": "git-lfs filter-process",
};

function isDangerousLocalGitConfig(rawKey: string, rawValue: string): string | null {
  const key = rawKey.toLowerCase();
  const val = rawValue.trim();

  if (
    key === "core.sshcommand" ||
    key === "core.worktree" ||
    key === "core.hookspath" ||
    key === "core.askpass" ||
    key === "core.gitproxy" ||
    key === "core.alternaterefscommand" ||
    key === "diff.external" ||
    key === "credential.helper" ||
    (key.startsWith("credential.") && key.endsWith(".helper")) ||
    key === "include.path" ||
    (key.startsWith("includeif.") && key.endsWith(".path")) ||
    key.startsWith("uploadpack.")
  ) {
    return rawKey;
  }

  if (key === "core.fsmonitor" && val !== "" && val.toLowerCase() !== "false") {
    return rawKey;
  }

  if (key === "core.bare" && val !== "" && !["false", "0", "no", "off"].includes(val.toLowerCase())) {
    return rawKey;
  }

  if (
    key.startsWith("remote.") &&
    (key.endsWith(".uploadpack") || key.endsWith(".receivepack") || key.endsWith(".proxy") || key.endsWith(".vcs"))
  ) {
    return rawKey;
  }

  if (
    key.startsWith("filter.") &&
    (key.endsWith(".clean") || key.endsWith(".smudge") || key.endsWith(".process"))
  ) {
    if (STANDARD_LFS_FILTERS[key] !== val) {
      return rawKey;
    }
  }

  return null;
}

async function assertSafeGitConfigFile(configPath: string, workspaceRoot: string): Promise<void> {
  if (!pathExistsAny(configPath)) return;
  const st = lstatSync(configPath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Refusal(400, "invalid-workspace-root", `Repository git config must be a regular file: ${configPath}`);
  }

  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(
      "git",
      [...HOST_GIT_ARGS, "config", "--file", configPath, "--no-includes", "--null", "--list"],
      { timeout: 10_000, env: hostGitEnv(workspaceRoot) },
    ));
  } catch (err) {
    throw new Refusal(400, "invalid-workspace-root", `Unreadable repository git config ${configPath}: ${gitProblem(err)}`);
  }

  for (const entry of stdout.split("\0")) {
    if (!entry) continue;
    const nl = entry.indexOf("\n");
    const rawKey = nl === -1 ? entry : entry.slice(0, nl);
    const rawVal = nl === -1 ? "" : entry.slice(nl + 1);
    const disallowed = isDangerousLocalGitConfig(rawKey, rawVal);
    if (disallowed) {
      throw new Refusal(
        400,
        "invalid-workspace-root",
        `Repository git config sets disallowed local key: ${disallowed}`,
      );
    }
  }
}

function resolveGitDirWithCommonDir(gitDir: string, baseCloneDir: string, workspaceRoot: string): string[] {
  const commondirFile = join(gitDir, "commondir");
  if (!pathExistsAny(commondirFile)) {
    return [gitDir];
  }
  const commonStat = lstatSync(commondirFile);
  if (commonStat.isSymbolicLink() || !commonStat.isFile()) {
    throw new Refusal(400, "invalid-workspace-root", `Invalid repository commondir entry: ${commondirFile}`);
  }
  const commonTarget = resolve(gitDir, readFileSync(commondirFile, "utf8").trim());
  if (!isContainedIn(baseCloneDir, commonTarget) && !isContainedIn(workspaceRoot, commonTarget)) {
    throw new Refusal(400, "invalid-workspace-root", "Repository commondir target escapes the workspace.");
  }
  if (!existsSync(commonTarget) || !statSync(commonTarget).isDirectory()) {
    throw new Refusal(
      400,
      "invalid-workspace-root",
      `Repository commondir target must be an existing directory: ${commonTarget}`,
    );
  }
  return [gitDir, commonTarget];
}

function resolveRepoGitDirs(baseCloneDir: string, workspaceRoot: string, isGithub: boolean): string[] {
  const refuseMissingOrInvalid = (githubMessage: string): never => {
    if (!isGithub) {
      throw new Refusal(404, "repo-not-found", `Local repository not found at ${baseCloneDir}`);
    }
    throw new Refusal(409, "workspace-exists", githubMessage);
  };

  const st = lstatSync(baseCloneDir);
  if (!st.isDirectory()) {
    refuseMissingOrInvalid(`Target path already exists and is not a directory: ${baseCloneDir}`);
  }

  const dotGit = join(baseCloneDir, ".git");
  if (!pathExistsAny(dotGit)) {
    refuseMissingOrInvalid(`Existing folder at ${baseCloneDir} is not a Git repository.`);
  }

  const dotGitStat = lstatSync(dotGit);
  if (dotGitStat.isSymbolicLink()) {
    throw new Refusal(400, "invalid-workspace-root", `Repository .git entry must not be a symbolic link: ${dotGit}`);
  }
  if (dotGitStat.isFile()) {
    const content = readFileSync(dotGit, "utf8");
    const match = /^gitdir:\s*(.+)$/m.exec(content);
    if (!match?.[1]) {
      throw new Refusal(400, "invalid-workspace-root", `Invalid .git gitdir reference in ${dotGit}`);
    }
    const targetGitDir = resolve(baseCloneDir, match[1].trim());
    if (!isContainedIn(baseCloneDir, targetGitDir) && !isContainedIn(workspaceRoot, targetGitDir)) {
      throw new Refusal(400, "invalid-workspace-root", "Repository .git gitdir target escapes the workspace.");
    }
    if (!existsSync(targetGitDir) || !statSync(targetGitDir).isDirectory()) {
      throw new Refusal(
        400,
        "invalid-workspace-root",
        `Repository .git gitdir target must be an existing directory: ${targetGitDir}`,
      );
    }
    return resolveGitDirWithCommonDir(targetGitDir, baseCloneDir, workspaceRoot);
  }
  if (!dotGitStat.isDirectory()) {
    throw new Refusal(409, "workspace-exists", `Existing .git entry at ${dotGit} is not a directory or gitfile.`);
  }
  return resolveGitDirWithCommonDir(dotGit, baseCloneDir, workspaceRoot);
}

async function assertSafeWorkingTree(repoDir: string, workspaceRoot: string): Promise<void> {
  let out: string;
  try {
    out = await git(["rev-parse", "--is-bare-repository", "--is-inside-work-tree", "--show-toplevel"], {
      cwd: repoDir,
      workspaceRoot,
    });
  } catch (err) {
    throw new Refusal(400, "invalid-workspace-root", `Invalid git working tree at ${repoDir}: ${gitProblem(err)}`);
  }

  const lines = out.split(/\r?\n/);
  const [isBare, isInsideWorkTree, toplevel] = lines;
  if (isBare !== "false" || isInsideWorkTree !== "true" || !toplevel) {
    throw new Refusal(400, "invalid-workspace-root", `Repository at ${repoDir} must have a non-bare working tree.`);
  }
  if (canonicalPathOrResolve(toplevel) !== canonicalPathOrResolve(repoDir)) {
    throw new Refusal(
      400,
      "invalid-workspace-root",
      `Repository working tree (${toplevel}) does not match ${repoDir}.`,
    );
  }
}

/**
 * Validates that an existing repo directory is a real directory with a non-symlink `.git` directory
 * or a `.git` gitfile whose `gitdir:` target stays inside `baseCloneDir` or `workspaceRoot`,
 * inspects its local git config for disallowed command/boundary keys, and verifies its effective
 * working tree matches `baseCloneDir`.
 */
async function validateExistingRepoDir(baseCloneDir: string, workspaceRoot: string, isGithub: boolean): Promise<void> {
  const gitDirs = resolveRepoGitDirs(baseCloneDir, workspaceRoot, isGithub);
  for (const dir of gitDirs) {
    await assertSafeGitConfigFile(join(dir, "config"), workspaceRoot);
    await assertSafeGitConfigFile(join(dir, "config.worktree"), workspaceRoot);
  }
  await assertSafeWorkingTree(baseCloneDir, workspaceRoot);
}

export const LFS_POINTER_RE = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\r?\noid sha256:([0-9a-f]{64})\r?\nsize (\d+)\r?\n?$/;

export function hashFileSha256(filePath: string): string {
  const hash = createHash("sha256");
  const fd = openSync(filePath, "r");
  const chunk = Buffer.allocUnsafe(64 * 1024);
  try {
    for (;;) {
      const n = readSync(fd, chunk, 0, chunk.length, null);
      if (n <= 0) break;
      hash.update(chunk.subarray(0, n));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest("hex");
}

function hasCleanRealAncestors(
  rootDir: string,
  relPath: string,
  cache?: Map<string, boolean>,
): boolean {
  const parts = relPath.split("/").filter(Boolean);
  if (parts.length <= 1) return true;
  let relAcc = "";
  let absAcc = rootDir;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const seg = parts[i]!;
    relAcc = relAcc ? `${relAcc}/${seg}` : seg;
    absAcc = join(absAcc, seg);
    const cached = cache?.get(relAcc);
    if (cached !== undefined) {
      if (!cached) return false;
      continue;
    }
    const ok = pathExistsAny(absAcc) && !lstatSync(absAcc).isSymbolicLink() && lstatSync(absAcc).isDirectory();
    cache?.set(relAcc, ok);
    if (!ok) return false;
  }
  return true;
}

async function isUnchangedHydratedLfsFile(
  repoDir: string,
  relPath: string,
  workspaceRoot: string,
): Promise<boolean> {
  if (!hasCleanRealAncestors(repoDir, relPath)) return false;
  const fullPath = join(repoDir, relPath);
  if (!pathExistsAny(fullPath)) return false;
  const st = lstatSync(fullPath);
  if (!st.isFile() || st.isSymbolicLink()) return false;

  const attrOut = await git(["check-attr", "filter", "--", relPath], {
    cwd: repoDir,
    workspaceRoot,
  }).catch(() => "");
  if (!/: filter: lfs$/.test(attrOut.trim())) return false;

  const filemodeOut = await git(["config", "--get", "core.filemode"], {
    cwd: repoDir,
    workspaceRoot,
  }).catch(() => "true");
  if (filemodeOut.trim().toLowerCase() !== "false") {
    const lsOut = await git(["ls-files", "-s", "--", relPath], {
      cwd: repoDir,
      workspaceRoot,
    }).catch(() => "");
    const indexedMode = lsOut.split(/\s+/)[0];
    const wtMode = (st.mode & 0o100) !== 0 ? "100755" : "100644";
    if (!indexedMode || indexedMode !== wtMode) return false;
  }

  const indexBlob = await gitWithBytes(["cat-file", "blob", `:${relPath}`], {
    cwd: repoDir,
    workspaceRoot,
  }).catch(() => Buffer.alloc(0));
  if (indexBlob.length === 0 || indexBlob.length > 512) return false;
  const match = LFS_POINTER_RE.exec(indexBlob.toString("utf8"));
  if (!match) return false;
  const expectedSha = match[1]!;
  const expectedSize = Number(match[2]!);
  if (st.size !== expectedSize) return false;
  return hashFileSha256(fullPath) === expectedSha;
}

/**
 * Checks working-tree dirtiness while filters are neutralized, treating hydrated
 * Git LFS files whose size and SHA-256 still match their indexed LFS pointer as clean
 * without invoking `git-lfs` or untrusted filter drivers on the host.
 */
async function inspectRepoDirtiness(
  repoDir: string,
  workspaceRoot: string,
  filterEnv: Record<string, string>,
): Promise<{ dirty: boolean; hasHydratedLfsClean: boolean }> {
  // Always override status.showUntrackedFiles=no and diff.ignoreSubmodules=all so hidden changes still block removal.
  const raw = await gitWithBytes(
    ["status", "--porcelain=v1", "--untracked-files=normal", "--ignore-submodules=none", "-z"],
    {
      cwd: repoDir,
      workspaceRoot,
      extraEnv: filterEnv,
    },
  );
  const records = splitNullRecords(raw);
  if (records.length === 0) return { dirty: false, hasHydratedLfsClean: false };

  let hasHydratedLfsClean = false;
  for (let i = 0; i < records.length; i += 1) {
    const entry = records[i]!.toString("utf8");
    if (entry.length < 4) return { dirty: true, hasHydratedLfsClean };
    const xy = entry.slice(0, 2);
    const relPath = entry.slice(3);
    if (xy[0] === "R" || xy[0] === "C") {
      // Rename/copy porcelain-z records emit an extra source path record; always dirty.
      return { dirty: true, hasHydratedLfsClean };
    }
    if (xy !== " M") {
      return { dirty: true, hasHydratedLfsClean };
    }
    if (await isUnchangedHydratedLfsFile(repoDir, relPath, workspaceRoot)) {
      hasHydratedLfsClean = true;
      continue;
    }
    return { dirty: true, hasHydratedLfsClean };
  }
  return { dirty: false, hasHydratedLfsClean };
}

async function scanLocalRepos(root: string): Promise<LocalRepoInfo[]> {
  if (!existsSync(root)) return [];
  const entries = readdirSync(root, { withFileTypes: true });
  const repos: LocalRepoInfo[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const full = join(root, entry.name);
    try {
      await validateExistingRepoDir(full, root, false);
    } catch {
      continue;
    }
    try {
      const filterEnv = await filterDisableEnv(full, root);
      const [branch, remote, dirtiness] = await Promise.all([
        git(["rev-parse", "--abbrev-ref", "HEAD"], { cwd: full, workspaceRoot: root }).catch(() => "HEAD"),
        getOriginRemoteUrl(full, root),
        inspectRepoDirtiness(full, root, filterEnv).catch(() => ({ dirty: false, hasHydratedLfsClean: false })),
      ]);
      repos.push({
        name: entry.name,
        path: full,
        branch,
        remote_url: remote || null,
        dirty: dirtiness.dirty,
      });
    } catch {
      // Skip unreadable directories
    }
  }
  return repos.sort((a, b) => a.name.localeCompare(b.name));
}

export async function listGithubRepos(ceilingDir?: string): Promise<{ repos: GithubRepoInfo[]; error: string | null }> {
  try {
    const raw = await gh(
      [
        "repo",
        "list",
        "--limit",
        "40",
        "--json",
        "nameWithOwner,defaultBranchRef,isPrivate,url,updatedAt",
      ],
      { ceilingDir },
    );
    const parsed = JSON.parse(raw) as Array<{
      nameWithOwner: string;
      defaultBranchRef?: { name?: string } | null;
      isPrivate: boolean;
      url: string;
      updatedAt: string;
    }>;
    return {
      repos: parsed.map((r) => ({
        name_with_owner: r.nameWithOwner,
        default_branch: r.defaultBranchRef?.name ?? "main",
        is_private: r.isPrivate,
        url: r.url,
        updated_at: r.updatedAt,
      })),
      error: null,
    };
  } catch (err) {
    return { repos: [], error: githubListError(err) };
  }
}

/**
 * Why `gh repo list` failed, in plain words with the fix. The common cases (gh missing, not signed
 * in, no network) get a sentence of their own; anything else keeps gh's first line, after a plain lead.
 */
export function githubListError(err: unknown): string {
  const e = (err ?? {}) as { code?: unknown; killed?: unknown; signal?: unknown; stderr?: unknown; message?: unknown };
  const text = `${typeof e.stderr === "string" ? e.stderr : ""}\n${typeof e.message === "string" ? e.message : ""}`;
  if (e.code === "ENOENT") {
    return "GitHub repositories can't be listed because the GitHub CLI (gh) isn't installed. Install it from https://cli.github.com, then run gh auth login.";
  }
  if (/gh auth login|not logged in|authentication required|HTTP 401|bad credentials|no oauth token/i.test(text)) {
    return "GitHub repositories can't be listed because the GitHub CLI isn't signed in. Run gh auth login in a terminal, then open this again.";
  }
  if (e.killed === true || e.signal === "SIGTERM" || /could not resolve|dial tcp|connection refused|network is unreachable|i\/o timeout|timed out|ENOTFOUND|EAI_AGAIN|ECONNRESET|error connecting to/i.test(text)) {
    return "GitHub couldn't be reached to list your repositories. Check your internet connection, then open this again.";
  }
  const said = (typeof e.stderr === "string" && e.stderr.trim() ? e.stderr : typeof e.message === "string" ? e.message.replace(/^Command failed:[^\n]*\n?/, "") : "")
    .trim()
    .split("\n")[0]
    ?.slice(0, 200);
  return said ? `GitHub repositories can't be listed. The GitHub CLI said: ${said}` : "GitHub repositories can't be listed right now.";
}

function resolveSafeRemovalTarget(
  rawPath: string,
  home: string,
  workspaceRoot: string,
): string | null {
  const expanded = expandHomePath(rawPath, home);
  if (!expanded) return null;
  return resolveWithoutSymlinks(expanded, workspaceRoot);
}

/**
 * Returns true if removing `worktreePath` (for `repoPath` inside `workspaceRoot`) is unsafe:
 * empty, `~user` form, root/home/workspace/repo itself, uncontained `repoPath` or `worktreePath`,
 * symlinked path component, ancestor of `repoPath`, or inside `repoPath/.git`.
 */
export function isDangerousWorktreeRemovalPath(
  worktreePath: string,
  repoPath: string,
  workspaceRoot: string,
): boolean {
  const home = canonicalPathOrResolve(homedir());
  const expandedRoot = expandHomePath(workspaceRoot, home);
  if (!expandedRoot) return true;
  try {
    const resolvedRoot = resolveWithoutSymlinks(expandedRoot, namedFolderHolding(expandedRoot)?.real ?? homedir());
    const resolvedWt = resolveSafeRemovalTarget(worktreePath, home, resolvedRoot);
    const resolvedRepo = resolveSafeRemovalTarget(repoPath, home, resolvedRoot);
    if (!resolvedWt || !resolvedRepo) return true;
    if (
      resolvedWt === "/" ||
      resolvedWt === home ||
      resolvedWt === resolvedRoot ||
      resolvedWt === resolvedRepo
    ) {
      return true;
    }
    const repoDotGit = join(resolvedRepo, ".git");
    if (
      !isContainedIn(resolvedRoot, resolvedRepo) ||
      !isContainedIn(resolvedRoot, resolvedWt) ||
      isContainedIn(resolvedWt, resolvedRepo) ||
      resolvedWt === repoDotGit ||
      isContainedIn(repoDotGit, resolvedWt)
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

async function findRegisteredWorktree(
  resolvedRepo: string,
  resolvedWt: string,
  workspaceRoot: string,
): Promise<string | null> {
  const listOut = await git(["worktree", "list", "--porcelain"], {
    cwd: resolvedRepo,
    workspaceRoot,
  });
  for (const line of listOut.split(/\r?\n/)) {
    if (!line.startsWith("worktree ")) continue;
    const raw = line.slice("worktree ".length).trim();
    if (canonicalPathOrResolve(raw) === resolvedWt) {
      return raw;
    }
  }
  return null;
}

async function hasInitializedSubmodule(
  repoDir: string,
  workspaceRoot: string,
  extraEnv?: Record<string, string>,
): Promise<boolean> {
  const raw = await gitWithBytes(["ls-files", "-s", "-z"], {
    cwd: repoDir,
    workspaceRoot,
    ...(extraEnv !== undefined ? { extraEnv } : {}),
  });
  for (const rec of splitNullRecords(raw)) {
    const line = rec.toString("utf8");
    if (!line.startsWith("160000 ")) continue;
    const tabIdx = line.indexOf("\t");
    if (tabIdx < 0) continue;
    const relPath = line.slice(tabIdx + 1);
    if (relPath && pathExistsAny(join(repoDir, relPath, ".git"))) {
      return true;
    }
  }
  return false;
}

/** A checkout a queued or running run is bound to: the run's id and the checkout's path. */
export type HeldCheckout = { run: string; path: string };

export async function removeWorktreeSafely(opts: {
  worktreePath: string;
  repoPath: string;
  workspaceRoot?: string;
  force?: boolean;
  /** The checkouts runs hold now; a worktree that is one of them, or holds one, is not removed. */
  held?: () => Promise<HeldCheckout[]>;
}): Promise<{ removed: string }> {
  const workspaceRoot = resolveSafeWorkspaceRoot(opts.workspaceRoot);
  if (isDangerousWorktreeRemovalPath(opts.worktreePath, opts.repoPath, workspaceRoot)) {
    throw new Refusal(
      400,
      "unsafe-worktree-path",
      `Refusing to remove protected or out-of-bounds worktree path: ${opts.worktreePath}`,
    );
  }
  const home = canonicalPathOrResolve(homedir());
  const resolvedWt = resolveSafeRemovalTarget(opts.worktreePath, home, workspaceRoot)!;
  const resolvedRepo = resolveSafeRemovalTarget(opts.repoPath, home, workspaceRoot)!;
  const force = opts.force === true;
  // A run's agent works in its checkout: removing it mid-run loses the work and fails the run
  // without a clear reason, so the worktree waits until no queued or running run holds it.
  if (opts.held) {
    const target = canonicalPathOrResolve(resolvedWt);
    const holder = (await opts.held()).find((h) => isWithinOrEqual(target, canonicalPathOrResolve(h.path)) !== null);
    if (holder) {
      throw new Refusal(
        409,
        "worktree-in-use",
        `Run ${holder.run} is working in this worktree, so it was not removed. Wait for the run to finish, or stop it, then remove the worktree.`,
      );
    }
  }

  if (!pathExistsAny(resolvedRepo)) {
    throw new Refusal(404, "repo-not-found", `Repository not found at ${resolvedRepo}`);
  }
  resolveRepoGitDirs(resolvedRepo, workspaceRoot, false);
  await assertSafeWorkingTree(resolvedRepo, workspaceRoot);

  let targetArg = resolvedWt;
  let filterEnv: Record<string, string> | undefined;
  let passSingleForce = force;

  if (!pathExistsAny(resolvedWt)) {
    const registeredPath = await findRegisteredWorktree(resolvedRepo, resolvedWt, workspaceRoot);
    if (registeredPath === null) {
      throw new Refusal(404, "worktree-not-found", `Worktree not found: ${resolvedWt}`);
    }
    targetArg = registeredPath;
  } else {
    if (!lstatSync(resolvedWt).isDirectory()) {
      throw new Refusal(400, "unsafe-worktree-path", `Worktree path is not a directory: ${resolvedWt}`);
    }
    filterEnv = await filterDisableEnv(resolvedWt, workspaceRoot);
    if (!force) {
      // Git refuses to remove a worktree with a submodule checked out in it, changed or not. Refuse
      // first, without git opening the submodule, whose settings are its own.
      if (await hasInitializedSubmodule(resolvedWt, workspaceRoot, filterEnv)) {
        throw new Refusal(
          409,
          "worktree-dirty",
          "Worktree has a submodule checked out in it. Save what you need from it, or pass force=true.",
        );
      }
      const { dirty, hasHydratedLfsClean } = await inspectRepoDirtiness(resolvedWt, workspaceRoot, filterEnv);
      if (dirty) {
        throw new Refusal(
          409,
          "worktree-dirty",
          "Worktree has uncommitted changes. Commit, checkpoint, or pass force=true.",
        );
      }
      if (hasHydratedLfsClean) {
        // Hydrated LFS files match their indexed pointer bytes; single --force still preserves worktree locks.
        passSingleForce = true;
      }
    }
  }

  await git(["worktree", "remove", ...(passSingleForce ? ["--force"] : []), targetArg], {
    cwd: resolvedRepo,
    workspaceRoot,
    ...(filterEnv !== undefined ? { extraEnv: filterEnv } : {}),
  });
  if ((await findRegisteredWorktree(resolvedRepo, resolvedWt, workspaceRoot)) !== null) {
    throw new Refusal(400, "git-failed", `Worktree registration still exists after removal: ${resolvedWt}`);
  }
  return { removed: resolvedWt };
}

/**
 * Captures a private git checkpoint ref (`refs/cr-checkpoints/...`) using a
 * temporary GIT_INDEX_FILE so the workspace's real index and HEAD are untouched.
 * Checkpoints on Git LFS repositories neutralize clean/smudge/process filters and
 * record raw working-tree or pointer bytes without invoking external filter drivers.
 */
export function splitNullRecords(buf: Buffer): Buffer[] {
  const parts: Buffer[] = [];
  let start = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i] === 0) {
      if (i > start) parts.push(buf.subarray(start, i));
      start = i + 1;
    }
  }
  if (start < buf.length) parts.push(buf.subarray(start));
  return parts;
}

async function prepareTempIndexFlags(
  repoDir: string,
  workspaceRoot: string,
  indexEnv: Record<string, string>,
): Promise<void> {
  const raw = await gitWithBytes(["ls-files", "-v", "-z"], {
    cwd: repoDir,
    workspaceRoot,
    extraEnv: indexEnv,
  });
  const records = splitNullRecords(raw);
  if (records.length === 0) return;

  const assumedUnchangedPaths: Buffer[] = [];
  const presentSkipPaths: Buffer[] = [];
  for (const rec of records) {
    if (rec.length < 3) continue;
    const tag = String.fromCharCode(rec[0]!);
    const pathBuf = rec.subarray(2);
    if (/^[a-z]$/.test(tag)) assumedUnchangedPaths.push(pathBuf);
    if (tag === "S" || tag === "s") {
      const relPath = pathBuf.toString("utf8");
      if (pathExistsAny(join(repoDir, relPath))) {
        presentSkipPaths.push(pathBuf);
      }
    }
  }

  if (assumedUnchangedPaths.length > 0) {
    await gitWithBytes(["update-index", "--no-assume-unchanged", "-z", "--stdin"], {
      cwd: repoDir,
      workspaceRoot,
      extraEnv: indexEnv,
      input: Buffer.concat([...assumedUnchangedPaths.map((p) => Buffer.concat([p, Buffer.from([0])]))]),
    });
  }
  if (presentSkipPaths.length > 0) {
    await gitWithBytes(["update-index", "--no-skip-worktree", "-z", "--stdin"], {
      cwd: repoDir,
      workspaceRoot,
      extraEnv: indexEnv,
      input: Buffer.concat([...presentSkipPaths.map((p) => Buffer.concat([p, Buffer.from([0])]))]),
    });
  }
}

async function readSubmoduleHead(subDir: string, subBoundary: string): Promise<string | null> {
  const subGit = join(subDir, ".git");
  if (!pathExistsAny(subGit)) return null;
  resolveRepoGitDirs(subDir, subBoundary, false);
  try {
    const sha = (await git(["rev-parse", "--verify", "HEAD"], { cwd: subDir, workspaceRoot: subBoundary })).trim();
    return sha || null;
  } catch {
    return null;
  }
}

async function stageRawWorkingTreeBlobs(
  repoDir: string,
  workspaceRoot: string,
  indexEnv: Record<string, string>,
): Promise<void> {
  const cachedRaw = await gitWithBytes(["ls-files", "-s", "-v", "-z"], {
    cwd: repoDir,
    workspaceRoot,
    extraEnv: indexEnv,
  });
  const tracked = new Map<string, { tag: string; mode: string; oid: string; stage: string }>();
  for (const rec of splitNullRecords(cachedRaw)) {
    const line = rec.toString("utf8");
    const tabIdx = line.indexOf("\t");
    if (tabIdx < 0 || line.length < 3) continue;
    const tag = line[0]!;
    const meta = line.slice(2, tabIdx).split(" ");
    const mode = meta[0];
    const oid = meta[1];
    const stage = meta[2];
    const relPath = line.slice(tabIdx + 1);
    if (!mode || !oid || !stage || !relPath) continue;
    tracked.set(relPath, { tag, mode, oid, stage });
  }

  const ancestorCache = new Map<string, boolean>();
  const deletedPaths: Buffer[] = [];
  const cacheInfoArgs: string[] = [];
  const regularCandidates: Array<{ mode: string; prevOid: string | null; prevStage: string | null; relPath: string }> =
    [];
  const symlinkCandidates: Array<{ prevOid: string | null; prevStage: string | null; relPath: string; target: string }> =
    [];

  const subBoundary = isWithinOrEqual(workspaceRoot, repoDir) !== null ? workspaceRoot : repoDir;

  for (const [relPath, entry] of tracked) {
    if (entry.tag === "S" || entry.tag === "s") continue;
    const fullPath = join(repoDir, relPath);
    if (!hasCleanRealAncestors(repoDir, relPath, ancestorCache) || !pathExistsAny(fullPath)) {
      deletedPaths.push(Buffer.from(relPath, "utf8"));
      continue;
    }
    const st = lstatSync(fullPath);
    if (entry.mode === "160000" && st.isDirectory()) {
      const subHead = await readSubmoduleHead(fullPath, subBoundary);
      if (subHead && (entry.stage !== "0" || subHead !== entry.oid)) {
        cacheInfoArgs.push("--cacheinfo", `160000,${subHead},${relPath}`);
      }
      continue;
    }
    if (st.isSymbolicLink()) {
      symlinkCandidates.push({
        prevOid: entry.oid,
        prevStage: entry.stage,
        relPath,
        target: readlinkSync(fullPath),
      });
    } else if (st.isFile()) {
      const mode = (st.mode & 0o100) !== 0 ? "100755" : "100644";
      regularCandidates.push({ mode, prevOid: entry.oid, prevStage: entry.stage, relPath });
    } else {
      // Tracked file was replaced by a directory (or non-file node); remove obsolete entry first.
      deletedPaths.push(Buffer.from(relPath, "utf8"));
    }
  }

  const untrackedRaw = await gitWithBytes(["ls-files", "--others", "--exclude-standard", "-z"], {
    cwd: repoDir,
    workspaceRoot,
    extraEnv: indexEnv,
  });
  for (const rec of splitNullRecords(untrackedRaw)) {
    const rawRelPath = rec.toString("utf8");
    const isDirEntry = rawRelPath.endsWith("/");
    const relPath = isDirEntry ? rawRelPath.slice(0, -1) : rawRelPath;
    if (!relPath || tracked.has(relPath)) continue;
    if (!hasCleanRealAncestors(repoDir, relPath, ancestorCache)) continue;
    const fullPath = join(repoDir, relPath);
    if (!pathExistsAny(fullPath)) continue;
    const st = lstatSync(fullPath);
    if (isDirEntry) {
      if (st.isDirectory() && pathExistsAny(join(fullPath, ".git"))) {
        const subHead = await readSubmoduleHead(fullPath, subBoundary);
        if (!subHead) {
          throw new Refusal(
            400,
            "git-failed",
            `Embedded repository has no HEAD commit to checkpoint: ${relPath}`,
          );
        }
        cacheInfoArgs.push("--cacheinfo", `160000,${subHead},${relPath}`);
      }
      continue;
    }
    if (st.isSymbolicLink()) {
      symlinkCandidates.push({
        prevOid: null,
        prevStage: null,
        relPath,
        target: readlinkSync(fullPath),
      });
    } else if (st.isFile()) {
      const mode = (st.mode & 0o100) !== 0 ? "100755" : "100644";
      regularCandidates.push({ mode, prevOid: null, prevStage: null, relPath });
    }
  }

  if (deletedPaths.length > 0) {
    await gitWithBytes(["update-index", "--force-remove", "-z", "--stdin"], {
      cwd: repoDir,
      workspaceRoot,
      extraEnv: indexEnv,
      input: Buffer.concat(deletedPaths.map((p) => Buffer.concat([p, Buffer.from([0])]))),
    });
  }

  const CHUNK = 200;
  for (let i = 0; i < regularCandidates.length; i += CHUNK) {
    const batch = regularCandidates.slice(i, i + CHUNK);
    const out = await git(
      ["hash-object", "-w", "--no-filters", "--", ...batch.map((c) => c.relPath)],
      { cwd: repoDir, workspaceRoot, extraEnv: indexEnv },
    );
    const oids = out ? out.split(/\r?\n/) : [];
    if (oids.length !== batch.length) {
      throw new Error(`hash-object returned ${oids.length} oids for ${batch.length} paths`);
    }
    batch.forEach((c, idx) => {
      const rawOid = oids[idx]!.trim();
      const prevMode = tracked.get(c.relPath)?.mode;
      if (rawOid && (c.prevStage !== "0" || rawOid !== c.prevOid || prevMode !== c.mode)) {
        cacheInfoArgs.push("--cacheinfo", `${c.mode},${rawOid},${c.relPath}`);
      }
    });
  }

  for (const sym of symlinkCandidates) {
    const out = await gitWithBytes(["hash-object", "-w", "--stdin"], {
      cwd: repoDir,
      workspaceRoot,
      extraEnv: indexEnv,
      input: Buffer.from(sym.target, "utf8"),
    });
    const rawOid = out.toString("utf8").trim();
    const prevMode = tracked.get(sym.relPath)?.mode;
    if (rawOid && (sym.prevStage !== "0" || rawOid !== sym.prevOid || prevMode !== "120000")) {
      cacheInfoArgs.push("--cacheinfo", `120000,${rawOid},${sym.relPath}`);
    }
  }

  for (let i = 0; i < cacheInfoArgs.length; i += CHUNK * 2) {
    await git(["update-index", "--add", "--replace", ...cacheInfoArgs.slice(i, i + CHUNK * 2)], {
      cwd: repoDir,
      workspaceRoot,
      extraEnv: indexEnv,
    });
  }
}

export async function createCheckpoint(opts: {
  repoDir: string;
  label?: string;
  workspaceRoot?: string;
}): Promise<{ ref: string; commit_sha: string; tree_sha: string }> {
  if (opts.label !== undefined && typeof opts.label !== "string") {
    throw new Refusal(400, "invalid", "label must be a string.");
  }
  const home = canonicalPathOrResolve(homedir());
  const expandedRepo = expandHomePath(opts.repoDir, home);
  if (!expandedRepo) {
    throw new Refusal(400, "invalid-repo-path", "repo_path is required.");
  }

  let workspaceRoot: string;
  let repoDir: string;
  if (opts.workspaceRoot !== undefined) {
    workspaceRoot = resolveSafeWorkspaceRoot(opts.workspaceRoot);
    if (!isContainedIn(workspaceRoot, expandedRepo)) {
      throw new Refusal(400, "invalid-repo-path", "repo_path must be inside the workspace root.");
    }
    repoDir = resolveWithoutSymlinks(expandedRepo, workspaceRoot);
  } else {
    workspaceRoot = defaultWorkspaceRoot();
    repoDir = resolveWithoutSymlinks(expandedRepo);
  }

  if (!pathExistsAny(repoDir)) {
    throw new Refusal(404, "repo-not-found", `Repository not found: ${repoDir}`);
  }
  resolveRepoGitDirs(repoDir, workspaceRoot, false);
  await assertSafeWorkingTree(repoDir, workspaceRoot);

  const filterEnv = await filterDisableEnv(repoDir, workspaceRoot, "all");
  const tempIndex = join(tmpdir(), `cr-checkpoint-index-${randomUUID()}`);
  const indexEnv: Record<string, string> = {
    ...filterEnv,
    GIT_INDEX_FILE: tempIndex,
    GIT_AUTHOR_NAME: "Control-Rod Checkpoint",
    GIT_AUTHOR_EMAIL: "checkpoint@control-rod.local",
    GIT_COMMITTER_NAME: "Control-Rod Checkpoint",
    GIT_COMMITTER_EMAIL: "checkpoint@control-rod.local",
  };
  try {
    let headSha: string | null = null;
    try {
      headSha = await git(["rev-parse", "--verify", "HEAD"], { cwd: repoDir, workspaceRoot });
    } catch {
      headSha = null;
    }
    const idxPath = await git(["rev-parse", "--path-format=absolute", "--git-path", "index"], {
      cwd: repoDir,
      workspaceRoot,
    });
    if (pathExistsAny(idxPath)) {
      if (lstatSync(idxPath).isSymbolicLink()) {
        throw new Refusal(400, "invalid-workspace-root", `Repository index must not be a symbolic link: ${idxPath}`);
      }
      copyFileSync(idxPath, tempIndex);
      await prepareTempIndexFlags(repoDir, workspaceRoot, indexEnv);
    } else if (headSha) {
      await git(["read-tree", "HEAD"], { cwd: repoDir, workspaceRoot, extraEnv: indexEnv });
    }
    await stageRawWorkingTreeBlobs(repoDir, workspaceRoot, indexEnv);
    const treeSha = await git(["write-tree"], { cwd: repoDir, workspaceRoot, extraEnv: indexEnv });
    const labelSlug = safeSlug(safeSlug(opts.label ?? "snapshot").replace(/^\.+|\.{2,}/g, "-"));
    const stamp = Date.now().toString(36);
    const ref = `refs/cr-checkpoints/${labelSlug}-${stamp}-${randomUUID()}`;
    const commitArgs = [
      "commit-tree",
      treeSha,
      ...(headSha ? ["-p", headSha] : []),
      "-m",
      `control-rod checkpoint: ${opts.label ?? "snapshot"}`,
    ];
    const commitSha = await git(commitArgs, { cwd: repoDir, workspaceRoot, extraEnv: indexEnv });
    await git(["update-ref", ref, commitSha, ""], { cwd: repoDir, workspaceRoot });
    return { ref, commit_sha: commitSha, tree_sha: treeSha };
  } finally {
    rmSync(tempIndex, { force: true });
    rmSync(`${tempIndex}.lock`, { force: true });
  }
}

export function scaffoldCapitalProjectDirs(targetDir: string): string[] {
  const created: string[] = [];
  for (const dir of CAPITAL_PROJECT_DIRS) {
    const full = join(targetDir, dir);
    mkdirSync(full, { recursive: true });
    created.push(dir);
  }
  return created;
}

/** Validate explicit capture input, never text headers, before recording checkout authority. */
export async function bindCheckout(selection: unknown) {
  const body = asBodyRecord(selection);
  if (typeof body.repo !== "string" || !isSafeRepoIdentifier(body.repo) ||
      typeof body.local_path !== "string" || !isAbsolute(body.local_path) ||
      typeof body.branch !== "string") {
    throw new Refusal(400, "invalid-repo-path", "Specify a prepared repository path, repository and branch.");
  }
  const root = resolveSafeWorkspaceRoot(body.workspace_root);
  const path = resolveWithoutSymlinks(body.local_path);
  if (path === root || !isContainedIn(root, path)) {
    throw new Refusal(400, "invalid-repo-path", "The checkout must be inside its workspace root.");
  }
  const branch = assertValidBranch(body.branch);
  const repo = body.repo;
  const isGithub = SAFE_OWNER_REPO.test(repo);
  const repoName = isGithub ? repo.split("/")[1]!.replace(/\.git$/i, "") : repo;
  const base = join(root, repoName);
  const linked = join(root, ".worktrees", repoName, safeSlug(branch));
  // A plain folder's cards work in the history Control Rod keeps beside it (folder-history.ts).
  const history = join(historyRepo(root, repoName), ".git");
  const fresh = join(root, `${repoName}-${safeSlug(branch)}`);
  if (![base, linked, fresh].includes(path)) {
    throw new Refusal(409, "repo-identity-mismatch", "The checkout path does not match the prepared repository and branch.");
  }
  // The author gets write access to the checkout. A base or fresh clone keeps .git inside it, so
  // hooks and config would be writable; only a linked worktree keeps Git administration outside.
  // The fresh-clone and branch strategies are therefore not offered in the app (API-1). Binding a fresh
  // clone would need its Git folder kept outside the checkout (for example --separate-git-dir) and the
  // daemon's custody checks qualified for it; that is a follow-up, not done here.
  if (path !== linked) {
    throw new Refusal(409, "checkout-not-linked-worktree", "A card can only work in its own git worktree. A fresh clone or a branch in your main clone keeps Git's own files inside the folder, where the agent could change them.");
  }
  return withGitRefusal(async () => {
    await validateExistingRepoDir(path, root, isGithub);
    const opts = { cwd: path, workspaceRoot: root };
    const actualBranch = await git(["symbolic-ref", "--short", "HEAD"], opts);
    if (actualBranch !== branch) {
      throw new Refusal(409, "invalid-branch", "The prepared checkout is on a different branch. Prepare it again.");
    }
    if (isGithub) {
      const origin = await git(["remote", "get-url", "origin"], opts);
      if (parseGithubOwnerRepoFromUrl(origin) !== repo.replace(/\.git$/i, "").toLowerCase()) {
        throw new Refusal(409, "repo-identity-mismatch", "The checkout points to a different repository.");
      }
    }
    const head = await git(["rev-parse", "--verify", "HEAD^{commit}"], opts);
    const gitDir = await git(["rev-parse", "--absolute-git-dir"], opts);
    const commonDir = await git(["rev-parse", "--path-format=absolute", "--git-common-dir"], opts);
    // The worktree must belong to the named repository: its common Git directory is the base
    // clone's own, not another repository's placed at this path (GitHub origin is checked above).
    const common = resolveWithoutSymlinks(commonDir);
    if (common !== resolveWithoutSymlinks(join(base, ".git")) && (isGithub || common !== resolveWithoutSymlinks(history))) {
      throw new Refusal(409, "repo-identity-mismatch", "The worktree does not belong to the named repository's base clone.");
    }
    for (const dir of [gitDir, commonDir]) {
      const real = resolveWithoutSymlinks(dir);
      if (!isContainedIn(root, real)) {
        throw new Refusal(400, "invalid-repo-path", "Git administration must stay inside the workspace root.");
      }
      if (real === path || isContainedIn(path, real)) {
        throw new Refusal(409, "checkout-not-linked-worktree", "Git administration is inside the checkout, so the author would be able to write it.");
      }
    }
    return { repo, root, path, branch, head, git_dir: gitDir, common_dir: commonDir };
  });
}

interface MaterializeContext {
  repo: string;
  repoName: string;
  isGithub: boolean;
  branch: string;
  baseBranch: string | undefined;
  strategy: MaterializeStrategy;
  mode: WorkspaceMode;
  workspaceRoot: string;
  baseCloneDir: string;
  /** The checkouts runs hold now; a stale registration at one of them is not repaired. */
  held?: () => Promise<HeldCheckout[]>;
}

function parseMaterializeRequest(rawBody: unknown): MaterializeContext {
  const body = asBodyRecord(rawBody);
  if (typeof body.repo !== "string") {
    throw new Refusal(400, "invalid-repo", "Specify a GitHub repo (owner/name) or local repo folder name.");
  }
  if (typeof body.branch !== "string") {
    throw new Refusal(400, "invalid-branch", "Specify a valid Git branch name.");
  }
  if (body.base_branch !== undefined && typeof body.base_branch !== "string") {
    throw new Refusal(400, "invalid-branch", "Base branch name must be a string.");
  }
  if (body.workspace_root !== undefined && typeof body.workspace_root !== "string") {
    throw new Refusal(400, "invalid-workspace-root", "Workspace root must be a string.");
  }
  if (
    body.strategy !== undefined &&
    body.strategy !== "worktree" &&
    body.strategy !== "fresh-clone" &&
    body.strategy !== "branch"
  ) {
    throw new Refusal(400, "invalid-strategy", "Strategy must be one of worktree, fresh-clone, or branch.");
  }
  if (body.mode !== undefined && body.mode !== "software" && body.mode !== "capital-projects") {
    throw new Refusal(400, "invalid", "mode must be 'software' or 'capital-projects'.");
  }

  const repo = body.repo.trim();
  if (!isSafeRepoIdentifier(repo)) {
    throw new Refusal(400, "invalid-repo", "Specify a GitHub repo (owner/name) or local repo folder name.");
  }
  const branch = assertValidBranch(body.branch, "branch");
  const baseBranch = body.base_branch?.trim() ? assertValidBranch(body.base_branch, "base_branch") : undefined;
  const strategy: MaterializeStrategy = body.strategy ?? "worktree";
  const mode: WorkspaceMode = body.mode ?? "software";
  const workspaceRoot = resolveSafeWorkspaceRoot(body.workspace_root);
  const isGithub = SAFE_OWNER_REPO.test(repo);
  const repoName = localRepoName(repo);
  const baseCloneDir = join(workspaceRoot, repoName);

  return {
    repo,
    repoName,
    isGithub,
    branch,
    baseBranch,
    strategy,
    mode,
    workspaceRoot,
    baseCloneDir,
  };
}

async function ensureBaseClone(ctx: MaterializeContext): Promise<void> {
  if (pathExistsAny(ctx.baseCloneDir)) {
    await validateExistingRepoDir(ctx.baseCloneDir, ctx.workspaceRoot, ctx.isGithub);
    if (ctx.isGithub) {
      const expectedOwnerRepo = ctx.repo.replace(/\.git$/i, "").toLowerCase();
      const remoteUrl = await getOriginRemoteUrl(ctx.baseCloneDir, ctx.workspaceRoot);
      const actualOwnerRepo = parseGithubOwnerRepoFromUrl(remoteUrl);
      if (!actualOwnerRepo || actualOwnerRepo !== expectedOwnerRepo) {
        throw new Refusal(
          409,
          "repo-identity-mismatch",
          `Existing folder at ${ctx.baseCloneDir} points to ${actualOwnerRepo ?? "a missing or non-GitHub origin"} instead of ${expectedOwnerRepo}.`,
        );
      }
    }
    return;
  }

  if (!ctx.isGithub) {
    throw new Refusal(404, "repo-not-found", `Local repository not found at ${ctx.baseCloneDir}`);
  }
  await gh(["repo", "clone", ctx.repo, ctx.baseCloneDir], { timeout: 60_000, ceilingDir: ctx.workspaceRoot });
}

async function checkoutOrCreateBranch(
  repoDir: string,
  branch: string,
  workspaceRoot: string,
  options: { baseBranch?: string | undefined; worktreeTargetDir?: string | undefined } = {},
): Promise<void> {
  const [existing, filterEnv] = await Promise.all([
    git(["branch", "--list", branch], { cwd: repoDir, workspaceRoot }),
    filterDisableEnv(repoDir, workspaceRoot, "safecrlf-only"),
  ]);
  // A repository made by `git init` a moment ago has nothing to branch from; Git's own words for it
  // ("Needed a single revision") tell nobody what to do.
  if (!existing && !options.baseBranch && !(await git(["rev-parse", "-q", "--verify", "HEAD^{commit}"], { cwd: repoDir, workspaceRoot }).catch(() => ""))) {
    throw new Refusal(409, "repo-no-commits", `${basename(repoDir)} has no commits yet, so there is nothing to start a branch from. Commit something in it first, for example a README, then try again.`);
  }
  if (options.worktreeTargetDir) {
    const args = existing
      ? ["worktree", "add", options.worktreeTargetDir, branch]
      : [
          "worktree",
          "add",
          "-b",
          branch,
          options.worktreeTargetDir,
          ...(options.baseBranch ? [options.baseBranch] : []),
        ];
    await git(args, { cwd: repoDir, workspaceRoot, extraEnv: filterEnv });
    return;
  }
  const args = existing
    ? ["checkout", branch]
    : ["checkout", "-b", branch, ...(options.baseBranch ? [options.baseBranch] : [])];
  await git(args, { cwd: repoDir, workspaceRoot, extraEnv: filterEnv });
}

/**
 * Why a checkout folder cannot be made. Folder names come from the branch name with symbols turned
 * into dashes, so "feat/a" and "feat-a" share one folder, and a fresh clone "app-web" can meet a
 * repository named "app-web". The folder is never reused; the refusal says what holds it.
 */
async function folderTaken(dir: string, branch: string, workspaceRoot: string): Promise<string> {
  const held = await git(["symbolic-ref", "--short", "HEAD"], { cwd: dir, workspaceRoot, timeout: 5_000 }).catch(() => "");
  if (held && held !== branch) {
    return `The folder ${dir} already holds branch ${held}. Branch names that differ only in symbols share one folder. Use another branch name, or remove that checkout first.`;
  }
  if (held) return `Branch ${branch} is already checked out at ${dir}. Use that checkout, or remove it first.`;
  return `The folder ${dir} already exists and is not a checkout of ${branch}. Move it away, or use another branch name.`;
}

async function materializeFreshClone(ctx: MaterializeContext): Promise<string> {
  const targetDir = join(ctx.workspaceRoot, `${ctx.repoName}-${safeSlug(ctx.branch)}`);
  assertContainedIn(ctx.workspaceRoot, targetDir, "Target path must stay inside workspace root.");
  if (pathExistsAny(targetDir)) {
    throw new Refusal(409, "workspace-exists", await folderTaken(targetDir, ctx.branch, ctx.workspaceRoot));
  }
  if (ctx.isGithub) {
    await gh(["repo", "clone", ctx.repo, targetDir], { timeout: 60_000, ceilingDir: ctx.workspaceRoot });
  } else {
    if (!pathExistsAny(ctx.baseCloneDir)) {
      throw new Refusal(404, "repo-not-found", `Local repository not found at ${ctx.baseCloneDir}`);
    }
    await validateExistingRepoDir(ctx.baseCloneDir, ctx.workspaceRoot, false);
    const cloneFilterEnv = await filterDisableEnv(ctx.baseCloneDir, ctx.workspaceRoot, "safecrlf-only");
    await git(["clone", ctx.baseCloneDir, targetDir], {
      cwd: ctx.workspaceRoot,
      timeout: 60_000,
      workspaceRoot: ctx.workspaceRoot,
      extraEnv: cloneFilterEnv,
    });
  }
  try {
    const targetFilterEnv = await filterDisableEnv(targetDir, ctx.workspaceRoot, "safecrlf-only");
    await git(["checkout", "-b", ctx.branch, ...(ctx.baseBranch ? [ctx.baseBranch] : [])], {
      cwd: targetDir,
      workspaceRoot: ctx.workspaceRoot,
      extraEnv: targetFilterEnv,
    });
  } catch (err) {
    rmSync(targetDir, { recursive: true, force: true });
    throw err;
  }
  return targetDir;
}

async function materializeBranch(ctx: MaterializeContext): Promise<string> {
  await ensureBaseClone(ctx);
  const filterEnv = await filterDisableEnv(ctx.baseCloneDir, ctx.workspaceRoot);
  const { dirty } = await inspectRepoDirtiness(ctx.baseCloneDir, ctx.workspaceRoot, filterEnv);
  if (dirty) {
    throw new Refusal(
      409,
      "workspace-exists",
      `Repository at ${ctx.baseCloneDir} has uncommitted changes; commit or stash them before switching branches.`,
    );
  }
  await checkoutOrCreateBranch(ctx.baseCloneDir, ctx.branch, ctx.workspaceRoot, { baseBranch: ctx.baseBranch });
  return ctx.baseCloneDir;
}

/**
 * A worktree folder deleted by hand stays registered with Git, and Git then refuses to add it again.
 * The folder is known to be missing here, so only that one registration is removed. Other worktrees
 * are left as they are, and a locked registration is refused, never removed.
 */
export async function clearStaleWorktreeRegistration(
  ctx: MaterializeContext,
  targetDir: string,
  /** Test seam for the second look at the folder, right before removal. */
  exists: (p: string) => boolean = pathExistsAny,
): Promise<void> {
  const listing = await git(["worktree", "list", "--porcelain"], { cwd: ctx.baseCloneDir, workspaceRoot: ctx.workspaceRoot });
  // The folder is gone, so resolve its parent and re-join the last part (/var vs /private/var, linked roots).
  const canonical = (p: string) => join(canonicalPathOrResolve(dirname(p)), basename(p));
  const wanted = canonical(targetDir);
  // Git quotes unusual paths in porcelain output, so such a path does not match here and the call
  // falls through to Git's own error. Nothing is removed in that case.
  const entry = listing.split(/\n\s*\n/).find((block) => {
    const first = block.split("\n")[0] ?? "";
    return first.startsWith("worktree ") && canonical(first.slice("worktree ".length)) === wanted;
  });
  if (!entry) return;
  if (/^locked/m.test(entry)) {
    throw new Refusal(
      409,
      "workspace-exists",
      `Git has ${targetDir} registered as a locked worktree whose folder is gone. Unlock it with "git worktree unlock", or use another branch name.`,
    );
  }
  if (!/^prunable/m.test(entry)) return;
  // A queued or running run is bound to this path: its checkout is not repaired under it.
  if (ctx.held) {
    const target = canonical(targetDir);
    const holder = (await ctx.held()).find((h) => isWithinOrEqual(target, canonicalPathOrResolve(h.path)) !== null);
    if (holder) {
      throw new Refusal(
        409,
        "worktree-in-use",
        `Run ${holder.run} is working in this checkout, so its stale Git registration was not repaired. Wait for the run to finish, or stop it, then try again.`,
      );
    }
  }
  // Branch names that differ only in symbols share one folder; never clear another branch's entry.
  const held = /^branch refs\/heads\/(.+)$/m.exec(entry)?.[1];
  if (held !== ctx.branch) {
    throw new Refusal(
      409,
      "workspace-exists",
      held
        ? `The folder ${targetDir} already holds branch ${held}. Branch names that differ only in symbols share one folder. Use another branch name, or remove that checkout first.`
        : `The folder ${targetDir} is registered with Git as a worktree that is not on ${ctx.branch}. Move it away, or use another branch name.`,
    );
  }
  // Checked again right before removing: the folder may have come back since the first check.
  if (exists(targetDir)) {
    throw new Refusal(409, "workspace-exists", await folderTaken(targetDir, ctx.branch, ctx.workspaceRoot));
  }
  await git(["worktree", "remove", targetDir], { cwd: ctx.baseCloneDir, workspaceRoot: ctx.workspaceRoot });
}

/** Worktree creation runs one at a time per base clone, so a stale-entry repair never meets another request's add. */
const worktreeQueues = new Map<string, Promise<unknown>>();

async function serializedPerBaseClone<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = worktreeQueues.get(key) ?? Promise.resolve();
  const run = previous.then(work, work);
  const tail = run.catch(() => undefined);
  worktreeQueues.set(key, tail);
  try {
    return await run;
  } finally {
    if (worktreeQueues.get(key) === tail) worktreeQueues.delete(key);
  }
}

async function materializeWorktree(ctx: MaterializeContext): Promise<string> {
  await ensureBaseClone(ctx);
  return serializedPerBaseClone(canonicalPathOrResolve(ctx.baseCloneDir), async () => {
    const originUrl = await getOriginRemoteUrl(ctx.baseCloneDir, ctx.workspaceRoot);
    if (originUrl) {
      await git(["fetch", "--prune", "origin"], { cwd: ctx.baseCloneDir, workspaceRoot: ctx.workspaceRoot });
    }

    const worktreesRoot = join(ctx.workspaceRoot, ".worktrees", ctx.repoName);
    assertContainedIn(ctx.workspaceRoot, worktreesRoot, "Worktree directory must stay inside workspace root.");
    const targetDir = join(worktreesRoot, safeSlug(ctx.branch));
    assertContainedIn(ctx.workspaceRoot, targetDir, "Worktree target must stay inside workspace root.");
    if (pathExistsAny(targetDir)) {
      throw new Refusal(409, "workspace-exists", await folderTaken(targetDir, ctx.branch, ctx.workspaceRoot));
    }
    ensureDirectorySafe(worktreesRoot, "Worktree directory");
    await clearStaleWorktreeRegistration(ctx, targetDir);

    await checkoutOrCreateBranch(ctx.baseCloneDir, ctx.branch, ctx.workspaceRoot, {
      baseBranch: ctx.baseBranch,
      worktreeTargetDir: targetDir,
    });
    return targetDir;
  });
}

/** A card's worktree for a plain folder: a snapshot of the folder, then a linked worktree of its history. */
async function materializeFolder(ctx: MaterializeContext): Promise<string> {
  const commit = await snapshotFolder(ctx.workspaceRoot, ctx.repoName);
  const history = historyRepo(ctx.workspaceRoot, ctx.repoName);
  return serializedPerBaseClone(canonicalPathOrResolve(history), async () => {
    const worktreesRoot = join(ctx.workspaceRoot, ".worktrees", ctx.repoName);
    const targetDir = join(worktreesRoot, safeSlug(ctx.branch));
    assertContainedIn(ctx.workspaceRoot, targetDir, "Worktree target must stay inside workspace root.");
    if (pathExistsAny(targetDir)) throw new Refusal(409, "workspace-exists", await folderTaken(targetDir, ctx.branch, ctx.workspaceRoot));
    ensureDirectorySafe(worktreesRoot, "Worktree directory");
    await git(["worktree", "add", "-q", "-b", ctx.branch, targetDir, commit], { cwd: history, workspaceRoot: ctx.workspaceRoot });
    return targetDir;
  });
}

/**
 * A plain sentence for a failed git or gh call. Node's own message starts "Command failed:" with the
 * whole command line, which carries internal -c settings and paths, so it is never shown. Git's own
 * error line is kept, since it says what went wrong.
 */
export function gitProblem(err: unknown, tool = "Git"): string {
  const e = (err ?? {}) as { code?: unknown; killed?: boolean; signal?: unknown; stderr?: unknown; message?: unknown };
  if (e.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return `${tool} printed more output than this step can read`;
  if (e.code === "ENOENT") return `${tool} is not installed on this machine, or is not on the PATH`;
  if (e.killed || e.signal === "SIGTERM") return `${tool} took too long and was stopped`;
  const stderr = Buffer.isBuffer(e.stderr) ? e.stderr.toString("utf8") : typeof e.stderr === "string" ? e.stderr : "";
  const lines = stderr.split("\n").map((l) => l.trim()).filter(Boolean);
  const line = lines.find((l) => /^(fatal|error):/i.test(l)) ?? lines[0];
  if (line) {
    const text = line.replace(/^(fatal|error):\s*/i, "");
    return `${tool} refused: ${text.length > 300 ? `${text.slice(0, 300)}...` : text}`;
  }
  const message = typeof e.message === "string" ? e.message : "";
  if (message && !message.startsWith("Command failed")) return message.slice(0, 300);
  return `${tool} could not finish this step`;
}

async function withGitRefusal<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof Refusal) throw err;
    throw new Refusal(400, "git-failed", gitProblem(err));
  }
}

function parseRepoSnapshotRequest(rawBody: unknown): {
  workspaceRoot: string;
  repoPath: string;
  label: string | undefined;
} {
  const body = asBodyRecord(rawBody);
  const workspaceRoot = resolveSafeWorkspaceRoot(body.workspace_root);
  if (typeof body.repo_path !== "string" || !body.repo_path.trim()) {
    throw new Refusal(400, "invalid-repo-path", "repo_path must be inside the workspace root.");
  }
  if (body.label !== undefined && typeof body.label !== "string") {
    throw new Refusal(400, "invalid", "label must be a string.");
  }
  return { workspaceRoot, repoPath: body.repo_path, label: body.label };
}

/** Prepares a repository checkout (usually a worktree on a new branch) from a /repos/materialize body. */
export async function materializeCheckout(body: unknown, held?: () => Promise<HeldCheckout[]>) {
  const ctx = parseMaterializeRequest(body);
  if (held) ctx.held = held;
  ensureDirectorySafe(ctx.workspaceRoot, "Workspace root");
  assertContainedIn(ctx.workspaceRoot, ctx.baseCloneDir, "Repository path must stay inside workspace root.");

  // A folder or local repository being put on GitHub (put-on-github.ts) gets no new card copy until
  // that is done, so no card starts from history that is about to be replaced.
  if (!ctx.isGithub) return withFolderLock(ctx.workspaceRoot, `.put:${ctx.repoName}`, () => materializeChecked(ctx));
  return materializeChecked(ctx);
}

async function materializeChecked(ctx: ReturnType<typeof parseMaterializeRequest>) {
  // A plain folder (no git): each card works in a worktree of the history kept beside it.
  const folder = !ctx.isGithub && ctx.strategy === "worktree" && isPlainFolder(ctx.baseCloneDir);
  return withGitRefusal(async () => {
    const localPath = folder
      ? await materializeFolder(ctx)
      : ctx.strategy === "fresh-clone"
        ? await materializeFreshClone(ctx)
        : ctx.strategy === "branch"
          ? await materializeBranch(ctx)
          : await materializeWorktree(ctx);

    const scaffoldedDirs =
      ctx.mode === "capital-projects" ? scaffoldCapitalProjectDirs(localPath) : [];

    return {
      ok: true,
      strategy: ctx.strategy,
      mode: ctx.mode,
      repo: ctx.repo,
      branch: ctx.branch,
      local_path: localPath,
      repo_path: folder ? historyRepo(ctx.workspaceRoot, ctx.repoName) : ctx.baseCloneDir,
      scaffolded_dirs: scaffoldedDirs,
    };
  });
}

export function repoRoutes(
  app: FastifyInstance,
  person: (req: FastifyRequest) => Promise<string>,
  held?: () => Promise<HeldCheckout[]>,
): void {
  app.get<{ Querystring: { workspace_root?: unknown } }>("/repos", async (req) => {
    await person(req);
    const workspaceRoot = resolveSafeWorkspaceRoot(req.query.workspace_root);
    assertDirectoryOrMissing(workspaceRoot, "Workspace root");
    const [local, ghResult] = await Promise.all([
      scanLocalRepos(workspaceRoot),
      listGithubRepos(workspaceRoot),
    ]);
    return {
      workspace_root: workspaceRoot,
      local,
      github: ghResult.repos,
      github_error: ghResult.error,
    };
  });

  app.post<{
    Body: {
      repo?: string;
      branch?: string;
      base_branch?: string;
      strategy?: MaterializeStrategy;
      workspace_root?: string;
      mode?: WorkspaceMode;
    };
  }>("/repos/materialize", async (req) => {
    await person(req);
    return materializeCheckout(req.body, held);
  });

  app.post<{
    Body: { repo_path?: string; label?: string; workspace_root?: string };
  }>("/repos/checkpoint", async (req) => {
    await person(req);
    const { workspaceRoot, repoPath, label } = parseRepoSnapshotRequest(req.body);
    return withGitRefusal(async () => {
      const result = await createCheckpoint({
        repoDir: repoPath,
        workspaceRoot,
        ...(label !== undefined ? { label } : {}),
      });
      return { ok: true, ...result };
    });
  });

  app.post<{
    Body: { repo_path?: string; label?: string; workspace_root?: string };
  }>("/repos/freeze", async (req) => {
    await person(req);
    const { workspaceRoot, repoPath, label } = parseRepoSnapshotRequest(req.body);
    return withGitRefusal(async () => {
      const result = await freezeWorkspace({
        repoDir: repoPath,
        workspaceRoot,
        ...(label !== undefined ? { label } : {}),
      });
      return { ok: true, ...result };
    });
  });

  app.post<{
    Body: { worktree_path?: string; repo_path?: string; workspace_root?: string; force?: boolean };
  }>("/repos/remove", async (req) => {
    await person(req);
    const body = asBodyRecord(req.body);
    if (
      typeof body.worktree_path !== "string" ||
      typeof body.repo_path !== "string" ||
      !body.worktree_path.trim() ||
      !body.repo_path.trim()
    ) {
      throw new Refusal(400, "invalid-worktree-path", "Specify worktree_path and repo_path.");
    }
    if (body.force !== undefined && typeof body.force !== "boolean") {
      throw new Refusal(400, "invalid", "force must be a boolean.");
    }
    const worktreePath = body.worktree_path;
    const repoPath = body.repo_path;
    const force = body.force === true;
    const workspaceRootInput = body.workspace_root;
    if (workspaceRootInput !== undefined && typeof workspaceRootInput !== "string") {
      throw new Refusal(400, "invalid-workspace-root", "Workspace root must be a string.");
    }
    return withGitRefusal(async () => {
      const result = await removeWorktreeSafely({
        worktreePath,
        repoPath,
        ...(workspaceRootInput !== undefined ? { workspaceRoot: workspaceRootInput } : {}),
        force,
        ...(held ? { held } : {}),
      });
      return { ok: true, ...result };
    });
  });
}
