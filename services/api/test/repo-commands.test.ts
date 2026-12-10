import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { detectRepoCommands, repoCommandsSection } from "../src/repo-commands.js";

function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "cr-cmds-"));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
const cmds = (dir: string) => detectRepoCommands(dir).map((c) => `${c.kind}: ${c.command}`);

describe("repository commands", () => {
  it("reads a Node project's scripts with the package manager its lockfile names", () => {
    const dir = repo({
      "package.json": JSON.stringify({ scripts: { test: "vitest run", lint: "eslint .", typecheck: "tsc --noEmit", build: "vite build", dev: "vite" } }),
      "pnpm-lock.yaml": "",
    });
    expect(cmds(dir)).toEqual(["test: pnpm test", "lint: pnpm lint", "typecheck: pnpm typecheck", "build: pnpm build"]);
    expect(cmds(repo({ "package.json": JSON.stringify({ scripts: { test: "jest", build: "tsc" } }) }))).toEqual(["test: npm test", "build: npm run build"]);
    expect(cmds(repo({ "package.json": JSON.stringify({ scripts: { lint: "x" } }), "yarn.lock": "" }))).toEqual(["lint: yarn lint"]);
  });

  it("skips npm's placeholder test script and a package.json it cannot read", () => {
    expect(cmds(repo({ "package.json": JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }) }))).toEqual([]);
    expect(cmds(repo({ "package.json": "{ not json" }))).toEqual([]);
  });

  it("gives Go and Rust their standard commands, with Makefile targets first", () => {
    expect(cmds(repo({ "go.mod": "module x\n" }))).toEqual(["test: go test ./...", "lint: go vet ./...", "build: go build ./..."]);
    expect(cmds(repo({ "Cargo.toml": "[package]\n" }))).toEqual(["test: cargo test", "lint: cargo clippy", "build: cargo build"]);
    expect(cmds(repo({ "go.mod": "module x\n", Makefile: "VAR := 1\ntest: build\n\tgo test -race ./...\nbuild:\n\tgo build\n" }))).toEqual([
      "test: make test",
      "lint: go vet ./...",
      "build: make build",
    ]);
  });

  it("finds pytest, ruff and mypy only when the project configures them", () => {
    expect(cmds(repo({ "pyproject.toml": "[tool.pytest.ini_options]\n[tool.ruff]\n[tool.mypy]\n" }))).toEqual([
      "test: python -m pytest",
      "lint: ruff check .",
      "typecheck: mypy .",
    ]);
    expect(cmds(repo({ "pyproject.toml": "[project]\nname='x'\n" }))).toEqual([]);
  });

  it("finds nothing in a folder that is missing, empty or not a project", () => {
    expect(detectRepoCommands("")).toEqual([]);
    expect(detectRepoCommands("/no/such/folder")).toEqual([]);
    const dir = repo({ "README.md": "hi" });
    mkdirSync(join(dir, "package.json"));
    expect(detectRepoCommands(dir)).toEqual([]);
  });

  it("detects pytest from every supported Python signal", () => {
    // pyproject.toml: pytest listed as a dependency (AC1)
    expect(cmds(repo({ "pyproject.toml": '[project]\ndependencies = ["pytest>=7"]\n' }))).toEqual(["test: python -m pytest"]);
    // pytest.ini alone (AC2)
    expect(cmds(repo({ "pytest.ini": "[pytest]\n" }))).toEqual(["test: python -m pytest"]);
    // setup.cfg [tool:pytest] alone (AC2)
    expect(cmds(repo({ "setup.cfg": "[tool:pytest]\naddopts = '-v'\n" }))).toEqual(["test: python -m pytest"]);
    // tox.ini [pytest] alone (AC2)
    expect(cmds(repo({ "tox.ini": "[pytest]\ntestpaths = tests\n" }))).toEqual(["test: python -m pytest"]);
    // conftest.py alone (AC2)
    expect(cmds(repo({ "conftest.py": "# fixtures\n" }))).toEqual(["test: python -m pytest"]);
  });

  it("does not invent a pytest command for a pyproject.toml with no pytest signal", () => {
    expect(cmds(repo({ "pyproject.toml": '[project]\nname = "demo"\n' }))).toEqual([]);
  });

  it("detects make test only when a Makefile defines a test target", () => {
    expect(cmds(repo({ Makefile: "test:\n\t./run-tests.sh\n" }))).toEqual(["test: make test"]);
    // No test target → no make test command (AC4)
    expect(cmds(repo({ Makefile: "build:\n\tgo build\n" }))).toEqual(["build: make build"]);
  });

  it("Makefile parsing ignores comments, assignments, recipe lines and prerequisites, and handles multi-target rules and .PHONY", () => {
    // Commented-out target is not detected (AC5)
    expect(cmds(repo({ Makefile: "# test:\nbuild:\n\tgo build\n" }))).toEqual(["build: make build"]);
    // Variable assignment := is not a target (AC5)
    expect(cmds(repo({ Makefile: "TEST := ./run-tests.sh\nbuild:\n\tgo build\n" }))).toEqual(["build: make build"]);
    // Recipe line (tab-indented) is not a target (AC5)
    expect(cmds(repo({ Makefile: "build:\n\ttest -f bin/app\n" }))).toEqual(["build: make build"]);
    // Multiple targets on one line: both are detected (AC5)
    expect(cmds(repo({ Makefile: "test lint:\n\trun-all\n" }))).toEqual(["test: make test", "lint: make lint"]);
    // A target declared in .PHONY and given a rule is found by its rule (AC5)
    expect(cmds(repo({ Makefile: ".PHONY: test\ntest:\n\tpytest\n" }))).toEqual(["test: make test"]);
    // A name only listed in .PHONY, or only a prerequisite, has no recipe: no make test command (AC5)
    expect(cmds(repo({ Makefile: ".PHONY: test\nall: test\n" }))).toEqual([]);
  });

  it("Makefile test target is preferred over Python pytest when both are present", () => {
    // AC6: Makefile wins because it comes first in the detection order
    const dir = repo({ Makefile: "test:\n\tpytest\n", "pyproject.toml": "[tool.pytest.ini_options]\n" });
    expect(cmds(dir)).toEqual(["test: make test"]);
  });

  it("tells the author to run them and the checker what passing means", () => {
    const list = detectRepoCommands(repo({ "go.mod": "module x\n" }));
    const author = repoCommandsSection(list, "author");
    expect(author).toContain("## Check your work before you finish");
    expect(author).toContain("- Tests: `go test ./...` (from go.mod)");
    expect(repoCommandsSection(list, "pre-check")).toContain("a failure is a finding");
    expect(repoCommandsSection([], "author")).toBe("");
  });
});
