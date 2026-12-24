/**
 * The order a person reads a change in: the main code, then its tests, then documents, then lock and
 * generated files. Fixed rules on the path only; a file no rule knows counts as main code. Files keep
 * the patch's own order inside a group, and every file keeps its place (index) in the patch.
 */
const MADE_BY_TOOL = [
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|deno\.lock|cargo\.lock|poetry\.lock|uv\.lock|pipfile\.lock|gemfile\.lock|composer\.lock|go\.sum|flake\.lock|packages\.lock\.json)$/,
  /(^|\/)(generated|__generated__|__snapshots__|dist|node_modules)\/|^vendor\//,
  /\.(snap|map)$|\.min\.(js|css)$|\.(generated|gen)\.[a-z]+$|\.pb\.go$/,
];
const TEST = [/(^|\/)(tests?|__tests__|e2e|testdata|fixtures)\//, /\.(test|spec)\.[a-z]+$/, /_test\.[a-z]+$/, /(^|\/)(test_[^/]+\.py|conftest\.py)$/];
const DOC = [/\.(md|mdx|markdown|rst|adoc)$/, /(^|\/)(license|notice|changelog|authors)(\.txt)?$/];

export function readingGroup(path: string): 0 | 1 | 2 | 3 {
  const p = path.toLowerCase();
  if (MADE_BY_TOOL.some((r) => r.test(p))) return 3;
  if (TEST.some((r) => r.test(p))) return 1;
  if (DOC.some((r) => r.test(p))) return 2;
  return 0;
}

/** The files' indexes in reading order. */
export function readingOrder(files: readonly { path: string }[]): number[] {
  return files.map((f, i) => ({ i, g: readingGroup(f.path) })).sort((a, b) => a.g - b.g || a.i - b.i).map((x) => x.i);
}
