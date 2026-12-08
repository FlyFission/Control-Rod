// Core logic for the CSS custom-property undefined-reference check.
// Separated from the CLI script so the test suite can call it without spawning a process.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const EXCLUDED_DIRS = new Set(["node_modules", "dist", ".git", ".next", "coverage"]);

/** Collect every .css file path under dir, skipping excluded subdirectories. */
export function collectCssFiles(dir) {
  const results = [];
  function walk(d) {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRS.has(entry.name)) walk(join(d, entry.name));
      } else if (entry.name.endsWith(".css")) {
        results.push(join(d, entry.name));
      }
    }
  }
  walk(dir);
  return results.sort();
}

/** Replace CSS block comment bodies with spaces, preserving newlines for line-number accuracy. */
export function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
}

/** Return the set of all custom property names defined in a CSS string. */
export function collectDefinitions(css) {
  const names = new Set();
  const src = stripComments(css);
  // --name: value  (declaration)
  const decl = /(--[\w-]+)\s*:/g;
  let m;
  while ((m = decl.exec(src)) !== null) names.add(m[1]);
  // @property --name  (registered property)
  const prop = /@property\s+(--[\w-]+)/g;
  while ((m = prop.exec(src)) !== null) names.add(m[1]);
  return names;
}

/** Return every var(--x) reference in a CSS string as { name, line }. Comments are excluded. */
export function collectReferences(css) {
  const refs = [];
  const lines = stripComments(css).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const varRef = /var\(\s*(--[\w-]+)/g;
    let m;
    while ((m = varRef.exec(lines[i])) !== null) {
      refs.push({ name: m[1], line: i + 1 });
    }
  }
  return refs;
}

/**
 * Check all CSS files in cssDir for undefined custom property references.
 * readFileFn defaults to fs.readFileSync; tests can inject a fake.
 * Returns { violations: Array<{ file, line, name }> }.
 */
export function check(cssDir, readFileFn = (p) => readFileSync(p, "utf8")) {
  const files = collectCssFiles(cssDir);
  const defined = new Set();
  const contents = new Map();

  for (const f of files) {
    const css = readFileFn(f);
    contents.set(f, css);
    for (const name of collectDefinitions(css)) defined.add(name);
  }

  const violations = [];
  for (const f of files) {
    for (const ref of collectReferences(contents.get(f))) {
      if (!defined.has(ref.name)) violations.push({ file: f, line: ref.line, name: ref.name });
    }
  }

  return { violations };
}
