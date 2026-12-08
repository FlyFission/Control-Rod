import { existsSync, lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { expandTyped, firstAvailableRepoFolder, namedFolderHolding, relativeWithin } from "./repo-folders.js";
import { Refusal } from "./refusal.js";

export function canonicalPathOrResolve(p: string): string {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

export function isWithinOrEqual(base: string, target: string): string | null {
  const rel = relative(base, target);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
    return rel;
  }
  return null;
}

/**
 * Resolves `targetPath` without traversing symlinks. When `ceilingBase` is provided, `ceilingBase`
 * is canonicalized first and only segments below it are checked for symlinks so symlinked system
 * ancestors above `$HOME` or the workspace root (e.g. `/var -> /private/var`) do not cause false refusals.
 */
export function resolveWithoutSymlinks(targetPath: string, ceilingBase?: string): string {
  const rawTarget = resolve(targetPath);
  let startDir: string;
  let relToWalk: string;
  let canonicalTarget: string;

  if (ceilingBase !== undefined) {
    const rawCeiling = resolve(ceilingBase);
    startDir = canonicalPathOrResolve(rawCeiling);
    const canonicalRel = isWithinOrEqual(startDir, rawTarget);
    if (canonicalRel !== null) {
      relToWalk = canonicalRel;
      canonicalTarget = rawTarget;
    } else {
      const lexicalRel = isWithinOrEqual(rawCeiling, rawTarget);
      if (lexicalRel === null) {
        throw new Refusal(400, "invalid-workspace-root", `Path must stay inside ${startDir}`);
      }
      relToWalk = lexicalRel;
      canonicalTarget = lexicalRel ? join(startDir, lexicalRel) : startDir;
    }
  } else {
    startDir = parse(rawTarget).root;
    relToWalk = rawTarget.slice(startDir.length);
    canonicalTarget = rawTarget;
  }

  const parts = relToWalk ? relToWalk.split(sep).filter(Boolean) : [];
  let cur = startDir;

  for (const part of parts) {
    cur = join(cur, part);
    let st;
    try {
      st = lstatSync(cur);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        break;
      }
      throw err;
    }
    if (st.isSymbolicLink()) {
      throw new Refusal(400, "invalid-workspace-root", `Workspace path must not traverse symbolic links: ${cur}`);
    }
  }

  return existsSync(canonicalTarget) ? realpathSync(canonicalTarget) : canonicalTarget;
}

/** Returns true iff `targetPath` is strictly inside `parentDir` without traversing symlinks. */
export function isContainedIn(parentDir: string, targetPath: string): boolean {
  const parent = canonicalPathOrResolve(parentDir);
  const rawParent = resolve(parentDir);
  const rawTarget = resolve(targetPath);
  const inCanonical = isWithinOrEqual(parent, rawTarget);
  const inLexical = isWithinOrEqual(rawParent, rawTarget);
  if (!inCanonical && !inLexical) {
    return false;
  }
  const target = resolveWithoutSymlinks(targetPath, parentDir);
  const rel = relative(parent, target);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * Default workspace root: the first Repo folder the owner named that can be read, else
 * (`CONTROLROD_WORKSPACE_ROOT` or `~/projects`), resolving `$HOME`
 * canonically when it exists so symlinked ancestors above `$HOME` do not break containment checks.
 */
export function defaultWorkspaceRoot(): string {
  const named = firstAvailableRepoFolder();
  if (named) return named;
  const home = canonicalPathOrResolve(homedir());
  const envRoot = process.env.CONTROLROD_WORKSPACE_ROOT?.trim();
  if (!envRoot) {
    return join(home, "projects");
  }
  return resolve(envRoot.replace(/^~(?=\/|$)/, home));
}

export function expandHomePath(rawPath: string, home: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("~")) {
    if (trimmed !== "~" && !trimmed.startsWith("~/")) return null;
    return trimmed.replace(/^~(?=\/|$)/, home);
  }
  return trimmed;
}

/**
 * Ensures user-supplied `workspace_root` (and `CONTROLROD_WORKSPACE_ROOT`, which must point to a
 * non-dot folder inside `$HOME`) stays strictly within a non-dot directory under `$HOME`.
 */
export function resolveSafeWorkspaceRoot(requested?: unknown): string {
  if (requested !== undefined && typeof requested !== "string") {
    throw new Refusal(400, "invalid-workspace-root", "Workspace root must be a string.");
  }
  const rawHome = homedir();
  const home = canonicalPathOrResolve(rawHome);
  const raw = requested?.trim();
  let expanded: string;
  if (raw) {
    const homeExpanded = expandHomePath(raw, home);
    if (!homeExpanded) {
      throw new Refusal(400, "invalid-workspace-root", "Workspace root must be a folder inside your home directory or one of your Repo folders. Add the folder under Repo folders in Setup.");
    }
    expanded = homeExpanded;
  } else {
    expanded = defaultWorkspaceRoot();
  }
  let candidate: string;
  try {
    candidate = resolveWithoutSymlinks(expanded, rawHome);
  } catch (err) {
    const inFolder = resolveInNamedFolder(expanded);
    if (inFolder !== null) return inFolder;
    throw err;
  }
  const rel = relative(home, candidate);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) {
    const inFolder = resolveInNamedFolder(expanded);
    if (inFolder !== null) return inFolder;
    throw new Refusal(400, "invalid-workspace-root", `Workspace root must be inside a folder under ${home} or one of your Repo folders. Add the folder under Repo folders in Setup.`);
  }
  const firstSegment = rel.split(sep)[0];
  if (!firstSegment || firstSegment.startsWith(".")) {
    throw new Refusal(
      400,
      "invalid-workspace-root",
      "Workspace root cannot point to a hidden dot-folder under home.",
    );
  }
  return candidate;
}

/**
 * A path inside a Repo folder the owner named, as its real path, or null when it is in none. The
 * folder may be given by its real path or the way the owner typed it (`~/dev/repos` linking to a
 * drive); below the folder no symbolic link is followed, so a link that leaves it is refused.
 */
function resolveInNamedFolder(expanded: string): string | null {
  const target = resolve(expanded);
  const folder = namedFolderHolding(target);
  if (!folder) return null;
  const rel = relativeWithin(folder.real, target) ?? relativeWithin(expandTyped(folder.typed), target) ?? "";
  if (rel.split(sep).some((seg) => seg.startsWith("."))) {
    throw new Refusal(400, "invalid-workspace-root", "Workspace root cannot point to a hidden dot-folder.");
  }
  return resolveWithoutSymlinks(join(folder.real, rel), folder.real);
}

/** A workspace root as written, with ~ expanded and no safety checks: where a project looks even when that place is not allowed right now (for example an unplugged drive). */
export function unresolvedWorkspaceRoot(requested?: string): string {
  const raw = requested?.trim();
  if (!raw) return defaultWorkspaceRoot();
  return expandHomePath(raw, canonicalPathOrResolve(homedir())) ?? raw;
}

export const SAFE_OWNER_REPO = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const SAFE_LOCAL_NAME = /^[A-Za-z0-9._-]+$/;
const SAFE_BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;

/** Validates a GitHub `owner/name` or local repository folder identifier. */
export function isSafeRepoIdentifier(repo: string): boolean {
  if (!repo) return false;
  if (!SAFE_OWNER_REPO.test(repo) && !SAFE_LOCAL_NAME.test(repo)) return false;
  const segments = repo.split("/");
  return segments.every(
    (seg) => seg.length > 0 && seg !== "." && seg !== ".." && !seg.startsWith(".") && !seg.startsWith("-"),
  );
}

function normalizeGithubOwnerRepoPath(rawPath: string): string | null {
  const parts = rawPath.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const owner = parts[0];
  const name = parts[1].replace(/\.git$/i, "");
  if (!owner || !name) return null;
  const normalized = `${owner}/${name}`;
  return isSafeRepoIdentifier(normalized) ? normalized.toLowerCase() : null;
}

/** Parses a strict GitHub HTTPS/SSH/SCP remote URL into lowercase `owner/name`, or `null`. */
export function parseGithubOwnerRepoFromUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const scpMatch = /^git@(github\.com|ssh\.github\.com):(.+)$/i.exec(trimmed);
  if (scpMatch) {
    const rawPath = scpMatch[2]!;
    if (rawPath.startsWith("/")) return null;
    return normalizeGithubOwnerRepoPath(rawPath.replace(/\/+$/, ""));
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "ssh:") return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== "github.com" && host !== "ssh.github.com") return null;
  if (parsed.search || parsed.hash) return null;

  return normalizeGithubOwnerRepoPath(parsed.pathname.replace(/^\/+|\/+$/g, ""));
}

export function assertValidBranch(branch: string, label = "branch"): string {
  const b = branch.trim();
  if (!SAFE_BRANCH.test(b) || b.includes("..") || b.endsWith("/") || b.endsWith(".lock")) {
    throw new Refusal(400, "invalid-branch", `Invalid ${label} name: ${branch}`);
  }
  return b;
}
