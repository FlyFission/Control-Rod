import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cloneGithubRepo, githubRepoChoices } from "../src/github-clone.js";
import { clearRepoFolders } from "../src/repo-folders.js";
import { Refusal } from "../src/refusal.js";

/** Picking a GitHub repository that is not on this computer copies it into the first Repo folder. */
let home: string;
const saved = new Map<string, string | undefined>();

function fakeRepo(dir: string, origin: string) {
  mkdirSync(dir, { recursive: true });
  const g = (...a: string[]) => execFileSync("git", ["-C", dir, ...a], { stdio: "pipe" });
  g("init", "-q", "-b", "main");
  g("remote", "add", "origin", origin);
}
const cloneAs = (origin?: string) => async (o: string, d: string) => fakeRepo(d, origin ?? `https://github.com/${o}.git`);

beforeEach(() => {
  for (const k of ["HOME", "CONTROLROD_HOME", "CONTROLROD_WORKSPACE_ROOT"]) saved.set(k, process.env[k]);
  home = realpathSync(mkdtempSync(join(tmpdir(), "cr-clone-home-")));
  process.env.HOME = home;
  process.env.CONTROLROD_HOME = join(home, ".controlrod");
  delete process.env.CONTROLROD_WORKSPACE_ROOT;
  clearRepoFolders();
});
afterEach(() => {
  for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(home, { recursive: true, force: true });
  clearRepoFolders();
});

async function refusal(p: Promise<unknown>): Promise<Refusal> {
  const e = await p.then(() => null, (x: unknown) => x);
  expect(e).toBeInstanceOf(Refusal);
  return e as Refusal;
}

describe("cloneGithubRepo", () => {
  it("copies the repository into the default folder, making the folder when it is missing", async () => {
    let calls = 0;
    const made = await cloneGithubRepo({ github: "acme/widgets" }, { clone: async (o, d, r) => { calls++; await cloneAs()(o, d); expect(r).toBe(join(home, "projects")); } });
    expect(calls).toBe(1);
    expect(made.path).toBe(join(home, "projects", "widgets"));
    expect(made.name).toBe("widgets");
  });

  it("uses a folder that already is the repository, without cloning again", async () => {
    fakeRepo(join(home, "projects", "widgets"), "git@github.com:Acme/Widgets.git");
    const made = await cloneGithubRepo({ github: "acme/widgets.git" }, { clone: async () => { throw new Error("must not clone"); } });
    expect(made.path).toBe(join(home, "projects", "widgets"));
  });

  it("refuses a folder of the same name that is another repository or not one at all", async () => {
    fakeRepo(join(home, "projects", "widgets"), "https://github.com/someone-else/widgets.git");
    expect((await refusal(cloneGithubRepo({ github: "acme/widgets" }, { clone: cloneAs() }))).code).toBe("workspace-exists");
    mkdirSync(join(home, "projects", "notes"));
    writeFileSync(join(home, "projects", "notes", "todo.txt"), "mine\n");
    expect((await refusal(cloneGithubRepo({ github: "acme/notes" }, { clone: cloneAs() }))).code).toBe("workspace-exists");
    expect(existsSync(join(home, "projects", "notes", "todo.txt"))).toBe(true);
  });

  it("removes a half-made clone and says how to fix a signed-out GitHub CLI", async () => {
    const r = await refusal(cloneGithubRepo({ github: "acme/widgets" }, {
      clone: async (_o, d) => { mkdirSync(d); throw Object.assign(new Error("failed"), { stderr: "To get started with GitHub CLI, please run:  gh auth login" }); },
    }));
    expect(r.code).toBe("clone-failed");
    expect(r.message).toContain("gh auth login");
    expect(existsSync(join(home, "projects", "widgets"))).toBe(false);
    expect(readdirSync(join(home, "projects"))).toEqual([]);
  });

  it("never lets one copy's failure remove another's: copies of one repository take turns", async () => {
    let calls = 0;
    const slow = async (o: string, d: string) => {
      calls += 1;
      if (calls > 1) throw new Error("must not clone twice");
      await new Promise((r) => setTimeout(r, 30));
      fakeRepo(d, `https://github.com/${o}.git`);
    };
    const [a, b] = await Promise.all([cloneGithubRepo({ github: "acme/widgets" }, { clone: slow }), cloneGithubRepo({ github: "acme/widgets" }, { clone: slow })]);
    expect(a.path).toBe(b.path);
    expect(calls).toBe(1);
    expect(existsSync(join(a.path, ".git"))).toBe(true);
    expect(readdirSync(join(home, "projects"))).toEqual(["widgets"]);
  });

  it("refuses a clone whose origin is not the repository asked for", async () => {
    expect((await refusal(cloneGithubRepo({ github: "acme/widgets" }, { clone: cloneAs("https://github.com/evil/widgets.git") }))).code).toBe("repo-identity-mismatch");
  });

  it("refuses names that are not owner/name", async () => {
    for (const github of [undefined, "", "widgets", "acme/../x", "acme/.hidden", "../widgets", "a/b/c"]) {
      expect((await refusal(cloneGithubRepo({ github }, { clone: cloneAs() }))).code).toBe("invalid-repo");
    }
  });
});

describe("githubRepoChoices", () => {
  const repo = (n: string) => ({ name_with_owner: n, default_branch: "main", is_private: true, url: `https://github.com/${n}`, updated_at: "2026-12-01T00:00:00Z" });

  it("leaves out repositories a Repo folder already holds a folder for, whatever the case", async () => {
    mkdirSync(join(home, "projects", "Widgets"), { recursive: true });
    const got = await githubRepoChoices(async () => ({ repos: [repo("acme/widgets"), repo("acme/gears")], error: null }));
    expect(got.repos.map((r) => r.name_with_owner)).toEqual(["acme/gears"]);
    expect(got.folder).toBe(join(home, "projects"));
  });

  it("passes on why GitHub could not be asked, with no repositories", async () => {
    const got = await githubRepoChoices(async () => ({ repos: [], error: "GitHub couldn't be reached." }));
    expect(got).toEqual({ repos: [], error: "GitHub couldn't be reached." });
  });
});
