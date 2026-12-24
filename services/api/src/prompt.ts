import { isPracticeRuntime } from "./practice.js";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { Db } from "./db/index.js";
import { Refusal } from "./refusal.js";
import { isPlainFolder } from "./folder-history.js";
import { expandTyped, repoFolders } from "./repo-folders.js";
import { resolveSafeWorkspaceRoot } from "./repo-paths.js";
import { localRepoName, materializeCheckout, removeWorktreeSafely, type HeldCheckout } from "./repos.js";
import { policyForProject, policyReleasesNow, ROUTINE_LANES } from "./signing-policy.js";
import { createCapture } from "./work.js";
import type { WorkConfig } from "./work-types.js";
import { type WorkspaceProjectView, listWorkspaceProjects, resolveWorkspaceMode } from "./workspace-projects.js";

/**
 * The repo-first prompt: pick a repository, type a task, and it becomes a card in that repository's
 * project with its own worktree. The project is never made here: making one is signed with a passkey
 * (project.workspace-create), so a repo with no project answers 409 and the browser runs that signed
 * create, then asks again.
 */

export interface LocalRepoView {
  name: string;
  path: string;
  folder: string;
  folder_path: string;
  available: boolean;
  last_used_at?: string;
  project_id?: string;
  project_name?: string;
  author?: string;
  checker?: string;
  /** git: a git repository (GitHub or not); folder: a plain folder, whose history Control Rod keeps beside it. */
  kind: "git" | "folder";
}

/** A branch name from what the card asks for: cr/<words>. Same as apps/web/src/lib/branch.ts. */
function suggestBranchName(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36)
    .replace(/-+$/g, "");
  return slug ? `cr/${slug}` : "cr/work-package";
}

/** A branch of its own for one card, so two cards with the same words never share one. */
export function cardBranchName(text: string, rand: () => number = Math.random): string {
  const tag = Math.floor(rand() * 0xffffff).toString(16).padStart(6, "0");
  return `${suggestBranchName(text)}-${tag}`;
}

const real = (p: string): string | null => {
  try { return realpathSync.native(p); } catch { return null; }
};

/**
 * A git repository: `.git` is a folder, or a file that points to one (`gitdir: ...`). A plain file called .git
 * is not. A linked worktree is "worktree": its gitdir holds a `commondir` file pointing at the main repository's
 * metadata, wherever that is kept (also with `git init --separate-git-dir`). Cards make their own worktrees from the
 * main repository, so a worktree is neither listed nor prompted into.
 */
function gitRepoKind(dir: string): "repo" | "worktree" | undefined {
  const g = join(dir, ".git");
  try {
    const st = lstatSync(g);
    if (st.isDirectory()) return "repo";
    if (!st.isFile() || st.size >= 4096) return undefined;
    const text = readFileSync(g, "utf8");
    if (!text.startsWith("gitdir:")) return undefined;
    const target = text.slice("gitdir:".length).trim();
    const gitdir = isAbsolute(target) ? target : resolve(dir, target);
    return existsSync(join(gitdir, "commondir")) ? "worktree" : "repo";
  } catch {
    return undefined;
  }
}

/** What a folder one level under a Repo folder can be used as: a git repository, a plain folder, or neither. */
function usableKind(dir: string): "git" | "folder" | undefined {
  const k = gitRepoKind(dir);
  if (k === "repo") return "git";
  if (k === undefined && isPlainFolder(dir)) return "folder";
  return undefined;
}

/** A project with where its repository sits: the folder that holds it, as a real path. */
interface BoundProject { project: WorkspaceProjectView; folder: string; lastUsed: string }

/** When a card was last put into each project, by the project-id tag in the capture's text. */
async function lastUsedByProject(db: Db, orgId: string, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const id of ids) {
    const r = await db.query<{ at: Date | null }>(
      `select max(c.created_at) as at from captures c
         join object_owners o on o.object_kind = 'capture' and o.object_id = c.id and o.org_id = $2
        where position($1 in c.body->>'text') > 0`,
      [`[project-id:${id}]`, orgId],
    );
    const at = r.rows[0]?.at;
    if (at) out.set(id, at instanceof Date ? at.toISOString() : String(at));
  }
  return out;
}

/** Most recently used first; on a tie, the newest project. */
function byRecent(a: BoundProject, b: BoundProject): number {
  return a.lastUsed < b.lastUsed ? 1 : a.lastUsed > b.lastUsed ? -1 : b.project.createdAt.localeCompare(a.project.createdAt);
}

/**
 * Active projects bound to a repository. `exact` keys a project by its folder and repo name. `loose`
 * keys, by repo name alone, a project whose repository is not where its folder says: one made before
 * Repo folders, from the clones list, or whose folder is no longer allowed. Without it, such a project
 * looks missing and the first task makes a second project for the same repository.
 */
async function boundProjects(db: Db, orgId: string): Promise<{ exact: Map<string, BoundProject[]>; loose: Map<string, BoundProject[]> }> {
  const projects = (await listWorkspaceProjects(db, orgId)).filter((p) => p.repo && !p.practice);
  const used = await lastUsedByProject(db, orgId, projects.map((p) => p.id));
  const exact = new Map<string, BoundProject[]>();
  const loose = new Map<string, BoundProject[]>();
  const add = (m: Map<string, BoundProject[]>, k: string, b: BoundProject) => m.set(k, [...(m.get(k) ?? []), b]);
  for (const project of projects) {
    const name = localRepoName(project.repo);
    const lastUsed = used.get(project.id) ?? project.createdAt;
    let folder: string | undefined;
    try { folder = resolveSafeWorkspaceRoot(project.workspaceRoot || undefined); } catch { folder = undefined; }
    if (folder !== undefined) add(exact, `${folder}\u0000${name}`, { project, folder, lastUsed });
    if (folder === undefined || usableKind(join(folder, name)) === undefined) add(loose, name, { project, folder: folder ?? "", lastUsed });
  }
  for (const list of [...exact.values(), ...loose.values()]) list.sort(byRecent);
  return { exact, loose };
}

/** Repository names listed under the available Repo folders, with how many folders hold each. */
function listedNameCounts(): Map<string, number> {
  const counts = new Map<string, number>();
  for (const f of repoFolders()) {
    if (!f.available) continue;
    let names: string[];
    try { names = readdirSync(f.real, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name); } catch { continue; }
    for (const n of names) if (usableKind(join(f.real, n))) counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  return counts;
}

/**
 * The project a listed repository belongs to: the one bound to its folder, else a project of the same
 * repo name whose own folder does not hold it, but only while one Repo folder alone holds that name,
 * so two clones with one name never share a project by guess.
 */
function projectOf(bound: Awaited<ReturnType<typeof boundProjects>>, counts: Map<string, number>, root: string, name: string): BoundProject | undefined {
  return bound.exact.get(`${root}\u0000${name}`)?.[0] ?? ((counts.get(name) ?? 0) === 1 ? bound.loose.get(name)?.[0] : undefined);
}

/** Git repos one level under each Repo folder, most recently used first. An unavailable folder gives nothing. */
export async function listLocalRepos(db: Db, orgId: string): Promise<LocalRepoView[]> {
  const bound = await boundProjects(db, orgId);
  const counts = listedNameCounts();
  const out: (LocalRepoView & { sort: string })[] = [];
  for (const f of repoFolders()) {
    if (!f.available) continue;
    let names: string[];
    try {
      names = readdirSync(f.real, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name);
    } catch { continue; }
    for (const name of names) {
      const path = join(f.real, name);
      const kind = usableKind(path);
      if (!kind) continue;
      const top = projectOf(bound, counts, f.real, name);
      out.push({
        name, path, folder: f.typed, folder_path: f.real, available: true, kind,
        ...(top ? {
          last_used_at: top.lastUsed, project_id: top.project.id, project_name: top.project.name,
          author: top.project.author.ecosystem, checker: top.project.checker.ecosystem,
        } : {}),
        sort: top?.lastUsed ?? "",
      });
    }
  }
  out.sort((a, b) => (a.sort < b.sort ? 1 : a.sort > b.sort ? -1 : a.name.localeCompare(b.name)));
  return out.map(({ sort: _s, ...r }) => r);
}

export interface PromptResult { card_id: string; project_id: string; expected_to_start: boolean }

export interface PromptDeps {
  db: Db;
  cfg: WorkConfig;
  user: string;
  orgId: string;
  /** "cli" when the command-line token sent it. */
  source: "web" | "cli";
  held?: () => Promise<HeldCheckout[]>;
}

/** The detail the browser needs to make the project with one press, then ask again. */
export class ProjectNeedsPasskey extends Refusal {
  constructor(readonly detail: { repo_name: string; workspace_root: string; suggested: { name: string; preset: "balanced"; author: string; checker: string } }) {
    super(409, "project-needs-passkey", `${detail.repo_name} has no project yet. The board makes one with a press; after that, tasks in this repo go straight to it.`);
  }
}

/**
 * The project the first prompt in a repo makes: what the board's press sends. The browser may name
 * the owner's saved agents and mode in `new_project`; the server checks them as it checks the press.
 */
export function firstPromptProject(detail: ProjectNeedsPasskey["detail"], body: unknown): Record<string, unknown> {
  const b = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const np = b.new_project !== null && typeof b.new_project === "object" && !Array.isArray(b.new_project) ? (b.new_project as Record<string, unknown>) : {};
  return {
    name: detail.suggested.name,
    mode: typeof np.mode === "string" ? np.mode : "software",
    repo: detail.repo_name,
    repoStrategy: "worktree",
    workspaceRoot: detail.workspace_root,
    lane: "internal",
    ...(np.author !== undefined ? { author: np.author } : {}),
    ...(np.checker !== undefined ? { checker: np.checker } : {}),
  };
}

/** Where a repo_path is: its repo folder name and the (real) Repo folder that holds it. */
function locate(repoPath: unknown): { name: string; root: string } {
  const outside = () => new Refusal(400, "repo-not-in-folders", "That repository is not inside one of your Repo folders. Choose a repository from the list, or add its folder under Repo folders in Setup.");
  if (typeof repoPath !== "string" || !repoPath.trim() || !isAbsolute(repoPath.trim())) throw outside();
  const wanted = resolve(repoPath.trim());
  const folders = repoFolders();
  const asked = real(wanted);
  if (asked === null) {
    // Nothing there: a repository on a drive that is not connected says so.
    const away = folders.find((f) => !f.available && (dirname(wanted) === f.real || dirname(wanted) === expandTyped(f.typed)));
    if (away) throw new Refusal(409, "repo-folder-unavailable", `The folder ${away.typed} cannot be read right now. If it is on an external drive, connect the drive and try again.`);
    throw outside();
  }
  const root = dirname(asked);
  if (!folders.some((f) => f.available && f.real === root)) throw outside();
  if (!statSync(asked).isDirectory() || basename(asked).startsWith(".")) throw outside();
  const kind = gitRepoKind(asked);
  if (kind === "worktree") throw new Refusal(404, "repo-not-found", `${basename(asked)} is a git worktree. Choose its main repository: each task gets its own worktree from there.`);
  if (!kind && !isPlainFolder(asked)) throw new Refusal(404, "repo-not-found", `${basename(asked)} cannot be used: its .git is not a git repository.`);
  return { name: basename(asked), root };
}

/** Whether the daemon has reported a ready agent that can work on real cards (the practice agents cannot). */
async function realAgentReady(db: Db): Promise<boolean> {
  const r = await db.query<{ value: string }>("select value from settings where key = 'runtime_status'");
  if (!r.rows[0]) return false;
  const reported = (JSON.parse(r.rows[0].value) as { runtimes?: { runtime: string; ready: boolean }[] }).runtimes ?? [];
  return reported.some((x) => x.ready === true && !isPracticeRuntime(x.runtime));
}

/**
 * A forecast, not a promise: the project's signed policy starts cards on its own with a current
 * signing passkey (the shared rule the release path uses), and the project and lane pass a pre-screen
 * for routine work (not Nuclear-grade, routine lane). The release itself happens after intake drafts
 * the card and also looks at the draft's markings, consequence, the SCRAM gate and the kernel, so
 * intake can still hold it for a person.
 */
async function expectedToStart(db: Db, project: WorkspaceProjectView): Promise<boolean> {
  const r = await db.query<{ body: Record<string, unknown> }>("select body from projects where id = $1", [project.id]);
  const body = r.rows[0]?.body;
  // Pre-screen only (the real check is routinePackage on the drafted card).
  if (resolveWorkspaceMode(body ?? {}) === "nuclear-grade" || !ROUTINE_LANES.has(project.lane)) return false;
  // Nothing starts without an agent: no promise until the daemon has reported one that is ready.
  if (!(await realAgentReady(db))) return false;
  return policyReleasesNow(db, await policyForProject(db, body));
}

/** Adds a card for a task in a repository: its project, its own worktree and branch, and the capture. */
export async function submitPrompt(deps: PromptDeps, body: unknown): Promise<PromptResult> {
  const b = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  if (typeof b.text !== "string" || !b.text.trim()) throw new Refusal(400, "invalid", "Say what needs doing");
  const text = b.text.trim();
  const { name, root } = locate(b.repo_path);
  const top = projectOf(await boundProjects(deps.db, deps.orgId), listedNameCounts(), root, name);
  if (!top) {
    throw new ProjectNeedsPasskey({
      repo_name: name, workspace_root: root,
      suggested: { name, preset: "balanced", author: "claude", checker: "codex" },
    });
  }
  const { project } = top;
  const title = text.split(/\r?\n/).find((l) => l.trim())?.trim() ?? text;
  const mode = project.mode === "capital-projects" ? "capital-projects" : "software";
  const made = await materializeCheckout({
    repo: project.repo, branch: cardBranchName(title), strategy: "worktree", mode, workspace_root: root,
  }, deps.held);
  const checkout = { repo: project.repo, local_path: made.local_path, branch: made.branch, workspace_root: root };
  const header = `[mode:${mode}] [project-id:${project.id}] [repo:${project.repo}]\n\n`;
  try {
    const capture = await createCapture(deps.db, deps.cfg, deps.user, `${header}${text}`, deps.source, project.lane, checkout);
    // Cards go on their own only when the owner's signed policy releases them, and only once classified.
    const expected_to_start = capture.lane !== undefined && (await expectedToStart(deps.db, project));
    return { card_id: capture.id, project_id: project.id, expected_to_start };
  } catch (e) {
    // Only a clear refusal means nothing owns the worktree just made; after a server error the card may exist.
    if (e instanceof Refusal && e.status >= 400 && e.status < 500) {
      await removeWorktreeSafely({ worktreePath: made.local_path, repoPath: made.repo_path, workspaceRoot: root, ...(deps.held ? { held: deps.held } : {}) }).catch(() => undefined);
    }
    throw e;
  }
}
