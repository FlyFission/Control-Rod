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

  it("tells the author to run them and the checker what passing means", () => {
    const list = detectRepoCommands(repo({ "go.mod": "module x\n" }));
    const author = repoCommandsSection(list, "author");
    expect(author).toContain("## Check your work before you finish");
    expect(author).toContain("- Tests: `go test ./...` (from go.mod)");
    expect(repoCommandsSection(list, "pre-check")).toContain("a failure is a finding");
    expect(repoCommandsSection([], "author")).toBe("");
  });
});
