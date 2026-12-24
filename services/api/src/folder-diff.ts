// The change a running author has made so far, read from the card's folder (issue #382): per-file
// counts, and on request the diff itself. Read only, as the card terminal's Git status is: git runs
// through the Git folder bound at capture, never through whatever the folder's `.git` names now.
//
// Untracked files must be counted too, which means hashing them. A throwaway index alone would still
// write their blobs into the repository's shared object store, so every object goes to a temporary
// object folder that borrows the repository's objects read only (an alternate), and is deleted after.
// Filter drivers are switched off, so the repository's clean filters never run.
import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { cardGitEnv, gitLinkIntact } from "./card-terminals.js";
import { LFS_POINTER_RE, filterDisableEnv, hashFileSha256, splitNullRecords } from "./repos.js";
import { Refusal } from "./refusal.js";

const run = promisify(execFile);

/** Past this many bytes the full diff is cut, and says so. */
export const FOLDER_DIFF_MAX = 400 * 1024;
const TIMEOUT_MS = 10_000;
/** Control Rod's own run folders are bookkeeping, not work (as in stopped-attempt.ts). */
const RUN_DIR_PATHSPEC = ":(exclude,glob)**/.controlrod-run-*/**";

export interface FolderDiffFile {
  path: string;
  /** Null for a binary file. */
  added: number | null;
  removed: number | null;
}

export interface FolderDiff {
  run_id: string;
  base: string;
  files: FolderDiffFile[];
  added: number;
  removed: number;
  /** The unified diff, only when asked for. */
  text?: string;
  /** True when `text` was cut at FOLDER_DIFF_MAX. */
  cut?: boolean;
}

/** Parses `git diff --numstat -z`: `added\tremoved\tpath\0`, or for a rename `added\tremoved\t\0old\0new\0`. */
export function parseNumstat(raw: Buffer): FolderDiffFile[] {
  const recs = splitNullRecords(raw).map((b) => b.toString("utf8"));
  const out: FolderDiffFile[] = [];
  for (let i = 0; i < recs.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(recs[i]!);
    if (!m) continue;
    let path = m[3]!;
    if (path === "") {
      // A rename: the next two records are the old and new paths.
      path = recs[i + 2] ?? recs[i + 1] ?? "";
      i += 2;
    }
    out.push({ path, added: m[1] === "-" ? null : Number(m[1]), removed: m[2] === "-" ? null : Number(m[2]) });
  }
  return out;
}

type Git = (args: string[], extra?: Record<string, string>) => Promise<Buffer>;

/**
 * Filters are off, so a hydrated Git LFS file is staged as its contents and differs from the
 * committed pointer although nobody touched it. Where the file still matches the pointer's size
 * and SHA-256, put the pointer back in the throwaway index, as repos.ts does for dirtiness.
 */
async function keepUnchangedLfs(git: Git, env: Record<string, string>, folder: string, base: string): Promise<void> {
  const changed = splitNullRecords(await git(["diff", "--cached", "--no-renames", "--name-only", "--diff-filter=M", "-z", base], env))
    .map((b) => b.toString("utf8")).filter(Boolean);
  if (changed.length === 0) return;
  const attrs = splitNullRecords(await git(["check-attr", "-z", "filter", "--", ...changed], env)).map((b) => b.toString("utf8"));
  for (let i = 0; i + 2 < attrs.length; i += 3) {
    if (attrs[i + 2] !== "lfs") continue;
    const path = attrs[i]!;
    const tree = (await git(["ls-tree", "-z", base, "--", path], env)).toString("utf8");
    const m = /^(100644|100755) blob ([0-9a-f]{40,64})\t/.exec(tree);
    if (!m) continue;
    const pointer = await git(["cat-file", "blob", m[2]!], env);
    const p = pointer.length <= 512 ? LFS_POINTER_RE.exec(pointer.toString("utf8")) : null;
    if (!p) continue;
    const full = join(folder, path);
    const st = lstatSync(full, { throwIfNoEntry: false });
    if (!st?.isFile() || st.size !== Number(p[2]) || ((st.mode & 0o100) !== 0) !== (m[1] === "100755")) continue;
    if (hashFileSha256(full) !== p[1]) continue;
    await git(["update-index", "--cacheinfo", `${m[1]},${m[2]},${path}`], env);
  }
}

/**
 * A pathspec that leaves out exactly `path`. It is a pattern with its first character escaped: git add
 * refuses a plain path, even an excluded one, that lies in an ignored folder.
 */
const excludeSpec = (path: string) => `:(exclude,glob)${/^[*?[\]\\]/.test(path) ? "" : "\\"}${path.replace(/[*?[\]\\]/g, "\\$&")}`;

/**
 * Submodules (from `git ls-files -s -z`) whose folder holds a Git entry. A card's folder starts with
 * its submodules empty, so what is there was made during the run: Git would open it as a repository
 * with settings of its own, so it is left out, as the daemon's patch leaves it out.
 */
export function filledSubmodules(folder: string, entries: Buffer): string[] {
  return splitNullRecords(entries).map((b) => b.toString("utf8"))
    .filter((e) => e.startsWith("160000 "))
    .map((e) => e.slice(e.indexOf("\t") + 1))
    .filter((p) => lstatSync(join(folder, p, ".git"), { throwIfNoEntry: false }) !== undefined);
}

/**
 * The folder's change against `base` (the commit the author run started from). Refuses when the
 * folder's `.git` no longer leads to the bound Git folder.
 */
export async function folderDiff(folder: string, gitDir: string, base: string, runId: string, full: boolean, env: NodeJS.ProcessEnv = process.env): Promise<FolderDiff> {
  if (!gitLinkIntact(folder, gitDir)) {
    throw new Refusal(409, "card-git-changed", "This card's folder no longer leads to its own Git history, so its changes cannot be read.");
  }
  if (!/^[0-9a-f]{40,64}$/.test(base)) throw new Refusal(409, "no-base", "The run did not record the commit it started from.");
  const scratch = mkdtempSync(join(tmpdir(), "cr-folder-diff-"));
  try {
    const base_env = cardGitEnv(env);
    const git = async (args: string[], extra: Record<string, string> = {}, maxBuffer = 8 * 1024 * 1024) =>
      (await run("git", ["--git-dir", gitDir, "--work-tree", folder, "--no-optional-locks",
        "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.splitIndex=false", ...args],
        { cwd: folder, timeout: TIMEOUT_MS, maxBuffer, encoding: "buffer", env: { ...base_env, ...extra } })).stdout as Buffer;
    const common = (await git(["rev-parse", "--git-common-dir"])).toString("utf8").trim();
    const objects = join(isAbsolute(common) ? common : resolve(folder, common), "objects");
    mkdirSync(join(scratch, "objects", "info"), { recursive: true });
    mkdirSync(join(scratch, "objects", "pack"), { recursive: true });
    const isolated = {
      ...(await filterDisableEnv(folder)),
      GIT_INDEX_FILE: join(scratch, "index"),
      GIT_OBJECT_DIRECTORY: join(scratch, "objects"),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: objects,
    };
    await git(["read-tree", base], isolated);
    await git(["add", "--all", "--", ".", RUN_DIR_PATHSPEC, ...filledSubmodules(folder, await git(["ls-files", "-s", "-z"], isolated)).map(excludeSpec)], isolated);
    await keepUnchangedLfs(git, isolated, folder, base);
    const files = parseNumstat(await git(["diff", "--cached", "--no-renames", "--no-textconv", "--no-ext-diff", "--numstat", "-z", base], isolated));
    const diff: FolderDiff = {
      run_id: runId, base, files,
      added: files.reduce((n, f) => n + (f.added ?? 0), 0),
      removed: files.reduce((n, f) => n + (f.removed ?? 0), 0),
    };
    if (full) {
      const text = (await git(["diff", "--cached", "--no-renames", "--no-textconv", "--no-color", "--no-ext-diff", base], isolated, 64 * 1024 * 1024)).toString("utf8");
      diff.text = text.length > FOLDER_DIFF_MAX ? text.slice(0, FOLDER_DIFF_MAX) : text;
      if (text.length > FOLDER_DIFF_MAX) diff.cut = true;
    }
    return diff;
  } catch (e) {
    if (e instanceof Refusal) throw e;
    throw new Refusal(409, "diff-unreadable", "The card's changes could not be read right now.");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
