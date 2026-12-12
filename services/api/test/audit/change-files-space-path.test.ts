// Audit reproducer AUD-2 (bug audit D8C85FB0-AUDIT-BUGS). Fails on the audited commit.
//
// patchFiles (src/change-files.ts:99-104) splits an unquoted `diff --git a/P b/P` header at the
// first " b/" it finds. Git does not quote a path for containing a space, so a file such as
// "docs/a b/c.md" yields two files that do not exist ("docs/a" and "c.md b/docs/a b/c.md") beside
// the real one. touchedFiles, changedRepoFiles and changePatches all build on this list.
import { describe, expect, it } from "vitest";
import { changePatches, changedRepoFiles, patchFiles } from "../../src/change-files.js";

const PATH = "docs/a b/c.md";
const patch = (to: string) =>
  `diff --git a/${PATH} b/${PATH}\nindex 1111111..2222222 100644\n--- a/${PATH}\n+++ b/${PATH}\n@@ -1 +1 @@\n-old\n+${to}\n`;

describe("AUD-2: a path holding \" b/\" is read as one file", () => {
  it("patchFiles lists only the file the patch changes", () => {
    expect(patchFiles(patch("new"))).toEqual([PATH]);
  });

  it("changedRepoFiles names only that file between two rounds", () => {
    const out = (text: string) => [{ name: "changes.patch", bytes: Buffer.from(text) }];
    expect(changedRepoFiles(out(patch("one")), out(patch("two")))).toEqual([PATH]);
  });

  it("two patches touching different files are not refused as overlapping", () => {
    const other = "diff --git a/docs/a b/docs/a\n--- a/docs/a\n+++ b/docs/a\n@@ -1 +1 @@\n-x\n+y\n";
    const outputs = [{ name: "fix.patch", text: patch("new") }, { name: "more.patch", text: other }];
    const picked = changePatches(outputs, (o) => patchFiles(o.text));
    expect("use" in picked).toBe(true);
  });
});
