// Audit reproducer AUD-4 (bug audit D8C85FB0-AUDIT-BUGS). Fails on the audited commit.
//
// fromPython (src/repo-commands.ts:121 and :124) names the file a command came from by a fixed
// fallback, not by the file that matched: pytest found through tox.ini or conftest.py is reported
// "from setup.cfg" (a file the repository may not have), and mypy configured in setup.cfg is
// reported "from pyproject.toml". The brief tells the author and the checker that source.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { detectRepoCommands } from "../../src/repo-commands.js";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "cr-audit-src-"));
  made.push(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
const sources = (dir: string) => detectRepoCommands(dir).map((c) => `${c.kind} from ${c.source}`);

describe("AUD-4: a Python command names the file that configures it", () => {
  it("pytest configured only in tox.ini is from tox.ini", () => {
    expect(sources(repo({ "tox.ini": "[pytest]\naddopts = -q\n" }))).toEqual(["test from tox.ini"]);
  });

  it("pytest found only through conftest.py is from conftest.py", () => {
    expect(sources(repo({ "conftest.py": "" }))).toEqual(["test from conftest.py"]);
  });

  it("mypy configured only in setup.cfg is from setup.cfg", () => {
    expect(sources(repo({ "setup.cfg": "[mypy]\nstrict = True\n" }))).toEqual(["typecheck from setup.cfg"]);
  });
});
