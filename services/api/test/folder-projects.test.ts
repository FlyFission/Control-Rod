import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkFolder, historyRepo, snapshotFolder } from "../src/folder-history.js";
import { clearRepoFolders } from "../src/repo-folders.js";
import { landCheckout, undoLanding } from "../src/repo-land.js";
import { bindCheckout, materializeCheckout, removeWorktreeSafely } from "../src/repos.js";
import { Refusal } from "../src/refusal.js";

/** A plain folder (no git) as a project: history kept beside it, a card copy per card, work written back on accept. */
let home: string;
let root: string;
let folder: string;
const saved = new Map<string, string | undefined>();

const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { stdio: "pipe" }).toString().trim();
const read = (f: string) => readFileSync(join(folder, f), "utf8");

beforeEach(() => {
  for (const k of ["HOME", "CONTROLROD_HOME", "CONTROLROD_WORKSPACE_ROOT"]) saved.set(k, process.env[k]);
  home = realpathSync(mkdtempSync(join(tmpdir(), "cr-folder-home-")));
  process.env.HOME = home;
  process.env.CONTROLROD_HOME = join(home, ".controlrod");
  delete process.env.CONTROLROD_WORKSPACE_ROOT;
  clearRepoFolders();
  root = join(home, "projects");
  folder = join(root, "proposal");
  mkdirSync(join(folder, "drafts"), { recursive: true });
  writeFileSync(join(folder, "scope.md"), "# Scope\n\nPhase one.\n");
  writeFileSync(join(folder, "drafts", "notes.txt"), "first\nsecond\n");
  writeFileSync(join(folder, ".DS_Store"), "junk");
});
afterEach(() => {
  for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(home, { recursive: true, force: true });
  clearRepoFolders();
});

async function refused(p: Promise<unknown> | (() => unknown)): Promise<Refusal> {
  const e = typeof p === "function" ? (() => { try { p(); return null; } catch (x) { return x; } })() : await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(Refusal);
  return e as Refusal;
}

/** A card on the folder: its copy, the binding the API records, and the patch the author hands in. */
async function card(branch: string, edit: (dir: string) => void) {
  const made = await materializeCheckout({ repo: "proposal", branch, strategy: "worktree", workspace_root: root });
  const bound = await bindCheckout({ repo: "proposal", local_path: made.local_path, branch, workspace_root: root });
  edit(made.local_path);
  git(made.local_path, "add", "-A");
  const patch = execFileSync("git", ["-C", made.local_path, "diff", "--cached", "--binary"], { stdio: "pipe" });
  return { made, bound, patch };
}
const land = (c: Awaited<ReturnType<typeof card>>) =>
  landCheckout({ root, path: c.made.local_path, boundHead: c.bound.head, finalHead: c.bound.head, patch: c.patch, title: "Tighten the scope", acceptedAt: "2026-12-11T03:00:00Z", keepBranch: "controlrod/WP-7-r0" });

describe("checkFolder", () => {
  it("refuses links, nested repositories and folders over the limits, naming the first one", async () => {
    symlinkSync("/etc/hosts", join(folder, "drafts", "hosts"));
    expect((await refused(() => checkFolder(folder))).message).toMatch(/^drafts\/hosts is a shortcut/);
    rmSync(join(folder, "drafts", "hosts"));
    mkdirSync(join(folder, "vendor", ".git"), { recursive: true });
    expect((await refused(() => checkFolder(folder))).message).toMatch(/^vendor is a git repository inside this folder/);
    rmSync(join(folder, "vendor"), { recursive: true });
    expect((await refused(() => checkFolder(folder, { files: 1, bytes: 1e9 }))).code).toBe("folder-too-big");
    expect((await refused(() => checkFolder(folder, { files: 100, bytes: 10 }))).code).toBe("folder-too-big");
    expect(() => checkFolder(folder)).not.toThrow();
  });
});

describe("folder history", () => {
  it("keeps the history beside the folder, never inside it, and skips junk files", async () => {
    const first = await snapshotFolder(root, "proposal");
    expect(existsSync(join(folder, ".git"))).toBe(false);
    const history = historyRepo(root, "proposal");
    expect(history).toBe(join(root, ".worktrees", ".history", "proposal"));
    expect(git(history, "ls-tree", "-r", "--name-only", first).split("\n").sort()).toEqual(["drafts/notes.txt", "scope.md"]);
    expect(await snapshotFolder(root, "proposal")).toBe(first);
    writeFileSync(join(folder, "scope.md"), "# Scope\n\nPhase two.\n");
    const second = await snapshotFolder(root, "proposal");
    expect(git(history, "rev-parse", `${second}^`)).toBe(first);
  });

  it("gives each card its own copy, bound like a git repository's worktree, and removes it cleanly", async () => {
    const c = await card("cr/scope-1", () => undefined);
    expect(c.made.local_path).toBe(join(root, ".worktrees", "proposal", "cr-scope-1"));
    expect(c.made.repo_path).toBe(historyRepo(root, "proposal"));
    expect(readFileSync(join(c.made.local_path, "scope.md"), "utf8")).toBe("# Scope\n\nPhase one.\n");
    expect(c.bound).toMatchObject({ repo: "proposal", branch: "cr/scope-1", common_dir: join(historyRepo(root, "proposal"), ".git") });
    await removeWorktreeSafely({ worktreePath: c.made.local_path, repoPath: c.made.repo_path, workspaceRoot: root, force: true });
    expect(existsSync(c.made.local_path)).toBe(false);
    expect(read("scope.md")).toBe("# Scope\n\nPhase one.\n");
  });

  it("never binds a worktree of another folder's history", async () => {
    mkdirSync(join(root, "other"));
    writeFileSync(join(root, "other", "a.txt"), "a\n");
    const other = await materializeCheckout({ repo: "other", branch: "cr/x", strategy: "worktree", workspace_root: root });
    const r = await refused(bindCheckout({ repo: "proposal", local_path: other.local_path, branch: "cr/x", workspace_root: root }));
    expect(["repo-identity-mismatch", "invalid-repo-path"]).toContain(r.code);
  });
});

describe("landing in a folder", () => {
  it("writes the accepted work into the folder, and Undo takes it back out", async () => {
    const c = await card("cr/scope-2", (d) => writeFileSync(join(d, "scope.md"), "# Scope\n\nPhase one, tightened.\n"));
    const r = await land(c);
    expect(r).toMatchObject({ landed: true, branch: "", merged: false, files: 1 });
    expect(read("scope.md")).toBe("# Scope\n\nPhase one, tightened.\n");
    expect(read(".DS_Store")).toBe("junk");
    expect(existsSync(join(folder, ".git"))).toBe(false);
    if (!r.landed) return;
    expect(await undoLanding({ root, path: c.made.local_path, commit: r.commit, branch: "", title: "Tighten the scope" })).toMatchObject({ undone: true });
    expect(read("scope.md")).toBe("# Scope\n\nPhase one.\n");
  });

  it("is a no-op when a retry with trailers finds the same work landed without them", async () => {
    const c = await card("cr/scope-retry", (d) => writeFileSync(join(d, "scope.md"), "# Scope\n\nPhase one, retried.\n"));
    const first = await land(c);
    expect(first).toMatchObject({ landed: true });
    const again = await landCheckout({ root, path: c.made.local_path, boundHead: c.bound.head, finalHead: c.bound.head, patch: c.patch, title: "Tighten the scope", acceptedAt: "2026-12-11T03:00:00Z", keepBranch: "controlrod/WP-7-r0", trailers: "Control-Rod-Card: WP-7 r0" });
    expect(again).toMatchObject({ landed: true, already: true });
    if (first.landed && again.landed) expect(again.commit).toBe(first.commit);
  });

  it("keeps the person's edits made since the card started", async () => {
    const c = await card("cr/scope-3", (d) => writeFileSync(join(d, "scope.md"), "# Scope\n\nPhase one, tightened.\n"));
    writeFileSync(join(folder, "drafts", "notes.txt"), "first\nsecond\nthird\n");
    writeFileSync(join(folder, "new.md"), "mine\n");
    const r = await land(c);
    expect(r).toMatchObject({ landed: true, merged: true });
    expect(read("scope.md")).toBe("# Scope\n\nPhase one, tightened.\n");
    expect(read("drafts/notes.txt")).toBe("first\nsecond\nthird\n");
    expect(read("new.md")).toBe("mine\n");
  });

  it("changes nothing on a clash, and puts the card's version beside it as a copy", async () => {
    const c = await card("cr/scope-4", (d) => writeFileSync(join(d, "scope.md"), "# Scope\n\nPhase one, tightened.\n"));
    writeFileSync(join(folder, "scope.md"), "# Scope\n\nPhase one, mine.\n");
    const r = await land(c);
    expect(r).toMatchObject({ landed: false, reason: "conflict" });
    if (r.landed) return;
    expect(r.detail).toMatch(/\.controlrod-conflicts\/WP-7-r0 inside your folder/);
    expect(read("scope.md")).toBe("# Scope\n\nPhase one, mine.\n");
    expect(read(".controlrod-conflicts/WP-7-r0/scope.md")).toBe("# Scope\n\nPhase one, tightened.\n");
    // The copy is never part of the folder's history.
    const next = await snapshotFolder(root, "proposal");
    expect(git(historyRepo(root, "proposal"), "ls-tree", "-r", "--name-only", next)).not.toMatch(/controlrod-conflicts/);
  });

  it("refuses work that would plant a link in the folder", async () => {
    const c = await card("cr/scope-5", (d) => symlinkSync("/etc/hosts", join(d, "hosts")));
    const r = await land(c);
    expect(r).toMatchObject({ landed: false, reason: "conflict" });
    expect(existsSync(join(folder, "hosts"))).toBe(false);
  });
});
