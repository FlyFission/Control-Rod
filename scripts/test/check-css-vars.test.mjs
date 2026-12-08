import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { check, collectDefinitions, collectReferences, stripComments } from "../lib/css-vars.mjs";

function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), "css-vars-"));
  for (const [name, content] of Object.entries(files)) {
    const full = join(dir, name);
    mkdirSync(full.slice(0, full.lastIndexOf("/")), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  const readFileFn = (p) => {
    for (const [name, content] of Object.entries(files)) {
      if (p === join(dir, name)) return content;
    }
    throw new Error(`unexpected path: ${p}`);
  };
  return { dir, readFileFn };
}

test("undefined reference: exits non-zero, names file line and property", () => {
  const { dir, readFileFn } = fixture({
    "tokens.css": ":root { --good: red; }",
    "app.css": ".x { color: var(--undefined-prop); }",
  });
  const { violations } = check(dir, readFileFn);
  assert.equal(violations.length, 1);
  assert.match(violations[0].file, /app\.css$/);
  assert.equal(violations[0].line, 1);
  assert.equal(violations[0].name, "--undefined-prop");
});

test("defined reference: no violations", () => {
  const { dir, readFileFn } = fixture({
    "tokens.css": ":root { --color: red; }",
    "app.css": ".x { color: var(--color); }",
  });
  const { violations } = check(dir, readFileFn);
  assert.equal(violations.length, 0);
});

test("cross-file definition: property declared in one file, used in another, passes", () => {
  const { dir, readFileFn } = fixture({
    "design/tokens.css": ":root { --brand: blue; }",
    "components/button.css": ".btn { background: var(--brand); }",
  });
  const { violations } = check(dir, readFileFn);
  assert.equal(violations.length, 0);
});

test("multiple undefined references in one run are all reported", () => {
  const { dir, readFileFn } = fixture({
    "app.css": [
      ".a { color: var(--missing-a); }",
      ".b { background: var(--missing-b); }",
      ".c { border-color: var(--missing-c); }",
    ].join("\n"),
  });
  const { violations } = check(dir, readFileFn);
  assert.equal(violations.length, 3);
  assert.ok(violations.some((v) => v.name === "--missing-a"));
  assert.ok(violations.some((v) => v.name === "--missing-b"));
  assert.ok(violations.some((v) => v.name === "--missing-c"));
});

test("var() with a fallback value is still reported when property is undefined", () => {
  const { dir, readFileFn } = fixture({
    "app.css": ".x { color: var(--no-such-prop, red); }",
  });
  const { violations } = check(dir, readFileFn);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].name, "--no-such-prop");
});

test("var() nested inside another var() fallback: both undefined refs are reported", () => {
  const { dir, readFileFn } = fixture({
    "app.css": ".x { color: var(--outer, var(--inner)); }",
  });
  const { violations } = check(dir, readFileFn);
  assert.equal(violations.length, 2);
  assert.ok(violations.some((v) => v.name === "--outer"));
  assert.ok(violations.some((v) => v.name === "--inner"));
});

test("var(--x) text inside a CSS comment is ignored", () => {
  const { dir, readFileFn } = fixture({
    "app.css": "/* var(--not-real) */ .x { color: red; }",
  });
  const { violations } = check(dir, readFileFn);
  assert.equal(violations.length, 0);
});

test("a property registered with @property counts as defined", () => {
  const { dir, readFileFn } = fixture({
    "tokens.css": "@property --registered { syntax: '<color>'; inherits: false; initial-value: red; }",
    "app.css": ".x { color: var(--registered); }",
  });
  const { violations } = check(dir, readFileFn);
  assert.equal(violations.length, 0);
});

test("node_modules directory is excluded from scan", () => {
  const { dir, readFileFn: _ } = fixture({
    "tokens.css": ":root { --good: red; }",
    "node_modules/lib/style.css": ".x { color: var(--external-undefined); }",
  });
  const readFileFn = (p) => {
    if (p.includes("node_modules")) throw new Error("should not read node_modules");
    if (p.endsWith("tokens.css")) return ":root { --good: red; }";
    throw new Error(`unexpected: ${p}`);
  };
  const { violations } = check(dir, readFileFn);
  assert.equal(violations.length, 0);
});

test("undefined reference on a specific line number is reported with the correct line", () => {
  const { dir, readFileFn } = fixture({
    "app.css": ":root { --ok: 1; }\n\n.x {\n  color: var(--missing);\n}",
  });
  const { violations } = check(dir, readFileFn);
  assert.equal(violations.length, 1);
  assert.equal(violations[0].line, 4);
});

// Unit-level tests for the helper functions

test("stripComments removes block comments but preserves line count", () => {
  const css = "a {\n/* var(--x)\n   still comment */\n  color: red;\n}";
  const stripped = stripComments(css);
  assert.equal(stripped.split("\n").length, css.split("\n").length);
  assert.ok(!stripped.includes("var(--x)"));
  assert.ok(stripped.includes("color: red"));
});

test("collectDefinitions finds inline declarations and @property", () => {
  const css = ":root { --a: 1; --b: 2; }\n@property --c { syntax: '*'; }";
  const defs = collectDefinitions(css);
  assert.ok(defs.has("--a"));
  assert.ok(defs.has("--b"));
  assert.ok(defs.has("--c"));
});

test("collectDefinitions does not pick up property names from comments", () => {
  const css = "/* --from-comment: 1; */ :root { --real: 2; }";
  const defs = collectDefinitions(css);
  assert.ok(!defs.has("--from-comment"));
  assert.ok(defs.has("--real"));
});

test("collectReferences finds all var() usages with correct line numbers", () => {
  const css = ".a { color: var(--x); }\n.b { background: var(--y, var(--z)); }";
  const refs = collectReferences(css);
  assert.equal(refs.length, 3);
  assert.deepEqual(refs.map((r) => r.name).sort(), ["--x", "--y", "--z"]);
  assert.equal(refs.find((r) => r.name === "--x").line, 1);
  assert.equal(refs.find((r) => r.name === "--y").line, 2);
});
