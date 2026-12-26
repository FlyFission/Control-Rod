import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { publishCheckout } from "../src/repo-publish.js";
import { commitTrailers, prBody, ranAs, writerSentence } from "../src/work-contracts.js";
import { type TestRun, testsLine } from "../src/work/tests-summary.js";
import { patchStats } from "../src/change-files.js";

/** Accepted work goes out as a draft pull request (change record pr-on-accept). */
const g = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

let root: string;
let worktree: string;
let bare: string;
let base: string;
let saved: Record<string, string | undefined>;
let ghLog: string;

beforeEach(() => {
  saved = { PATH: process.env.PATH, HOME: process.env.HOME, CONTROLROD_WORKSPACE_ROOT: process.env.CONTROLROD_WORKSPACE_ROOT };
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "controlrod-publish-")));
  root = join(tmp, "Code");
  mkdirSync(root);
  process.env.HOME = tmp;
  process.env.CONTROLROD_WORKSPACE_ROOT = root;
  bare = join(tmp, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  const main = join(root, "app");
  mkdirSync(main);
  g(main, "init", "-q", "-b", "main");
  g(main, "config", "user.email", "test@example.com");
  g(main, "config", "user.name", "Test");
  writeFileSync(join(main, "README.md"), "# app\n");
  g(main, "add", "README.md");
  g(main, "commit", "-q", "-m", "initial");
  base = g(main, "rev-parse", "HEAD");
  worktree = join(root, "app-card");
  g(main, "worktree", "add", "-q", "-b", "cr/card", worktree);
  // A gh that records its arguments and prints a pull request link.
  const bin = join(tmp, "bin");
  mkdirSync(bin);
  ghLog = join(tmp, "gh.log");
  writeFileSync(join(bin, "gh"), `#!/bin/sh\necho "GH_HOST=$GH_HOST" >> "${ghLog}"\nprintf '%s\\n' "$@" >> "${ghLog}"\nif [ "$1" = "auth" ]; then echo tok-test; exit 0; fi\nif [ "$2" = "list" ]; then cat "${ghLog}.existing" 2>/dev/null || echo "[]"; exit 0; fi\nif [ "$2" = "view" ]; then if [ -f "${ghLog}.view" ]; then cat "${ghLog}.view"; exit 0; fi; oid=$(git --git-dir "${bare}" rev-parse refs/heads/controlrod/WP-1-r0); echo "{\\"headRefOid\\":\\"$oid\\",\\"baseRefName\\":\\"main\\",\\"isDraft\\":true,\\"isCrossRepository\\":false,\\"headRefName\\":\\"controlrod/WP-1-r0\\"}"; exit 0; fi\necho https://github.com/acme/app/pull/7\n`);
  chmodSync(join(bin, "gh"), 0o755);
  process.env.PATH = `${bin}:${saved.PATH ?? ""}`;
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

/** The worktree's changes as the author's patch output, and the inputs the publisher takes. */
function accepted(extra: Partial<Parameters<typeof publishCheckout>[0]> = {}) {
  const patch = Buffer.from(execFileSync("git", ["diff", "--binary", "HEAD"], { cwd: worktree }));
  return {
    repo: "acme/app", root, path: worktree, boundHead: base, finalHead: g(worktree, "rev-parse", "HEAD"), patch,
    publishBranch: "controlrod/WP-1-r0", title: "Add x", body: "Because", acceptedAt: "2026-11-25T03:00:00Z", stillAllowed: async () => true, ...extra,
  };
}
const onGitHub = { pushUrl: "", onBase: async () => true, defaultBranch: "main" };
const t = () => ({ ...onGitHub, pushUrl: bare });
const pushed = (ref = "controlrod/WP-1-r0") => execFileSync("git", ["--git-dir", bare, "ls-tree", "-r", "--name-only", ref], { encoding: "utf8" });
const remoteBranches = () => execFileSync("git", ["--git-dir", bare, "branch", "--list"], { encoding: "utf8" });

describe("publishCheckout", () => {
  it("pushes exactly the accepted patch to a branch of its own and opens a draft against the default branch", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    const input = accepted();
    // Edits made after the check never go out.
    writeFileSync(join(worktree, "late.ts"), "export const late = 1;\n");
    const saved = process.env.GH_TOKEN;
    process.env.GH_TOKEN = "";
    const r = await publishCheckout(input, t()).finally(() => { if (saved === undefined) delete process.env.GH_TOKEN; else process.env.GH_TOKEN = saved; });
    expect(r).toMatchObject({ opened: true, url: "https://github.com/acme/app/pull/7", branch: "controlrod/WP-1-r0", reused: false });
    expect(pushed()).not.toContain("late.ts");
    expect(execFileSync("git", ["--git-dir", bare, "show", "controlrod/WP-1-r0:README.md"], { encoding: "utf8" })).toContain("changed");
    expect(remoteBranches()).not.toContain("cr/card");
    const log = readFileSync(ghLog, "utf8");
    expect(log).toContain("GH_HOST=github.com");
    // The push's git runs with an empty home, so the sign-in is read with the person's own environment first.
    expect(log).toContain("auth\ntoken\n--hostname\ngithub.com\n");
    expect(log.split("\n")).toEqual(expect.arrayContaining(["create", "--repo", "github.com/acme/app", "--head", "controlrod/WP-1-r0", "--base", "main", "--draft"]));
  });

  it("rebuilds the same commit on a retry and finds the pull request it already opened", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    const input = accepted();
    const first = await publishCheckout(input, t());
    expect(first.opened).toBe(true);
    await new Promise((r) => setTimeout(r, 1100));
    writeFileSync(`${ghLog}.existing`, JSON.stringify([{ url: "https://github.com/acme/app/pull/7", headRefOid: (first as { head: string }).head, isDraft: true, isCrossRepository: false, headRefName: "controlrod/WP-1-r0", headRepositoryOwner: { login: "acme" } }]));
    expect(await publishCheckout(input, t())).toMatchObject({ opened: true, reused: true, url: "https://github.com/acme/app/pull/7" });
    expect(readFileSync(ghLog, "utf8").split("\n").filter((l) => l === "create")).toHaveLength(1);
  });

  it("never adopts a pull request from a fork or one that is no longer a draft", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    const first = await publishCheckout(accepted(), t());
    const head = (first as { head: string }).head;
    writeFileSync(`${ghLog}.existing`, JSON.stringify([
      { url: "https://github.com/acme/app/pull/3", headRefOid: head, isDraft: true, isCrossRepository: true, headRefName: "controlrod/WP-1-r0", headRepositoryOwner: { login: "mallory" } },
      { url: "https://github.com/acme/app/pull/4", headRefOid: head, isDraft: false, isCrossRepository: false, headRefName: "controlrod/WP-1-r0", headRepositoryOwner: { login: "acme" } },
    ]));
    expect(await publishCheckout(accepted(), t())).toMatchObject({ opened: true, url: "https://github.com/acme/app/pull/7" });
    expect(readFileSync(ghLog, "utf8").split("\n").filter((l) => l === "create")).toHaveLength(2);
  });

  it("builds the same commit whoever the local git user is", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    const input = accepted();
    const first = await publishCheckout(input, t());
    g(worktree, "config", "user.name", "Someone Else");
    expect(await publishCheckout(input, t())).toMatchObject({ opened: true, head: (first as { head: string }).head });
  });

  it("never records a pull request whose head, base or draft state is not exactly what was accepted", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    writeFileSync(`${ghLog}.view`, JSON.stringify({ headRefOid: "0".repeat(40), baseRefName: "main", isDraft: true, isCrossRepository: false, headRefName: "controlrod/WP-1-r0" }));
    expect(await publishCheckout(accepted(), t())).toMatchObject({ opened: false, detail: expect.stringMatching(/does not hold exactly the accepted commit/) });
  });

  it("opens no pull request when the base moved during the push", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    let calls = 0;
    const r = await publishCheckout(accepted(), { ...t(), onBase: async () => ++calls === 1 });
    expect(r).toMatchObject({ opened: false, detail: expect.stringMatching(/default branch changed/) });
    expect(existsSync(ghLog) ? readFileSync(ghLog, "utf8") : "").not.toContain("create");
  });

  it("never sends a run folder spelled in another case", async () => {
    mkdirSync(join(worktree, ".ControlRod-Run-3"));
    writeFileSync(join(worktree, ".ControlRod-Run-3", "log"), "private\n");
    g(worktree, "add", "-f", ".ControlRod-Run-3");
    expect(await publishCheckout(accepted(), t())).toMatchObject({ opened: false, detail: expect.stringMatching(/controlrod-run/) });
    expect(remoteBranches()).toBe("");
  });

  it("opens no pull request once its claim may have run out, even when the branch is already there", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    expect((await publishCheckout(accepted(), t())).opened).toBe(true);
    const before = readFileSync(ghLog, "utf8").split("\n").filter((l) => l === "create").length;
    expect(await publishCheckout(accepted({ deadline: Date.now() - 1 }), t())).toMatchObject({ opened: false, detail: expect.stringMatching(/too long/) });
    expect(readFileSync(ghLog, "utf8").split("\n").filter((l) => l === "create")).toHaveLength(before);
  });

  it("checks the lane before the deadline, so a slow lane read cannot outlast the claim", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    let deadline = Date.now() + 60_000;
    const slow = async () => { deadline = Date.now() - 1; return true; };
    const input = { ...accepted({ stillAllowed: slow }), get deadline() { return deadline; } };
    expect(await publishCheckout(input, t())).toMatchObject({ opened: false, detail: expect.stringMatching(/too long/) });
    expect(remoteBranches()).toBe("");
  });

  it("refuses a branch that already holds other work", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\none\n");
    expect((await publishCheckout(accepted(), t())).opened).toBe(true);
    writeFileSync(join(worktree, "README.md"), "# app\ntwo\n");
    expect(await publishCheckout(accepted(), t())).toMatchObject({ opened: false, reason: "failed", detail: expect.stringMatching(/already exists on GitHub with other work/) });
  });

  it("never sends anything under a run folder", async () => {
    mkdirSync(join(worktree, ".controlrod-run-1"));
    writeFileSync(join(worktree, ".controlrod-run-1", "log"), "private\n");
    g(worktree, "add", "-f", ".controlrod-run-1/log");
    expect(await publishCheckout(accepted(), t())).toMatchObject({ opened: false, detail: expect.stringMatching(/controlrod-run/) });
    expect(remoteBranches()).toBe("");
  });

  it("finds a run folder even when git would quote the path", async () => {
    mkdirSync(join(worktree, ".controlrod-run-2"));
    writeFileSync(join(worktree, ".controlrod-run-2", "a\tb"), "private\n");
    g(worktree, "add", "-f", ".controlrod-run-2");
    expect(await publishCheckout(accepted(), t())).toMatchObject({ opened: false, detail: expect.stringMatching(/controlrod-run/) });
    expect(remoteBranches()).toBe("");
  });

  it("refuses work the author committed past the bound commit, since the check reviewed the patch", async () => {
    writeFileSync(join(worktree, "x.ts"), "1");
    g(worktree, "add", "x.ts");
    g(worktree, "commit", "-q", "-m", "direct");
    expect(await publishCheckout(accepted(), t())).toMatchObject({ opened: false, detail: expect.stringMatching(/author committed/) });
  });

  it("refuses when the starting commit is not on GitHub, so no unreviewed commit rides along", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    expect(await publishCheckout(accepted(), { ...t(), onBase: async () => false })).toMatchObject({ opened: false, detail: expect.stringMatching(/not on main on GitHub/) });
    expect(remoteBranches()).toBe("");
  });

  it("sends nothing once the lane is raised", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    expect(await publishCheckout(accepted({ stillAllowed: async () => false }), t())).toMatchObject({ opened: false, reason: "lane" });
    expect(remoteBranches()).toBe("");
  });

  it("opens nothing when the accepted work changes nothing", async () => {
    expect(await publishCheckout(accepted(), t())).toMatchObject({ opened: false, reason: "no-changes" });
  });

  it("says nothing to publish, not a git error, for a blank patch", async () => {
    for (const patch of [Buffer.from("\n"), Buffer.from("  \n\t"), Buffer.alloc(0)]) {
      const r = await publishCheckout(accepted({ patch }), t());
      expect(r).toMatchObject({ opened: false, reason: "no-changes" });
      expect(JSON.stringify(r)).not.toMatch(/No valid patches/);
    }
    expect(remoteBranches()).toBe("");
  });

  it("opens nothing for a repository that is not on GitHub", async () => {
    expect(await publishCheckout(accepted({ repo: "app" }), t())).toMatchObject({ opened: false, reason: "not-github" });
    g(join(root, "app"), "remote", "add", "origin", "https://gitlab.com/acme/app.git");
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    expect(await publishCheckout(accepted({ repo: "app" }), t())).toMatchObject({ opened: false, reason: "not-github" });
  });

  it("opens the pull request on GitHub for a project bound to a local clone whose origin is there", async () => {
    // Projects made from the Local clones list name the clone ("app"), not owner/name.
    g(join(root, "app"), "remote", "add", "origin", "https://github.com/acme/app.git");
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    const r = await publishCheckout(accepted({ repo: "app" }), t());
    expect(r).toMatchObject({ opened: true, url: "https://github.com/acme/app/pull/7", branch: "controlrod/WP-1-r0" });
    expect(readFileSync(ghLog, "utf8").split("\n")).toEqual(expect.arrayContaining(["create", "--repo", "github.com/acme/app"]));
  });

  it("never reads the checkout's own config, so nothing in it can redirect or widen the push", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    const elsewhere = join(root, "..", "elsewhere.git");
    execFileSync("git", ["init", "-q", "--bare", elsewhere]);
    // Every way a checkout could steer a push: a rewrite, a remote named like the target with
    // another pushurl, tags and submodules on, a hook, a credential helper.
    g(worktree, "config", `url.${elsewhere}.insteadOf`, bare);
    g(worktree, "config", `url.${elsewhere}.pushInsteadOf`, bare);
    g(worktree, "config", `remote.${bare}.url`, bare);
    g(worktree, "config", `remote.${bare}.pushurl`, elsewhere);
    g(worktree, "config", "push.followTags", "true");
    g(worktree, "config", "push.recurseSubmodules", "on-demand");
    g(worktree, "config", "credential.helper", "!echo planted");
    g(worktree, "config", "user.name", "Planted");
    g(worktree, "tag", "planted-tag");
    const r = await publishCheckout(accepted(), t());
    expect(r).toMatchObject({ opened: true });
    expect(remoteBranches()).toContain("controlrod/WP-1-r0");
    expect(execFileSync("git", ["--git-dir", elsewhere, "for-each-ref"], { encoding: "utf8" })).toBe("");
    expect(execFileSync("git", ["--git-dir", bare, "tag", "--list"], { encoding: "utf8" })).toBe("");
    expect(execFileSync("git", ["--git-dir", bare, "log", "-1", "--format=%an", "controlrod/WP-1-r0"], { encoding: "utf8" }).trim()).toBe("Control Rod");
  });

  it("sends nothing once its claim may have run out", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    expect(await publishCheckout(accepted({ deadline: Date.now() - 1 }), t())).toMatchObject({ opened: false, detail: expect.stringMatching(/too long/) });
    expect(remoteBranches()).toBe("");
  });
});

describe("the commit's trailers", () => {
  const digestHex = "a".repeat(64);
  it("name the card, both agents, the check and the signed decision, from records only", () => {
    const text = commitTrailers({
      pkg: { id: "WP-1", revision: 2 },
      author: { runtime: { provider: "claude", model: "claude-sonnet-5-5" } },
      ver: { outcome: "pass", findings: [{ id: "F1" }], independence: { checker_runtime: { provider: "codex", model: "gpt-5" } } },
      decision: { kind: "accept-with-findings", id: "dec_1" },
      subjectDigest: digestHex,
    });
    expect(text).toBe([
      "Control-Rod-Card: WP-1 r2",
      "Control-Rod-Author: claude (claude-sonnet-5-5)",
      "Control-Rod-Check: pass by codex (gpt-5), 1 finding",
      "Control-Rod-Accepted: accept-with-findings, decision dec_1",
      `Control-Rod-Subject: sha256:${digestHex}`,
    ].join("\n"));
  });

  it("keep every value on one line and leave out what is not on record", () => {
    const text = commitTrailers({ pkg: { id: "WP-1\nForged-Trailer: yes" }, author: { runtime: { provider: "any", model: "any" } }, subjectDigest: "not-a-digest" });
    expect(text).toBe("Control-Rod-Card: WP-1 Forged-Trailer: yes r0\nControl-Rod-Check: none on record");
    expect(text.split("\n").every((l) => l.startsWith("Control-Rod-"))).toBe(true);
  });

  it("let a retry reuse the commit an attempt pushed before commits carried trailers", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    const first = await publishCheckout(accepted(), t());
    expect(first).toMatchObject({ opened: true });
    const trailers = commitTrailers({ pkg: { id: "WP-1", revision: 0 } });
    const again = await publishCheckout(accepted({ trailers }), t());
    expect(again).toMatchObject({ opened: true, reused: true, head: (first as { head: string }).head });
  });

  it("name the model the runtime reported, and the agent alone when none is on record", () => {
    const pkg = { id: "WP-1", revision: 0 };
    const author = { runtime: { provider: "claude", model: "default" }, trace: { reported_model: "claude-sonnet-5-5" } };
    const ver = { outcome: "pass", findings: [], independence: { checker_runtime: { provider: "codex", model: "default" } } };
    expect(ranAs(author)).toBe("claude (claude-sonnet-5-5)");
    expect(ranAs({ runtime: { provider: "claude", model: "default" } })).toBe("claude");
    expect(ranAs({ runtime: { provider: "claude", model: "opus" }, trace: {} })).toBe("claude (opus)");
    expect(commitTrailers({ pkg, author, ver })).toContain("Control-Rod-Author: claude (claude-sonnet-5-5)\nControl-Rod-Check: pass by codex, 0 findings");
    expect(commitTrailers({ pkg, author, ver }, true)).toContain("Control-Rod-Author: claude (default)\nControl-Rod-Check: pass by codex (default), 0 findings");
  });

  it("let a retry reuse a commit pushed when they said default", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    const record = { pkg: { id: "WP-1", revision: 0 }, author: { runtime: { provider: "claude", model: "default" }, trace: { reported_model: "claude-sonnet-5-5" } } };
    const first = await publishCheckout(accepted({ trailers: commitTrailers(record, true) }), t());
    expect(first).toMatchObject({ opened: true });
    const again = await publishCheckout(accepted({ trailers: commitTrailers(record), trailersBefore: commitTrailers(record, true) }), t());
    expect(again).toMatchObject({ opened: true, reused: true, head: (first as { head: string }).head });
  });

  it("land on the pushed commit after the accepted line, so git reads them as trailers", async () => {
    writeFileSync(join(worktree, "README.md"), "# app\nchanged\n");
    const trailers = commitTrailers({ pkg: { id: "WP-1", revision: 0 }, decision: { kind: "accept", id: "dec_9" } });
    expect(await publishCheckout(accepted({ trailers }), t())).toMatchObject({ opened: true });
    const read = execFileSync("git", ["--git-dir", bare, "log", "-1", "--format=%(trailers:key=Control-Rod-Card,key=Control-Rod-Accepted,valueonly)", "controlrod/WP-1-r0"], { encoding: "utf8" });
    expect(read.trim().split("\n")).toEqual(["WP-1 r0", "accept, decision dec_9"]);
    expect(execFileSync("git", ["--git-dir", bare, "log", "-1", "--format=%B", "controlrod/WP-1-r0"], { encoding: "utf8" })).toContain("Accepted in Control Rod.\n\nControl-Rod-Card: WP-1 r0");
  });
});

describe("the pull request's description", () => {
  it("names the card, its criteria and who checked it", () => {
    const text = prBody(
      { id: "WP-1", revision: 0, title: "Add x", objective: "Make x exist", acceptance_criteria: ["x is 1"] },
      { outcome: "pass", findings: [], independence: { checker_runtime: { provider: "codex", model: "gpt-5" } } },
    );
    expect(text).toContain("**Add x** (WP-1 r0)");
    expect(text).toContain("- x is 1");
    expect(text).toContain("Blind check: **pass** by codex (gpt-5), 0 findings.");
    expect(prBody({ id: "WP-1" }, undefined, { author: "claude (claude-sonnet-5-5)" })).toContain("## Checked by\n\nNo blind check on record.\n\nTests: none on record.\n\nWritten by claude (claude-sonnet-5-5).");
  });

  it("opens with the writer's sentence, marked as theirs, and says what Control Rod's own test run found", () => {
    const passed: TestRun = { outcome: "passed", command: ["pnpm", "test"], duration_ms: 42_000 };
    const text = prBody({ id: "W" }, undefined, { said: writerSentence("The board loads faster.\n"), tests: testsLine(passed) });
    expect(text.startsWith("## What changed\n\nIn the writer's words: The board loads faster.\n\n")).toBe(true);
    expect(text).toContain("Tests: Tests passed (pnpm test, 42 s). Control Rod ran them after the writer finished.");
    expect(testsLine({ outcome: "failed", command: ["go", "test"], exit_code: 1, duration_ms: 10 })).toMatch(/^Tests failed \(go test/);
    expect(testsLine({ outcome: "not-run", reason: "No test command was found." })).toBe("Tests did not run: No test command was found.");
    expect(prBody({ id: "W" }, undefined)).toMatch(/^## What changed\n\nNo file list on record\./);
    expect(prBody({ id: "W" }, undefined)).toContain("Tests: none on record.");
  });

  it("takes one short plain line from the writer, which can notify, link, close or format nothing", () => {
    expect(writerSentence("")).toBe("");
    expect(writerSentence("\n \n")).toBe("");
    expect(writerSentence("\n  Search\u0007 works.  \nSecond line")).toBe("Search works.");
    expect(writerSentence("Closes #5 and GH-7, thanks @ben, see https://example.com/issues/9 now")).toBe("Closes 5 and 7, thanks ben, see now");
    expect(writerSentence("![x](y) <img src=a> **bold**")).toBe("!\\[x\\](y) \\<img src=a\\> \\*\\*bold\\*\\*");
    const long = writerSentence("word ".repeat(60));
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith("…")).toBe(true);
  });

  it("leads with what changed and why: the files from the patch and the request in the person's words", () => {
    const patch = [
      "diff --git a/src/a.ts b/src/a.ts", "index 1..2 100644", "--- a/src/a.ts", "+++ b/src/a.ts", "@@ -1,2 +1,3 @@", " keep", "-old", "+new", "+more",
      "diff --git a/logo.png b/logo.png", "new file mode 100644", "index 0..1", "Binary files /dev/null and b/logo.png differ",
      "diff --git a/gone.md b/gone.md", "deleted file mode 100644", "--- a/gone.md", "+++ /dev/null", "@@ -1 +0,0 @@", "--- a rule line", "",
    ].join("\n");
    expect(patchStats(patch)).toEqual([
      { path: "src/a.ts", added: 2, removed: 1 },
      { path: "logo.png", added: 0, removed: 0, binary: true },
      { path: "gone.md", added: 0, removed: 1 },
    ]);
    const text = prBody({ id: "WP-1", revision: 0, title: "Add x", objective: "Make x exist" }, undefined, { idea: "Make the board faster\nplease", files: patchStats(patch) });
    expect(text.indexOf("## What changed")).toBe(0);
    expect(text).toContain("3 files:\n\n- `src/a.ts` (+2 −1)\n- `logo.png` (binary)\n- `gone.md` (+0 −1)");
    expect(text).toContain("## Why\n\n> Make the board faster\n> please\n\nMake x exist");
    expect(text).toContain("## Checked by\n\nNo blind check on record.");
    const many = prBody({ id: "W" }, undefined, { files: Array.from({ length: 20 }, (_, i) => ({ path: `f${i}`, added: 1, removed: 0 })) });
    expect(many).toContain("- and 5 more files");
    expect(many).not.toContain("`f15`");
    const found = prBody({ id: "W" }, { outcome: "pass", findings: [1, 2, 3, 4].map((i) => ({ id: `F${i}`, severity: "minor", text: `thing  ${i}\nwrapped` })) });
    expect(found).toContain("- minor: thing 1 wrapped\n- minor: thing 2 wrapped\n- minor: thing 3 wrapped\n- and 1 more on the card");
  });
});

/** Nothing that holds a secret leaves the machine (change record secret-guard). Tokens are built from parts. */
describe("publishCheckout refuses to push secrets", () => {
  const addNew = (name: string, text: string) => {
    mkdirSync(join(worktree, name, ".."), { recursive: true });
    writeFileSync(join(worktree, name), text);
    g(worktree, "add", "-N", name);
  };

  it.each([".env", "api/.env.production", "deploy/id_ed25519", "certs/server.key"])("refuses %s by its name and pushes nothing", async (name) => {
    addNew(name, "harmless\n");
    const r = await publishCheckout(accepted(), t());
    expect(r).toMatchObject({ opened: false, reason: "secret", detail: expect.stringContaining(name) });
    expect(remoteBranches()).toBe("");
  });

  it("lets an example file through", async () => {
    addNew(".env.example", "API_KEY=\n");
    expect(await publishCheckout(accepted(), t())).toMatchObject({ opened: true });
  });

  it("refuses an added line holding a token or a private key, naming the kind and file but never the secret", async () => {
    const token = "ghp_" + "Zx81".repeat(9);
    writeFileSync(join(worktree, "README.md"), `# app\nuse ${token}\n`);
    const r = await publishCheckout(accepted(), t());
    expect(r).toMatchObject({ opened: false, reason: "secret", detail: expect.stringContaining("README.md has a GitHub token") });
    expect((r as { detail: string }).detail).not.toContain(token);
    expect(remoteBranches()).toBe("");
    writeFileSync(join(worktree, "README.md"), "# app\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----\n");
    expect(await publishCheckout(accepted(), t())).toMatchObject({ opened: false, reason: "secret", detail: expect.stringContaining("a private key") });
  });

  it("reads an added line that itself starts with ++, and a file whose name looks like a pathspec", async () => {
    const token = "ghp_" + "Ab90".repeat(9);
    addNew("src/[id].tsx", `++${token}\n`);
    const r = await publishCheckout(accepted(), t());
    expect(r).toMatchObject({ opened: false, reason: "secret", detail: expect.stringContaining("src/[id].tsx has a GitHub token") });
  });

  it("names the right file when several change", async () => {
    const token = "ghp_" + "Cd78".repeat(9);
    addNew("a.md", "fine\n");
    addNew("b.md", `x ${token}\n`);
    addNew("c.md", "fine\n");
    expect(await publishCheckout(accepted(), t())).toMatchObject({ reason: "secret", detail: expect.stringContaining("b.md has") });
  });

  it("reads a file git counts as binary, one NUL byte is enough", async () => {
    const token = "ghp_" + "Bn34".repeat(9);
    mkdirSync(join(worktree, "assets"), { recursive: true });
    writeFileSync(join(worktree, "assets", "blob.bin"), Buffer.concat([Buffer.from([0, 1, 2, 10]), Buffer.from(`k=${token}\n`)]));
    g(worktree, "add", "-N", "assets/blob.bin");
    const r = await publishCheckout(accepted(), t());
    expect(r).toMatchObject({ opened: false, reason: "secret", detail: expect.stringContaining("assets/blob.bin has a GitHub token") });
    expect(remoteBranches()).toBe("");
  });

  it("reads a file that was a link before the change", async () => {
    const main = join(root, "app");
    const token = "ghp_" + "Ln56".repeat(9);
    symlinkSync("README.md", join(main, "config.txt"));
    g(main, "add", "config.txt");
    g(main, "commit", "-q", "-m", "link");
    g(worktree, "reset", "-q", "--hard", g(main, "rev-parse", "HEAD"));
    const head = g(worktree, "rev-parse", "HEAD");
    rmSync(join(worktree, "config.txt"));
    writeFileSync(join(worktree, "config.txt"), `token ${token}\n`);
    const r = await publishCheckout(accepted({ boundHead: head, finalHead: head }), t());
    expect(r).toMatchObject({ opened: false, reason: "secret", detail: expect.stringContaining("config.txt has a GitHub token") });
  });

  it("checks the title that becomes the commit message and the pull request's title", async () => {
    const token = "ghp_" + "Tt78".repeat(9);
    writeFileSync(join(worktree, "README.md"), "# app\nfine\n");
    const r = await publishCheckout(accepted({ title: `Rotate ${token}` }), t());
    expect(r).toMatchObject({ opened: false, reason: "secret", detail: expect.stringContaining("title") });
    expect((r as { detail: string }).detail).not.toContain(token);
  });

  it("refuses this computer's own secret values, such as the GitHub sign-in", async () => {
    const saved = process.env.MY_DEPLOY_TOKEN;
    process.env.MY_DEPLOY_TOKEN = "plainvalue-from-this-machine-77";
    writeFileSync(join(worktree, "README.md"), "# app\nkey plainvalue-from-this-machine-77\n");
    const r = await publishCheckout(accepted(), t()).finally(() => { if (saved === undefined) delete process.env.MY_DEPLOY_TOKEN; else process.env.MY_DEPLOY_TOKEN = saved; });
    expect(r).toMatchObject({ opened: false, reason: "secret", detail: expect.stringContaining("environment") });
  });

  it("lets a change that removes a secret file, or a token that was already there, go out", async () => {
    const main = join(root, "app");
    const token = "ghp_" + "Qw12".repeat(9);
    // Already committed before the card: the change does not add it.
    writeFileSync(join(main, ".env"), "OLD=1\n");
    writeFileSync(join(main, "notes.md"), `old ${token}\n`);
    g(main, "add", ".env", "notes.md");
    g(main, "commit", "-q", "-m", "history");
    g(worktree, "reset", "-q", "--hard", g(main, "rev-parse", "HEAD"));
    const head = g(worktree, "rev-parse", "HEAD");
    g(worktree, "rm", "-q", "--cached", ".env");
    rmSync(join(worktree, ".env"));
    writeFileSync(join(worktree, "notes.md"), `old ${token}\nnew line\n`);
    const r = await publishCheckout(accepted({ boundHead: head, finalHead: head }), t());
    expect(r).toMatchObject({ opened: true });
  });

  describe("update mode: a follow-up fix goes onto the pull request it fixes (change record check-fixup)", () => {
    const prUrl = "https://github.com/acme/app/pull/7";
    const branchAt = (oid: string) => execFileSync("git", ["--git-dir", bare, "update-ref", "refs/heads/controlrod/WP-1-r0", oid]);
    const remoteHead = () => execFileSync("git", ["--git-dir", bare, "rev-parse", "refs/heads/controlrod/WP-1-r0"], { encoding: "utf8" }).trim();
    beforeEach(() => {
      g(join(root, "app"), "push", "-q", bare, "main:refs/heads/controlrod/WP-1-r0");
    });

    it("pushes the fix on top of the head it started from and opens nothing new", async () => {
      writeFileSync(join(worktree, "README.md"), "# app\nfixed\n");
      const r = await publishCheckout(accepted({ update: { prUrl } }), t());
      expect(r).toMatchObject({ opened: true, url: prUrl, branch: "controlrod/WP-1-r0", reused: false });
      expect(remoteHead()).toBe((r as { head: string }).head);
      expect(execFileSync("git", ["--git-dir", bare, "rev-parse", `${(r as { head: string }).head}^`], { encoding: "utf8" }).trim()).toBe(base);
      expect(readFileSync(ghLog, "utf8").split("\n")).not.toContain("create");
    });

    it("pushes nothing when someone moved the branch after the fix started", async () => {
      const main = join(root, "app");
      writeFileSync(join(main, "theirs.md"), "a person's commit\n");
      g(main, "add", "theirs.md");
      g(main, "commit", "-q", "-m", "theirs");
      const theirs = g(main, "rev-parse", "HEAD");
      g(main, "push", "-q", bare, "main:refs/heads/scratch");
      branchAt(theirs);
      writeFileSync(join(worktree, "README.md"), "# app\nfixed\n");
      const r = await publishCheckout(accepted({ update: { prUrl } }), t());
      expect(r).toMatchObject({ opened: false, detail: expect.stringMatching(/moved on GitHub/) });
      expect(remoteHead()).toBe(theirs);
    });

    it("records a retry as done when the fix is already the branch's head", async () => {
      writeFileSync(join(worktree, "README.md"), "# app\nfixed\n");
      const input = accepted({ update: { prUrl } });
      const first = await publishCheckout(input, t());
      expect(await publishCheckout(input, t())).toMatchObject({ opened: true, reused: true, head: (first as { head: string }).head });
    });

    it("pushes nothing when the lane was raised", async () => {
      writeFileSync(join(worktree, "README.md"), "# app\nfixed\n");
      const r = await publishCheckout(accepted({ update: { prUrl }, stillAllowed: async () => false }), t());
      expect(r).toMatchObject({ opened: false, reason: "lane" });
      expect(remoteHead()).toBe(base);
    });
  });
});
