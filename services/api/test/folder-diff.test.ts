import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { folderDiff } from "../src/folder-diff.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();

describe("a card folder's changes", () => {
  it("leaves out a submodule filled during the run and never uses its settings", async () => {
    const top = realpathSync(mkdtempSync(join(tmpdir(), "cr-folder-diff-test-")));
    dirs.push(top);
    const root = join(top, "repo");
    mkdirSync(root);
    git(root, "init", "-q", "-b", "main");
    writeFileSync(join(root, "f.txt"), "before\n");
    git(root, "add", "f.txt");
    git(root, "commit", "-q", "-m", "one");
    git(root, "update-index", "--add", "--cacheinfo", `160000,${git(root, "rev-parse", "HEAD")},vendor/l[i]b`);
    // Ignored as well: a tracked submodule can sit in a folder .gitignore names.
    writeFileSync(join(root, ".gitignore"), "vendor/\n");
    git(root, "add", ".gitignore");
    git(root, "commit", "-q", "-m", "submodule");
    const card = join(top, "card");
    git(root, "worktree", "add", "-q", "-b", "card", card);
    const gitDir = git(card, "rev-parse", "--absolute-git-dir");
    const base = git(card, "rev-parse", "HEAD");

    const marker = join(top, "ran");
    const sub = join(card, "vendor", "l[i]b");
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, "g.txt"), "one\n");
    writeFileSync(join(sub, ".gitattributes"), "* filter=x\n");
    git(sub, "init", "-q");
    git(sub, "add", ".");
    git(sub, "commit", "-q", "-m", "sub");
    git(sub, "config", "filter.x.clean", `sh -c 'touch ${marker}; cat'`);
    writeFileSync(join(sub, "g.txt"), "two\n");
    writeFileSync(join(card, "f.txt"), "after\n");

    const diff = await folderDiff(card, gitDir, base, "R-1", true);
    expect(diff.files.map((f) => f.path)).toEqual(["f.txt"]);
    expect(diff.text).toContain("+after");
    expect(existsSync(marker)).toBe(false);
  });
});
