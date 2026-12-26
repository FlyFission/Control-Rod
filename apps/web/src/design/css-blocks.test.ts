import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every stylesheet closes each block it opens. Vite joins the app's CSS files into one bundle, and
 * CSS lets an unclosed block run to the end of what it is in: one missing `}` inside an @media
 * rule in one file put every rule after it (the page ground, the fonts, the layout) behind that
 * media query, and the app showed unstyled at any width above it. No build step or browser
 * reports this, so it is checked here, per file, with the line of the block left open.
 */

const SRC = join(import.meta.dirname, "..");

function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : cssFiles(p);
    return e.name.endsWith(".css") ? [p] : [];
  });
}

/** The problems with the file's braces: an unmatched `}` or a `{` never closed, by line. Comments and strings are skipped. */
function braceProblems(css: string): string[] {
  const open: number[] = [];
  const problems: string[] = [];
  let line = 1;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "\n") line++;
    else if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      const stop = end === -1 ? css.length : end + 2;
      line += (css.slice(i, stop).match(/\n/g) ?? []).length;
      if (end === -1) problems.push(`comment opened on line ${line} is never closed`);
      i = stop - 1;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c && css[j] !== "\n") j += css[j] === "\\" ? 2 : 1;
      i = j;
    } else if (c === "{") open.push(line);
    else if (c === "}") {
      if (open.length === 0) problems.push(`"}" on line ${line} closes nothing`);
      else open.pop();
    }
  }
  for (const l of open) problems.push(`"{" on line ${l} is never closed`);
  return problems;
}

describe("stylesheets", () => {
  it("finds the class of mistake it guards against", () => {
    expect(braceProblems("@media (max-width: 700px) {\n  .a { color: red; }\n\n.b { color: blue; }\n")).toEqual(['"{" on line 1 is never closed']);
    expect(braceProblems(".a { content: \"}\"; } /* { */\n}")).toEqual(['"}" on line 2 closes nothing']);
    expect(braceProblems("@media (width > 1px) { .a { b: c } }")).toEqual([]);
  });

  const files = cssFiles(SRC);
  it("covers the app's stylesheets", () => {
    expect(files.length).toBeGreaterThan(10);
  });
  for (const file of files) {
    it(`${relative(SRC, file)} closes every block it opens`, () => {
      expect(braceProblems(readFileSync(file, "utf8"))).toEqual([]);
    });
  }
});
