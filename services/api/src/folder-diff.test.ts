import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { folderDiff, parseNumstat } from "./folder-diff.js";

describe("parseNumstat", () => {
  it("reads counts, a binary file and a name with a tab or newline", () => {
    const raw = Buffer.from("3\t1\tsrc/a.ts\0-\t-\tlogo.png\x001\t0\tweird\tname\nx\0", "utf8");
    expect(parseNumstat(raw)).toEqual([
      { path: "src/a.ts", added: 3, removed: 1 },
      { path: "logo.png", added: null, removed: null },
      { path: "weird\tname\nx", added: 1, removed: 0 },
    ]);
  });
});

// The machine may have git-lfs installed: keep its filters out so the pointers stay as written.
const NO_LFS = ["-c", "filter.lfs.process=", "-c", "filter.lfs.clean=cat", "-c", "filter.lfs.smudge=cat", "-c", "filter.lfs.required=false"];

describe("folderDiff", () => {
  it("leaves out a hydrated Git LFS file that still matches its pointer, and shows a changed one", async () => {
    const root = mkdtempSync(join(tmpdir(), "cr-fd-lfs-"));
    try {
      const repo = join(root, "repo");
      const card = join(root, "card");
      const g = (cwd: string, ...args: string[]) =>
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", ...NO_LFS, ...args], { cwd, encoding: "utf8" }).trim();
      execFileSync("git", ["init", "-q", repo]);
      const asset = Buffer.from("big binary asset\n");
      const other = Buffer.from("another asset\n");
      const pointer = (b: Buffer) => `version https://git-lfs.github.com/spec/v1\noid sha256:${createHash("sha256").update(b).digest("hex")}\nsize ${b.length}\n`;
      writeFileSync(join(repo, ".gitattributes"), "*.bin filter=lfs diff=lfs merge=lfs -text\n");
      writeFileSync(join(repo, "a.bin"), pointer(asset));
      writeFileSync(join(repo, "b.bin"), pointer(other));
      g(repo, "add", "-A");
      g(repo, "commit", "-qm", "base");
      const base = g(repo, "rev-parse", "HEAD");
      g(repo, "worktree", "add", "-q", "--detach", card, base);
      g(repo, "config", "core.splitIndex", "true");
      // Hydrate both as git-lfs would, then change the second.
      writeFileSync(join(card, "a.bin"), asset);
      writeFileSync(join(card, "b.bin"), "changed asset\n");
      const gitDir = g(card, "rev-parse", "--absolute-git-dir");
      const d = await folderDiff(card, gitDir, base, "R-1", false);
      expect(d.files.map((f) => f.path)).toEqual(["b.bin"]);
      // A split index in the repository's settings must not leave shared index files behind.
      expect(readdirSync(join(repo, ".git")).filter((f) => f.startsWith("sharedindex."))).toEqual([]);
      expect(readdirSync(gitDir).filter((f) => f.startsWith("sharedindex."))).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
