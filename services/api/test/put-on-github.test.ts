import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { putFolderOnGithub, whereIs, githubNameFor } from "../src/put-on-github.js";
import { Refusal } from "../src/refusal.js";
import { clearRepoFolders } from "../src/repo-folders.js";

/** Put on GitHub: a plain folder or a local repository gets a GitHub repository, and keeps its project. */
let home: string;
let root: string;
let path: string;
let remote: string;
let created: string[];
const saved = new Map<string, string | undefined>();
const TOKEN = "ghp_" + "Zx81".repeat(9);

const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { stdio: "pipe" }).toString().trim();
const loc = () => ({ root, name: "proposal", path });
const deps = () => ({
  create: async (name: string) => { created.push(name); return `acme/${name}`; },
  pushUrl: () => remote,
});
async function refused(p: Promise<unknown>): Promise<Refusal> {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(Refusal);
  return e as Refusal;
}

beforeEach(() => {
  for (const k of ["HOME", "CONTROLROD_HOME", "CONTROLROD_WORKSPACE_ROOT", "GH_TOKEN"]) saved.set(k, process.env[k]);
  home = realpathSync(mkdtempSync(join(tmpdir(), "cr-put-home-")));
  process.env.HOME = home;
  process.env.CONTROLROD_HOME = join(home, ".controlrod");
  process.env.GH_TOKEN = "test-token";
  delete process.env.CONTROLROD_WORKSPACE_ROOT;
  clearRepoFolders();
  root = join(home, "projects");
  path = join(root, "proposal");
  mkdirSync(join(path, "drafts"), { recursive: true });
  writeFileSync(join(path, "scope.md"), "# Scope\n");
  writeFileSync(join(path, "drafts", "notes.txt"), "first\n");
  writeFileSync(join(path, ".DS_Store"), "junk");
  remote = join(home, "github", "proposal.git");
  mkdirSync(remote, { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", remote]);
  created = [];
});
afterEach(() => {
  for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(home, { recursive: true, force: true });
  clearRepoFolders();
});

function makeRepo() {
  git(path, "init", "-q", "-b", "main");
  git(path, "config", "user.email", "me@example.com");
  git(path, "config", "user.name", "Me");
  git(path, "add", "scope.md", "drafts");
  git(path, "commit", "-q", "-m", "first");
}

describe("Put on GitHub", () => {
  it("gives a plain folder Git with one commit of today's files, sends it, and then reads as GitHub", async () => {
    expect(await whereIs(loc())).toMatchObject({ kind: "folder", github_name: "proposal", open_cards: 0 });
    const r = await putFolderOnGithub(loc(), {}, deps());
    expect(created).toEqual(["proposal"]);
    expect(r).toMatchObject({ github: "acme/proposal", branch: "main", fresh: true, url: "https://github.com/acme/proposal" });
    expect(git(remote, "rev-parse", "refs/heads/main")).toBe(r.commit);
    expect(git(remote, "ls-tree", "-r", "--name-only", r.commit).split("\n").sort()).toEqual(["drafts/notes.txt", "scope.md"]);
    expect(git(path, "rev-parse", "HEAD")).toBe(r.commit);
    expect(git(path, "status", "--porcelain")).toBe("");
    expect(await whereIs(loc())).toMatchObject({ kind: "github", github: "acme/proposal" });
  });

  it("sends nothing and leaves the folder plain when a file holds a key", async () => {
    writeFileSync(join(path, "drafts", "notes.txt"), `token ${TOKEN}\n`);
    const e = await refused(putFolderOnGithub(loc(), {}, deps()));
    expect(e.code).toBe("secret-found");
    expect(e.message).toContain("drafts/notes.txt");
    expect(created).toEqual([]);
    expect(existsSync(join(path, ".git"))).toBe(false);
  });

  it("checks every commit of a local repository, and offers today's files when an old one held a key", async () => {
    makeRepo();
    writeFileSync(join(path, "drafts", "notes.txt"), `token ${TOKEN}\n`);
    git(path, "commit", "-q", "-am", "oops");
    const oops = git(path, "rev-parse", "--short=7", "HEAD");
    writeFileSync(join(path, "drafts", "notes.txt"), "first\n");
    git(path, "commit", "-q", "-am", "take it out");
    const old = git(path, "rev-parse", "HEAD");
    expect(await whereIs(loc())).toMatchObject({ kind: "git", commits: 3 });
    const e = await refused(putFolderOnGithub(loc(), {}, deps()));
    expect(e.code).toBe("secret-found");
    expect(e.message).toContain(`In commit ${oops}`);
    expect(e.message).toContain("Start GitHub from today's files");
    expect(created).toEqual([]);

    const r = await putFolderOnGithub(loc(), { fresh: true }, deps());
    expect(r).toMatchObject({ branch: "main", fresh: true });
    expect(git(remote, "rev-list", "--count", "refs/heads/main")).toBe("1");
    expect(git(remote, "rev-parse", `${r.commit}^{tree}`)).toBe(git(path, "rev-parse", `${old}^{tree}`));
    expect(git(path, "rev-parse", "HEAD")).toBe(r.commit);
    expect(git(path, "rev-parse", "controlrod/before-github")).toBe(old);
    expect(git(path, "status", "--porcelain", "--untracked-files=no")).toBe("");
    expect(readFileSync(join(path, "drafts", "notes.txt"), "utf8")).toBe("first\n");
  });

  it("checks the real history, not a grafted one, and commit messages too", async () => {
    makeRepo();
    writeFileSync(join(path, "drafts", "notes.txt"), `token ${TOKEN}\n`);
    git(path, "commit", "-q", "-am", "oops");
    writeFileSync(join(path, "drafts", "notes.txt"), "first\n");
    git(path, "commit", "-q", "-am", "take it out");
    // A replace graft hides the key's commit from a plain walk; the push would still send it.
    git(path, "replace", "--graft", "HEAD");
    const e = await refused(putFolderOnGithub(loc(), {}, deps()));
    expect(e.code).toBe("secret-found");
    expect(created).toEqual([]);
    rmSync(path, { recursive: true });
    mkdirSync(join(path, "drafts"), { recursive: true });
    writeFileSync(join(path, "scope.md"), "# Scope\n");
    writeFileSync(join(path, "drafts", "notes.txt"), "first\n");
    makeRepo();
    git(path, "commit", "-q", "--allow-empty", "-m", `use ${TOKEN}`);
    const m = await refused(putFolderOnGithub(loc(), {}, deps()));
    expect(m.message).toMatch(/its message has/);
    expect(created).toEqual([]);
  });

  it("takes one press at a time: a second finds the folder already on GitHub", async () => {
    const [a, b] = await Promise.allSettled([putFolderOnGithub(loc(), {}, deps()), putFolderOnGithub(loc(), {}, deps())]);
    expect(a.status).toBe("fulfilled");
    expect(b.status).toBe("rejected");
    expect((b as PromiseRejectedResult).reason).toMatchObject({ code: "not-movable", message: expect.stringMatching(/already on GitHub/) });
    expect(created).toEqual(["proposal"]);
  });

  it("starts GitHub from the files as they are now, saved or not", async () => {
    makeRepo();
    writeFileSync(join(path, "scope.md"), "# Scope\n\nUnsaved edit.\n");
    writeFileSync(join(path, "new.md"), "brand new\n");
    const r = await putFolderOnGithub(loc(), { fresh: true }, deps());
    expect(git(remote, "show", `${r.commit}:scope.md`)).toBe("# Scope\n\nUnsaved edit.");
    expect(git(remote, "show", `${r.commit}:new.md`)).toBe("brand new");
    expect(git(path, "status", "--porcelain", "--untracked-files=no")).toBe("");
    expect(readFileSync(join(path, "scope.md"), "utf8")).toBe("# Scope\n\nUnsaved edit.\n");
  });

  it("keeps edits to tracked junk-named files, and stops when the history branch cannot be made", async () => {
    makeRepo();
    writeFileSync(join(path, "notes.tmp"), "old\n");
    git(path, "add", "-f", "notes.tmp");
    git(path, "commit", "-q", "-m", "tmp");
    writeFileSync(join(path, "notes.tmp"), "new\n");
    git(path, "branch", "controlrod");
    const before = git(path, "rev-parse", "HEAD");
    const e = await refused(putFolderOnGithub(loc(), { fresh: true }, deps()));
    expect(e.message).toMatch(/could not be kept/);
    expect(git(path, "rev-parse", "HEAD")).toBe(before);
    git(path, "branch", "-D", "controlrod");
    const r = await putFolderOnGithub(loc(), { fresh: true }, { ...deps(), create: async () => "acme/proposal" });
    expect(git(remote, "show", `${r.commit}:notes.tmp`)).toBe("new");
  });

  it("never starts fresh from the branch that keeps the earlier history", async () => {
    makeRepo();
    git(path, "checkout", "-q", "-b", "controlrod/before-github");
    const e = await refused(putFolderOnGithub(loc(), { fresh: true }, deps()));
    expect(e.message).toMatch(/holds proposal's earlier history/);
    expect(created).toEqual([]);
  });

  it("leaves a repository that keeps files with Git LFS to the person", async () => {
    makeRepo();
    writeFileSync(join(path, ".gitattributes"), "*.bin filter=lfs diff=lfs merge=lfs -text\n");
    git(path, "add", ".gitattributes");
    git(path, "commit", "-q", "-m", "lfs");
    const e = await refused(putFolderOnGithub(loc(), {}, deps()));
    expect(e.message).toMatch(/Git LFS/);
    expect(created).toEqual([]);
  });

  it("sends a clean local repository's whole history as it is", async () => {
    makeRepo();
    writeFileSync(join(path, "scope.md"), "# Scope\n\nPhase two.\n");
    git(path, "commit", "-q", "-am", "second");
    const head = git(path, "rev-parse", "HEAD");
    const r = await putFolderOnGithub(loc(), { visibility: "public" }, deps());
    expect(r).toMatchObject({ commit: head, fresh: false });
    expect(git(remote, "rev-parse", "refs/heads/main")).toBe(head);
    expect(git(path, "config", "branch.main.remote")).toBe("origin");
  });

  it("waits for open cards, and leaves repositories with another remote alone", async () => {
    mkdirSync(join(root, ".worktrees", "proposal", "card-1"), { recursive: true });
    expect((await refused(putFolderOnGithub(loc(), {}, deps()))).code).toBe("cards-open");
    rmSync(join(root, ".worktrees"), { recursive: true });
    makeRepo();
    git(path, "remote", "add", "origin", "https://gitlab.example.com/acme/proposal.git");
    expect(await whereIs(loc())).toMatchObject({ kind: "other" });
    expect((await refused(putFolderOnGithub(loc(), {}, deps()))).code).toBe("not-movable");
    expect(created).toEqual([]);
  });

  it("keeps a plain folder plain when GitHub could not make the repository", async () => {
    const e = await refused(putFolderOnGithub(loc(), {}, { create: async () => { throw new Error("GraphQL: Name already exists on this account (createRepository)"); } }));
    expect(e.code).toBe("github-create-failed");
    expect(e.message).toMatch(/already exists in your account/);
    expect(existsSync(join(path, ".git"))).toBe(false);
  });

  it("names the GitHub repository after the folder", () => {
    expect(githubNameFor("Q3 proposal (draft)")).toBe("Q3-proposal-draft");
    expect(githubNameFor("...")).toBe("project");
  });
});
