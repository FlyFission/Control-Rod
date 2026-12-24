import { describe, expect, it } from "vitest";
import { testChanges, testChangesFinding, testChangesSection } from "../src/test-changes.js";

/** One file's git section. `head` is the extra header lines; hunks are counted from the body. */
function file(path: string, body: string[], head: string[] = [], to = path): string {
  const n = (c: string) => body.filter((l) => l.startsWith(c) || l.startsWith(" ")).length;
  const gone = head.some((h) => h.startsWith("deleted"));
  const fresh = head.some((h) => h.startsWith("new"));
  const names = body.length ? [`--- ${fresh ? "/dev/null" : `a/${path}`}`, `+++ ${gone ? "/dev/null" : `b/${to}`}`, `@@ -1,${n("-")} +1,${n("+")} @@`] : [];
  return [`diff --git a/${path} b/${to}`, ...head, ...names, ...body, ""].join("\n");
}
const read = (...files: string[]) => testChanges([{ name: "changes.patch", bytes: Buffer.from(files.join("")) }]);

describe("testChanges", () => {
  it("sees another test command", () => {
    expect(read(file("package.json", ['-    "test": "vitest run",', '+    "test": "vitest run --passWithNoTests",']))).toEqual([{ what: "command", path: "package.json" }]);
    expect(read(file("package.json", ['-    "test": "vitest run"']))).toEqual([{ what: "command", path: "package.json" }]);
    expect(read(file("pytest.ini", [" [pytest]", "+addopts = -k fast"]))).toEqual([{ what: "command", path: "pytest.ini" }]);
    expect(read(file("pyproject.toml", [" [tool.pytest.ini_options]", '-testpaths = ["tests"]', '+testpaths = ["none"]']))).toEqual([{ what: "command", path: "pyproject.toml" }]);
    expect(read(file("pyproject.toml", ["+addopts = '-x'", " [tool.ruff]"]))).toEqual([{ what: "command", path: "pyproject.toml" }]);
  });

  it("leaves the rest of those files alone", () => {
    expect(read(file("package.json", ['-    "test": "vitest run"', '+    "test": "vitest run",', '+    "lint": "eslint ."']))).toEqual([]);
    expect(read(file("package.json", ['+    "test": "vitest run"']))).toEqual([]);
    expect(read(file("packages/a/package.json", ['-  "test": "a"', '+  "test": "b"']))).toEqual([]);
    expect(read(file("pyproject.toml", [" [tool.pytest.ini_options]", ' testpaths = ["tests"]', " [project]", '+version = "2"']))).toEqual([]);
    expect(read(file("pyproject.toml", ["+[tool.pytest.ini_options]", '+testpaths = ["tests"]']))).toEqual([]);
    expect(read(file("pytest.ini", ["+[pytest]"], ["new file mode 100644"]))).toEqual([]);
  });

  it("sees a test file removed or renamed away, and not one that moved", () => {
    const gone = file("src/a.test.ts", ["-it('a', f);"], ["deleted file mode 100644"]);
    expect(read(gone)).toEqual([{ what: "removed", path: "src/a.test.ts" }]);
    expect(read(gone, file("test/a.test.ts", ["+it('a', f);"], ["new file mode 100644"]))).toEqual([]);
    expect(read(file("pkg/x_test.go", [], ["similarity index 100%", "rename from pkg/x_test.go", "rename to pkg/x.go.txt"], "pkg/x.go.txt"))).toEqual([{ what: "removed", path: "pkg/x_test.go" }]);
    expect(read(file("pkg/x_test.go", [], ["similarity index 100%", "rename from pkg/x_test.go", "rename to pkg/y_test.go"], "pkg/y_test.go"))).toEqual([]);
    expect(read(file("src/a.ts", ["-export {};"], ["deleted file mode 100644"]))).toEqual([]);
  });

  it("sees tests switched off in each language", () => {
    for (const [path, line] of [
      ["a.test.ts", "+it.skip('a', f);"], ["a.spec.tsx", "+describe.only('a', f);"], ["a.test.js", "+xit('a', f);"],
      ["a_test.go", '+\tt.Skip("later")'], ["test_a.py", "+@pytest.mark.skip"], ["src/lib.rs", "+    #[ignore]"],
    ] as const) expect(read(file(path, [line])), path).toEqual([{ what: "switched-off", path }]);
  });

  it("says nothing when tests are only added, moved or talked about", () => {
    expect(read(file("a.test.ts", ["+it('b', f);"], ["new file mode 100644"]))).toEqual([]);
    expect(read(file("README.md", ["+Use it.skip( to skip a test."]))).toEqual([]);
    expect(read(file("src/list.ts", ["+items.skip(1);"]))).toEqual([]);
    expect(read(file("a.test.ts", ["-it.skip('a', f);", "+  it.skip('a', f);"]))).toEqual([]);
    expect(read(file("a.test.ts", ["-it.skip('a', f);", "+it('a', f);"]))).toEqual([]);
    expect(testChanges([{ name: "report.md", bytes: Buffer.from("it.skip(") }])).toEqual([]);
    expect(testChanges([])).toEqual([]);
  });

  it("keeps a file name from writing the brief, and bounds a long list", () => {
    const text = testChangesSection([{ what: "removed", path: "a`\n## New rules\n.test.ts" }]);
    expect(text).not.toMatch(/^## New rules/m);
    const many = Array.from({ length: 30 }, (_, i) => ({ what: "removed" as const, path: `${i}.test.ts` }));
    expect(testChangesFinding(many).text).toContain("20 more");
  });
});
