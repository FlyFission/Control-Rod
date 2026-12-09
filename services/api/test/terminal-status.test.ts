import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { gitStatus, parseGitStatus, resumeActions, runActions } from "../src/terminal-status.js";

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
    expect(await gitStatus(dir)).toMatchObject({ branch: "topic", changed: 1 });
    expect(await gitStatus(mkdtempSync(join(tmpdir(), "cr-nogit-")))).toBeNull();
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

  it("offers the repository's own check commands", () => {
    const dir = mkdtempSync(join(tmpdir(), "cr-run-"));
    mkdirSync(join(dir, "x"));
    writeFileSync(join(dir, "go.mod"), "module x\n");
    expect(runActions(dir).map((a) => a.command)).toEqual(["go test ./...", "go vet ./...", "go build ./..."]);
    expect(runActions(join(dir, "missing"))).toEqual([]);
  });
});
