import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, writeFileSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ADMIN_COMMANDS } from "../src/admin.js";
import { Refusal } from "../src/refusal.js";
import { checkRepoFolderEntry, clearRepoFolders, loadRepoFolders, repoFolders, syncRepoFoldersFile } from "../src/repo-folders.js";
import { defaultWorkspaceRoot, isDangerousWorktreeRemovalPath, materializeCheckout, resolveSafeWorkspaceRoot } from "../src/repos.js";
import { type Harness, ORIGIN, VirtualAuthenticator, signIn, startHarness } from "./harness.js";

/** Repo folders: the folders the owner names as where their repositories live (the repo-first prompt, task 1). */
let h: Harness;
let ben: string;
const key = new VirtualAuthenticator();

const post = (url: string, payload: unknown) => h.app.inject({ method: "POST", url, headers: { cookie: ben, origin: ORIGIN }, payload: payload as object });
async function saveFolders(folders: string[]) {
  const payload = { folders };
  const o = await post("/admin/commands/settings.repo-folders/options", { payload });
  expect(o.statusCode, o.body).toBe(200);
  return post("/admin/commands/settings.repo-folders", { payload, assertion: key.assert(o.json().options) });
}
const listed = async () => (await h.app.inject({ method: "GET", url: "/repo-folders", headers: { cookie: ben } })).json() as { typed: string; real: string; available: boolean }[];

let scratch: string; // stands in for the external drive: outside the (fake) home
let home: string;
let crHome: string;
const saved = new Map<string, string | undefined>();

beforeAll(async () => {
  h = await startHarness();
  ben = await signIn(h.app, key);
}, 120_000);
afterAll(async () => h?.stop());

beforeEach(async () => {
  for (const k of ["HOME", "CONTROLROD_HOME", "CONTROLROD_WORKSPACE_ROOT"]) saved.set(k, process.env[k]);
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "cr-drive-")));
  home = realpathSync(mkdtempSync(join(tmpdir(), "cr-home-")));
  process.env.HOME = home;
  crHome = join(scratch, "crhome");
  process.env.CONTROLROD_HOME = crHome;
  delete process.env.CONTROLROD_WORKSPACE_ROOT;
  await h.db.query("delete from settings where key = 'repo_folders'").catch(() => undefined);
  clearRepoFolders();
});
afterEach(() => {
  for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(scratch, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
  clearRepoFolders();
});

describe("repo folders", () => {
  it("accepts ~/dev/repos when it links to an outside folder the owner named", async () => {
    const drive = join(scratch, "dev", "repos");
    mkdirSync(join(drive, "app"), { recursive: true });
    mkdirSync(join(home, "dev"));
    symlinkSync(join(scratch, "dev"), join(home, "dev", "link")); // ~/dev/link -> drive
    symlinkSync(join(scratch, "dev"), join(home, "devlink"));
    // Before it is named, the link is refused.
    expect(() => resolveSafeWorkspaceRoot(join(home, "devlink", "repos", "app"))).toThrow(Refusal);

    const r = await saveFolders([join(home, "devlink", "repos")]);
    expect(r.statusCode, r.body).toBe(200);
    expect(await listed()).toEqual([{ typed: join(home, "devlink", "repos"), real: drive, available: true }]);

    // A child, asked for through the link or by its real path, comes back as the real path.
    expect(resolveSafeWorkspaceRoot(join(home, "devlink", "repos", "app"))).toBe(join(drive, "app"));
    expect(resolveSafeWorkspaceRoot(join(drive, "app"))).toBe(join(drive, "app"));
    expect(resolveSafeWorkspaceRoot(drive)).toBe(drive);
    expect(defaultWorkspaceRoot()).toBe(drive);
    // Elsewhere stays refused.
    expect(() => resolveSafeWorkspaceRoot(scratch)).toThrow(Refusal);
    expect(() => resolveSafeWorkspaceRoot(join(scratch, "dev"))).toThrow(Refusal);
    expect(() => resolveSafeWorkspaceRoot("/etc")).toThrow(Refusal);
  });

  it("a folder saved as ~/dev/repos matches however it is asked for, and materializes", async () => {
    const drive = join(scratch, "dev", "repos");
    mkdirSync(join(drive, "app"), { recursive: true });
    execFileSync("git", ["init", "-q", "-b", "main", join(drive, "app")]);
    execFileSync("git", ["-C", join(drive, "app"), "-c", "user.email=t@e.com", "-c", "user.name=T", "commit", "-q", "--allow-empty", "-m", "first"]);
    symlinkSync(join(scratch, "dev"), join(home, "dev")); // ~/dev -> the drive, like the owner's machine
    const r = await saveFolders(["~/dev/repos"]);
    expect(r.statusCode, r.body).toBe(200);
    expect(await listed()).toEqual([{ typed: "~/dev/repos", real: drive, available: true }]);

    expect(resolveSafeWorkspaceRoot("~/dev/repos")).toBe(drive);
    expect(resolveSafeWorkspaceRoot(`${home}/dev/repos`)).toBe(drive);
    expect(resolveSafeWorkspaceRoot("~/dev/repos/app")).toBe(join(drive, "app"));
    expect(() => resolveSafeWorkspaceRoot("~/dev/other")).toThrow(Refusal);

    const made = await materializeCheckout({ repo: "app", branch: "cr/x-1", strategy: "worktree", workspace_root: "~/dev/repos" });
    expect(made.local_path.startsWith(join(drive, ".worktrees", "app"))).toBe(true);
    expect(existsSync(made.local_path)).toBe(true);
  });

  it("lets a worktree under a named folder be removed, but not the folder or the repo", async () => {
    const drive = join(scratch, "repos");
    mkdirSync(join(drive, "app", "wt"), { recursive: true });
    expect((await saveFolders([drive])).statusCode).toBe(200);
    expect(isDangerousWorktreeRemovalPath(join(drive, "app", "wt"), join(drive, "app"), drive)).toBe(false);
    expect(isDangerousWorktreeRemovalPath(drive, join(drive, "app"), drive)).toBe(true);
    expect(isDangerousWorktreeRemovalPath(join(drive, "app"), join(drive, "app"), drive)).toBe(true);
  });

  it("keeps the plain in-home rule for folders under home", async () => {
    mkdirSync(join(home, "code", "app"), { recursive: true });
    expect(resolveSafeWorkspaceRoot(join(home, "code", "app"))).toBe(join(home, "code", "app"));
    expect(() => resolveSafeWorkspaceRoot(home)).toThrow(Refusal);
  });

  it("refuses a symlink inside a named folder that escapes it", async () => {
    const drive = join(scratch, "repos");
    mkdirSync(drive);
    mkdirSync(join(scratch, "elsewhere", "secret"), { recursive: true });
    symlinkSync(join(scratch, "elsewhere"), join(drive, "x"));
    symlinkSync("/etc", join(drive, "etc"));
    expect((await saveFolders([drive])).statusCode).toBe(200);
    expect(() => resolveSafeWorkspaceRoot(join(drive, "x"))).toThrow(/symbolic link/);
    expect(() => resolveSafeWorkspaceRoot(join(drive, "x", "secret"))).toThrow(Refusal);
    expect(() => resolveSafeWorkspaceRoot(join(drive, "etc"))).toThrow(Refusal);
    // A hidden folder below the named folder is not a workspace root either.
    mkdirSync(join(drive, ".hidden"));
    expect(() => resolveSafeWorkspaceRoot(join(drive, ".hidden"))).toThrow(Refusal);
  });

  it("refuses /, $HOME, hidden and system folders as entries", async () => {
    mkdirSync(join(home, ".config"), { recursive: true });
    mkdirSync(join(home, "dev", ".cache"), { recursive: true });
    const hiddenLink = join(scratch, "plain");
    mkdirSync(join(scratch, ".secret"));
    symlinkSync(join(scratch, ".secret"), hiddenLink);
    const entries = ["/", home, "~", join(home, ".config"), join(home, "dev", ".cache"), hiddenLink, "/System", "/usr", "/usr/local", "/bin", "/sbin", "/etc", "/private/etc", "/Library", "/Library/Caches", join(scratch, "missing")];
    for (const e of entries) {
      expect(() => checkRepoFolderEntry(e), e).toThrow(Refusal);
      try { checkRepoFolderEntry(e); } catch (err) { expect((err as Refusal).code, e).toBe("invalid-repo-folder"); }
    }
    // Over the API: the whole list is refused and nothing is saved.
    const r = await saveFolders([scratch, "/"]);
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe("invalid-repo-folder");
    expect(await listed()).toHaveLength(1); // still the default folder only
    expect((await listed())[0]!.real).not.toBe(scratch);
  });

  it("an unmounted folder is listed unavailable and does not throw at startup", async () => {
    const drive = join(scratch, "repos");
    mkdirSync(drive);
    expect((await saveFolders([drive])).statusCode).toBe(200);
    const away = `${drive}-away`;
    renameSync(drive, away); // the drive is unplugged
    clearRepoFolders();
    await expect(loadRepoFolders(h.db)).resolves.toBeUndefined();
    expect(repoFolders()).toEqual([{ typed: drive, real: drive, available: false }]);
    expect((await listed())[0]).toMatchObject({ real: drive, available: false });
    // Nothing is allowed through an unavailable folder, and the default falls back.
    expect(() => resolveSafeWorkspaceRoot(join(drive, "app"))).toThrow(Refusal);
    expect(defaultWorkspaceRoot()).not.toBe(drive);
    renameSync(away, drive); // plugged back in
    expect(repoFolders()[0]!.available).toBe(true);
  });

  it("changing repo folders is a press: no passkey asked, and a bad folder is refused on its merits", async () => {
    expect(ADMIN_COMMANDS["settings.repo-folders"]).toMatchObject({ signature: "press-or-sign", need: "administrator" });
    const r = await post("/admin/commands/settings.repo-folders", { payload: { folders: ["/etc"] } });
    expect(r.statusCode).toBe(400);
    expect(r.json().code).not.toBe("signature-required");
    expect(await listed()).toHaveLength(1);
  });

  it("with nothing saved, defaults to CONTROLROD_WORKSPACE_ROOT then ~/projects", async () => {
    expect(await listed()).toEqual([{ typed: join(home, "projects"), real: join(home, "projects"), available: false, default: true }]);
    expect(defaultWorkspaceRoot()).toBe(join(home, "projects"));
    mkdirSync(join(home, "work"));
    process.env.CONTROLROD_WORKSPACE_ROOT = join(home, "work");
    expect(await listed()).toEqual([{ typed: join(home, "work"), real: join(home, "work"), available: true, default: true }]);
    expect(defaultWorkspaceRoot()).toBe(join(home, "work"));
  });

  it("refuses entries however the case is spelled on a case-insensitive disk", () => {
    if (process.platform !== "darwin") return;
    const swapped = home.replace(/[a-z]/g, (c) => c.toUpperCase());
    for (const e of ["/library", "/LIBRARY/Caches", "/SYSTEM", "/Usr/local", swapped, swapped.toLowerCase()]) {
      expect(() => checkRepoFolderEntry(e), e).toThrow(Refusal);
    }
  });

  it("lists a saved folder unavailable and grants nothing once it is replaced by a link", async () => {
    const drive = join(scratch, "repos");
    const other = join(scratch, "other");
    mkdirSync(join(drive, "app"), { recursive: true });
    mkdirSync(join(other, "app"), { recursive: true });
    expect((await saveFolders([drive])).statusCode).toBe(200);
    expect(resolveSafeWorkspaceRoot(join(drive, "app"))).toBe(join(drive, "app"));
    renameSync(drive, `${drive}-moved`);
    symlinkSync(other, drive);
    expect((await listed())[0]).toMatchObject({ real: drive, available: false });
    expect(() => resolveSafeWorkspaceRoot(join(drive, "app"))).toThrow(Refusal);
    expect(() => resolveSafeWorkspaceRoot(drive)).toThrow(Refusal);
  });

  it("writes the list for the daemon, owner-only, and writes nothing for a refused save", async () => {
    const file = join(crHome, "repo-folders.json");
    expect((await saveFolders([scratch, "/"])).statusCode).toBe(400);
    expect(existsSync(file)).toBe(false);
    const drive = join(scratch, "repos");
    mkdirSync(drive);
    expect((await saveFolders([drive])).statusCode).toBe(200);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, folders: [{ typed: drive, real: drive }] });
  });

  it("writes the file at startup when it is missing or different", async () => {
    const drive = join(scratch, "repos");
    mkdirSync(drive);
    expect((await saveFolders([drive])).statusCode).toBe(200);
    const file = join(crHome, "repo-folders.json");
    rmSync(file);
    clearRepoFolders();
    await loadRepoFolders(h.db);
    syncRepoFoldersFile();
    expect(JSON.parse(readFileSync(file, "utf8")).folders).toEqual([{ typed: drive, real: drive }]);
  });

  const writeFile = (folders: { typed: string; real: string }[]) => {
    mkdirSync(crHome, { recursive: true });
    writeFileSync(join(crHome, "repo-folders.json"), JSON.stringify({ version: 1, folders }));
  };

  it("a folder added to the file is picked up without a restart", async () => {
    const a = join(scratch, "a");
    const b = join(scratch, "b");
    mkdirSync(a); mkdirSync(b);
    expect((await saveFolders([a])).statusCode).toBe(200);
    expect(repoFolders().map((f) => f.real)).toEqual([a]);
    writeFile([{ typed: a, real: a }, { typed: b, real: b }]);
    expect(repoFolders().map((f) => f.real)).toEqual([a, b]);
  });

  it("an entry in the file that breaks the rules grants nothing", async () => {
    const a = join(scratch, "a");
    mkdirSync(a);
    writeFile([{ typed: "/", real: "/" }, { typed: "/etc", real: "/etc" }, { typed: home, real: home }, { typed: a, real: a }]);
    expect(repoFolders().map((f) => f.real)).toEqual([a]);
  });

  describe("a file the daemon would refuse is ignored, and the last good list kept", () => {
    const body = (folders: unknown[], version = 1) => JSON.stringify({ version, folders });
    async function goodThen(bad: (file: string, a: string, b: string) => void) {
      const a = join(scratch, "a");
      const b = join(scratch, "b");
      mkdirSync(a); mkdirSync(b);
      expect((await saveFolders([a])).statusCode).toBe(200);
      expect(repoFolders().map((f) => f.real)).toEqual([a]);
      bad(join(crHome, "repo-folders.json"), a, b);
      expect(repoFolders().map((f) => f.real)).toEqual([a]);
    }
    const entries = (a: string, b: string) => [{ typed: a, real: a }, { typed: b, real: b }];
    it("a symlinked file", () => goodThen((file, a, b) => {
      const real = join(scratch, "elsewhere.json");
      writeFileSync(real, body(entries(a, b)));
      rmSync(file);
      symlinkSync(real, file);
    }));
    it("a group-writable file", () => goodThen((file, a, b) => { writeFileSync(file, body(entries(a, b))); chmodSync(file, 0o664); }));
    it("a version 2 file", () => goodThen((file, a, b) => writeFileSync(file, body(entries(a, b), 2))));
    it("an oversized file", () => goodThen((file, a, b) => writeFileSync(file, body([...entries(a, b), { typed: "x".repeat(70_000), real: "/x" }]))));
    it("at startup with no good list, the stored setting stays", async () => {
      const a = join(scratch, "a");
      const b = join(scratch, "b");
      mkdirSync(a); mkdirSync(b);
      expect((await saveFolders([a])).statusCode).toBe(200);
      writeFileSync(join(crHome, "repo-folders.json"), body(entries(a, b), 2));
      clearRepoFolders();
      await loadRepoFolders(h.db);
      expect(repoFolders().map((f) => f.real)).toEqual([a]);
    });
  });

  it("an entry whose real path is not the folder's own real path is refused", async () => {
    const a = join(scratch, "a");
    const b = join(scratch, "b");
    mkdirSync(a); mkdirSync(b);
    symlinkSync(a, join(scratch, "link"));
    writeFile([{ typed: join(scratch, "link"), real: b }]);
    const got = repoFolders().map((f) => f.real);
    expect(got).not.toContain(a);
    expect(got).not.toContain(b);
  });

  it("startup keeps the file's list over the stored setting", async () => {
    const a = join(scratch, "a");
    const b = join(scratch, "b");
    mkdirSync(a); mkdirSync(b);
    expect((await saveFolders([a])).statusCode).toBe(200);
    writeFile([{ typed: b, real: b }]);
    clearRepoFolders();
    await loadRepoFolders(h.db);
    syncRepoFoldersFile();
    expect(repoFolders().map((f) => f.real)).toEqual([b]);
    expect(JSON.parse(readFileSync(join(crHome, "repo-folders.json"), "utf8")).folders).toEqual([{ typed: b, real: b }]);
  });
});

describe("repairing a project whose repo folder is missing", () => {
  const getJson = async (url: string) => h.app.inject({ method: "GET", url, headers: { cookie: ben } });
  async function signed(name: string, payload: Record<string, unknown>) {
    const o = await post(`/admin/commands/${name}/options`, { payload });
    expect(o.statusCode, o.body).toBe(200);
    return post(`/admin/commands/${name}`, { payload, assertion: key.assert(o.json().options) });
  }
  async function projectWith(repo: string, workspaceRoot: string): Promise<string> {
    const payload = { name: `Fix ${repo}`, repo, workspaceRoot };
    const o = await post("/admin/commands/project.workspace-create/options", { payload });
    const r = await post("/admin/commands/project.workspace-create", { payload, assertion: key.assert(o.json().options) });
    expect(r.statusCode, r.body).toBe(201 === r.statusCode ? 201 : 200);
    return r.json().id as string;
  }

  it("lists a project whose repo path is missing with the same-named repo under a named folder", async () => {
    const drive = join(scratch, "repos");
    mkdirSync(join(drive, "app", ".git"), { recursive: true });
    expect((await saveFolders([drive])).statusCode).toBe(200);
    mkdirSync(join(home, "projects"), { recursive: true });
    const lost = await projectWith("app", join(home, "projects"));
    const nowhere = await projectWith("ghost", join(home, "projects"));
    mkdirSync(join(home, "projects", "fine", ".git"), { recursive: true });
    await projectWith("fine", join(home, "projects"));

    const list = (await getJson("/workspace/projects/repairs")).json() as { project_id: string; repo: string; missing_path: string; suggested_path?: string }[];
    const mine = list.filter((x) => x.project_id === lost || x.project_id === nowhere);
    expect(mine).toEqual([
      { project_id: lost, name: "Fix app", repo: "app", missing_path: join(home, "projects", "app"), suggested_path: join(drive, "app") },
      { project_id: nowhere, name: "Fix ghost", repo: "ghost", missing_path: join(home, "projects", "ghost") },
    ]);
    expect(list.find((x) => x.repo === "fine")).toBeUndefined();
  });

  it("project.repoint moves a project to the folder that holds its repo, by a press, with an event", async () => {
    const drive = join(scratch, "repos");
    mkdirSync(join(drive, "app", ".git"), { recursive: true });
    mkdirSync(join(scratch, "other"), { recursive: true });
    expect((await saveFolders([drive])).statusCode).toBe(200);
    mkdirSync(join(home, "projects"), { recursive: true });
    const id = await projectWith("app", join(home, "projects"));

    expect(ADMIN_COMMANDS["project.repoint"]).toMatchObject({ signature: "press-or-sign", need: "administrator" });
    expect((await post("/admin/commands/project.repoint", { payload: { project_id: id, workspace_root: "/etc" } })).statusCode).toBe(400);
    // A root that is not allowed, or that lacks the repo, is refused and changes nothing.
    expect((await signed("project.repoint", { project_id: id, workspace_root: "/etc" })).statusCode).toBe(400);
    const lacking = await signed("project.repoint", { project_id: id, workspace_root: join(home, "projects") });
    expect(lacking.statusCode).toBe(404);
    expect(lacking.json().code).toBe("repo-not-found");

    const ok = await signed("project.repoint", { project_id: id, workspace_root: drive });
    expect(ok.statusCode, ok.body).toBe(200);
    const projects = (await getJson("/workspace/projects")).json() as { id: string; workspaceRoot: string }[];
    expect(projects.find((p) => p.id === id)!.workspaceRoot).toBe(drive);
    const repairs = (await getJson("/workspace/projects/repairs")).json() as { project_id: string }[];
    expect(repairs.find((x) => x.project_id === id)).toBeUndefined();
    const ev = await h.db.query("select 1 from events where body->>'type' = 'project.updated' and body->>'subject' = $1", [id]);
    expect(ev.rowCount).toBeGreaterThan(0);
  });

  it("a project that shares a repository with a higher-lane project needs a passkey to start or move onto it", async () => {
    const drive = join(scratch, "repos");
    mkdirSync(join(drive, "shared", ".git"), { recursive: true });
    mkdirSync(join(drive, "other", ".git"), { recursive: true });
    const elsewhere = join(home, "projects");
    mkdirSync(join(elsewhere, "shared", ".git"), { recursive: true });
    expect((await saveFolders([drive])).statusCode).toBe(200);
    const press = (name: string, payload: Record<string, unknown>) => post(`/admin/commands/${name}`, { payload });
    const ok = (r: { statusCode: number; body: string }) => expect(r.statusCode, r.body).toBeLessThan(300);
    // Raising the lane is a press: the restricted project sits on drive/shared.
    const secret = await press("project.workspace-create", { name: "Secret", repo: "shared", workspaceRoot: drive, lane: "restricted" });
    ok(secret);
    // A second, internal project on the same repository is the lane lowered by another route.
    const refused = await press("project.workspace-create", { name: "Copy", repo: "shared", workspaceRoot: drive });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().code).toBe("signature-required");
    ok(await signed("project.workspace-create", { name: "Copy signed", repo: "shared", workspaceRoot: drive }));
    // A different repository, or a restricted copy, is a press.
    ok(await press("project.workspace-create", { name: "Other", repo: "other", workspaceRoot: drive }));
    ok(await press("project.workspace-create", { name: "Secret copy", repo: "shared", workspaceRoot: drive, lane: "restricted" }));
    // Moving a project onto it: by repo (workspace-update) ...
    const mover = (await press("project.workspace-create", { name: "Mover", repo: "other", workspaceRoot: drive })).json().id as string;
    const update = await press("project.workspace-update", { project_id: mover, patch: { repo: "shared" } });
    expect(update.statusCode).toBe(403);
    ok(await signed("project.workspace-update", { project_id: mover, patch: { repo: "shared" } }));
    // ... and by repoint, from another folder that holds a same-named repository.
    const far = (await press("project.workspace-create", { name: "Far", repo: "shared", workspaceRoot: elsewhere })).json().id as string;
    const repoint = await press("project.repoint", { project_id: far, workspace_root: drive });
    expect(repoint.statusCode).toBe(403);
    expect(repoint.json().code).toBe("signature-required");
    ok(await signed("project.repoint", { project_id: far, workspace_root: drive }));
  });

  it("repairs a GitHub owner/name project by its folder name", async () => {
    const drive = join(scratch, "repos");
    mkdirSync(join(drive, "Control-Rod", ".git"), { recursive: true });
    expect((await saveFolders([drive])).statusCode).toBe(200);
    mkdirSync(join(home, "projects"), { recursive: true });
    const id = await projectWith("FlyFission/Control-Rod", join(home, "projects"));

    const list = (await getJson("/workspace/projects/repairs")).json() as { project_id: string; repo: string; missing_path: string; suggested_path?: string }[];
    expect(list.find((x) => x.project_id === id)).toMatchObject({ repo: "Control-Rod", missing_path: join(home, "projects", "Control-Rod"), suggested_path: join(drive, "Control-Rod") });
    const ok = await signed("project.repoint", { project_id: id, workspace_root: drive });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(((await getJson("/workspace/projects/repairs")).json() as { project_id: string }[]).find((x) => x.project_id === id)).toBeUndefined();
  });
});
