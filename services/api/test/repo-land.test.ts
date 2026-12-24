import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearRepoFolders } from "../src/repo-folders.js";
import { landCheckout, undoLanding } from "../src/repo-land.js";

/** Accepted work for a repository with no GitHub origin lands on the person's own branch, with Undo. */
let home: string;
let root: string;
let repo: string;
let tree: string;
const saved = new Map<string, string | undefined>();

const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { stdio: "pipe" }).toString().trim();
const head = () => git(repo, "rev-parse", "HEAD");
const read = (f: string) => readFileSync(join(repo, f), "utf8");

function commitIn(dir: string, file: string, text: string, msg = file) {
  writeFileSync(join(dir, file), text);
  git(dir, "add", file);
  git(dir, "commit", "-q", "-m", msg);
}

/** A card's worktree on its own branch, with its changes left uncommitted, and the patch it hands in. */
function card(edit: (dir: string) => void): { bound: string; patch: Buffer } {
  const bound = head();
  tree = join(root, ".worktrees", "app", `card-${Math.random().toString(16).slice(2, 8)}`);
  git(repo, "worktree", "add", "-q", "-b", `cr/${tree.split("-").pop()}`, tree, bound);
  edit(tree);
  git(tree, "add", "-A");
  const patch = execFileSync("git", ["-C", tree, "diff", "--cached", "--binary"], { stdio: "pipe" });
  return { bound, patch };
}

const land = (c: { bound: string; patch: Buffer }, extra: Partial<Parameters<typeof landCheckout>[0]> = {}) =>
  landCheckout({ root, path: tree, boundHead: c.bound, finalHead: c.bound, patch: c.patch, title: "Fix the greeting", acceptedAt: "2026-12-11T03:00:00Z", keepBranch: "controlrod/WP-1-r0", ...extra });

beforeEach(() => {
  for (const k of ["HOME", "CONTROLROD_HOME", "CONTROLROD_WORKSPACE_ROOT"]) saved.set(k, process.env[k]);
  home = realpathSync(mkdtempSync(join(tmpdir(), "cr-land-home-")));
  process.env.HOME = home;
  process.env.CONTROLROD_HOME = join(home, ".controlrod");
  delete process.env.CONTROLROD_WORKSPACE_ROOT;
  clearRepoFolders();
  root = join(home, "projects");
  repo = join(root, "app");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "me@example.com");
  git(repo, "config", "user.name", "Me");
  commitIn(repo, "greeting.txt", "hello\nworld\n");
  commitIn(repo, "other.txt", "one\n");
});
afterEach(() => {
  for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(home, { recursive: true, force: true });
  clearRepoFolders();
});

describe("landCheckout", () => {
  it("fast-forwards the person's branch to exactly the reviewed commit when nothing moved", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    const r = await land(c);
    expect(r).toMatchObject({ landed: true, branch: "main", merged: false, files: 1, already: false });
    if (!r.landed) return;
    expect(head()).toBe(r.commit);
    expect(r.commit).toBe(r.reviewed);
    expect(git(repo, "rev-parse", `${r.commit}^`)).toBe(c.bound);
    expect(read("greeting.txt")).toBe("hello\nthere\n");
    expect(git(repo, "status", "--porcelain")).toBe("");
  });

  it("merges onto work made since the card started, keeping the reviewed commit as a parent", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    commitIn(repo, "other.txt", "one\ntwo\n");
    const before = head();
    const r = await land(c);
    expect(r).toMatchObject({ landed: true, merged: true });
    if (!r.landed) return;
    expect(git(repo, "rev-parse", `${r.commit}^1`)).toBe(before);
    expect(git(repo, "rev-parse", `${r.commit}^2`)).toBe(r.reviewed);
    expect(read("greeting.txt")).toBe("hello\nthere\n");
    expect(read("other.txt")).toBe("one\ntwo\n");
  });

  it("changes nothing when the same lines changed since, and keeps the work on a branch of its own", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    commitIn(repo, "greeting.txt", "hello\nfriend\n");
    const before = head();
    const r = await land(c);
    expect(r).toMatchObject({ landed: false, reason: "conflict", kept: "controlrod/WP-1-r0" });
    expect(head()).toBe(before);
    expect(read("greeting.txt")).toBe("hello\nfriend\n");
    expect(git(repo, "show", "controlrod/WP-1-r0:greeting.txt")).toBe("hello\nthere");
  });

  it("never overwrites unsaved edits in a touched file, even with merge.autostash on", async () => {
    git(repo, "config", "merge.autostash", "true");
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    writeFileSync(join(repo, "greeting.txt"), "hello\nmine, unsaved\n");
    const before = head();
    const r = await land(c);
    expect(r).toMatchObject({ landed: false, reason: "conflict" });
    expect(head()).toBe(before);
    expect(read("greeting.txt")).toBe("hello\nmine, unsaved\n");
    expect(git(repo, "stash", "list")).toBe("");
  });

  it("leaves unsaved edits in other files alone and lands around them", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    writeFileSync(join(repo, "other.txt"), "one\nunsaved\n");
    const r = await land(c);
    expect(r).toMatchObject({ landed: true });
    expect(read("other.txt")).toBe("one\nunsaved\n");
    expect(read("greeting.txt")).toBe("hello\nthere\n");
  });

  it("is a no-op on a retry after the work landed", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    const first = await land(c);
    const at = head();
    const again = await land(c);
    expect(again).toMatchObject({ landed: true, already: true });
    if (first.landed && again.landed) expect(again.reviewed).toBe(first.reviewed);
    expect(head()).toBe(at);
  });

  it("is a no-op when a retry with trailers finds the same work landed without them", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    const first = await land(c);
    const at = head();
    const again = await land(c, { trailers: "Control-Rod-Card: WP-1 r0" });
    expect(again).toMatchObject({ landed: true, already: true });
    if (first.landed && again.landed) expect(again.reviewed).toBe(first.reviewed);
    expect(head()).toBe(at);
  });

  it("is a no-op when a retry finds the work landed with an earlier version's trailers", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    const first = await land(c, { trailers: "Control-Rod-Author: claude (default)" });
    const at = head();
    const again = await land(c, { trailers: "Control-Rod-Author: claude", trailersBefore: "Control-Rod-Author: claude (default)" });
    expect(again).toMatchObject({ landed: true, already: true });
    if (first.landed && again.landed) expect(again.reviewed).toBe(first.reviewed);
    expect(head()).toBe(at);
  });

  it("holds the work on a detached HEAD or mid-merge, and refuses commits the checker never saw", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    git(repo, "checkout", "-q", "--detach");
    expect(await land(c)).toMatchObject({ landed: false, reason: "conflict" });
    git(repo, "checkout", "-q", "main");
    writeFileSync(join(repo, ".git", "MERGE_HEAD"), `${c.bound}\n`);
    expect(await land(c)).toMatchObject({ landed: false, reason: "conflict" });
    rmSync(join(repo, ".git", "MERGE_HEAD"));
    expect(await land(c, { finalHead: git(repo, "rev-parse", "HEAD~1") })).toMatchObject({ landed: false, reason: "failed" });
    expect(await land(c, { patch: Buffer.from("") })).toMatchObject({ landed: false, reason: "no-changes" });
  });
  it("leaves a repository with any remote, or a checkout that is not the card's own copy, on its branch", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    const before = head();
    // An SSH alias or GitHub Enterprise does not look like GitHub, so any remote keeps the old answer.
    git(repo, "remote", "add", "origin", "git@github-work:acme/app.git");
    expect(await land(c)).toMatchObject({ landed: false, reason: "not-local" });
    git(repo, "remote", "remove", "origin");
    // The person's own checkout (the branch strategy) is never a card copy.
    expect(await land(c, { path: repo })).toMatchObject({ landed: false, reason: "not-local" });
    expect(head()).toBe(before);
  });

  it("never lands in another repository when the card's .git entry was pointed at it", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    const other = join(root, "other");
    execFileSync("git", ["clone", "-q", repo, other], { stdio: "pipe" });
    git(other, "remote", "remove", "origin");
    git(other, "worktree", "add", "-q", "-b", "decoy", join(root, ".worktrees", "other", "decoy"), c.bound);
    const before = git(other, "rev-parse", "HEAD");
    writeFileSync(join(tree, ".git"), `gitdir: ${join(other, ".git", "worktrees", "decoy")}\n`);
    const r = await land(c, { commonDir: join(repo, ".git") }).catch((e: Error) => ({ landed: false as const, reason: "failed" as const, detail: e.message }));
    expect(r.landed).toBe(false);
    expect(git(other, "rev-parse", "HEAD")).toBe(before);
    expect(head()).toBe(c.bound);
  });

  it("lands two accepts into one repository one after the other, both on the branch", async () => {
    const a = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    const treeA = tree;
    const b = card((d) => writeFileSync(join(d, "other.txt"), "two\n"));
    const [ra, rb] = await Promise.all([land(a, { path: treeA, keepBranch: "controlrod/WP-1-r0" }), land(b, { keepBranch: "controlrod/WP-2-r0" })]);
    expect(ra).toMatchObject({ landed: true });
    expect(rb).toMatchObject({ landed: true });
    expect(read("greeting.txt")).toBe("hello\nthere\n");
    expect(read("other.txt")).toBe("two\n");
  });
});

describe("undoLanding", () => {
  it("takes the work back out with a new commit, also after unrelated work", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    const r = await land(c);
    if (!r.landed) throw new Error("did not land");
    commitIn(repo, "other.txt", "one\ntwo\n");
    const u = await undoLanding({ root, path: tree, commit: r.commit, branch: "main", title: "Fix the greeting" });
    expect(u).toMatchObject({ undone: true });
    expect(read("greeting.txt")).toBe("hello\nworld\n");
    expect(read("other.txt")).toBe("one\ntwo\n");
    expect(git(repo, "merge-base", "--is-ancestor", r.commit, "HEAD")).toBe("");
  });

  it("undoes a merged landing, and refuses when the same lines changed since or another branch is out", async () => {
    const c = card((d) => writeFileSync(join(d, "greeting.txt"), "hello\nthere\n"));
    commitIn(repo, "other.txt", "one\ntwo\n");
    const r = await land(c);
    if (!r.landed) throw new Error("did not land");
    git(repo, "checkout", "-q", "-b", "side");
    expect(await undoLanding({ root, path: tree, commit: r.commit, branch: "main", title: "t" })).toMatchObject({ undone: false });
    git(repo, "checkout", "-q", "main");
    commitIn(repo, "greeting.txt", "hello\nthere, edited\n");
    const before = head();
    expect(await undoLanding({ root, path: tree, commit: r.commit, branch: "main", title: "t" })).toMatchObject({ undone: false });
    expect(head()).toBe(before);
    git(repo, "reset", "-q", "--hard", "HEAD~1");
    expect(await undoLanding({ root, path: tree, commit: r.commit, branch: "main", title: "t" })).toMatchObject({ undone: true });
    expect(read("greeting.txt")).toBe("hello\nworld\n");
    expect(read("other.txt")).toBe("one\ntwo\n");
  });
});
