import type { DiffFile, DiffHunk, DiffLine } from "../lib/diff.js";

/** Fold only for matching. Keep exact paths and patch indices for navigation and comments. */
export function searchPath(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/i\u0307|ı/g, "i").replace(/ς/g, "σ")
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
}

export function indexDiffFiles(files: readonly DiffFile[], order: readonly number[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const file of files) {
    if (seen.has(file.path)) repeated.add(file.path);
    seen.add(file.path);
  }
  return order.map((fileIndex) => {
    const file = files[fileIndex]!;
    const path = file.path || "(unnamed file)";
    return {
      file, fileIndex, key: `${fileIndex}:${file.path}`,
      label: repeated.has(file.path) ? `${path} (section ${fileIndex + 1})` : path,
      path: searchPath(file.path),
      oldPath: file.oldPath !== "/dev/null" ? searchPath(file.oldPath) : "",
      count: file.hunks.reduce((sum, h) => sum + h.lines.length, 0),
    };
  });
}

type FileIndex = ReturnType<typeof indexDiffFiles>;

export function matchingFiles(index: FileIndex, filter: string) {
  return filter ? index.filter((entry) => entry.path.includes(filter) || entry.oldPath.includes(filter)) : index;
}

/** Give the selected file first use of the budget. Wrap to spend any remainder,
 * preserving the original reading order in both the jump bar and the body. */
export function previewFiles(matches: FileIndex, budget: number, selected?: number) {
  const start = selected === undefined ? 0 : Math.max(0, matches.findIndex((entry) => entry.fileIndex === selected));
  const sizes = new Map<number, number>();
  let hidden = 0;
  for (let i = 0; i < matches.length; i++) {
    const { fileIndex, count } = matches[(start + i) % matches.length]!;
    const size = Math.min(count, budget);
    sizes.set(fileIndex, size);
    budget -= size;
    hidden += count - size;
  }
  const files = matches.flatMap((entry) => {
    let remaining = sizes.get(entry.fileIndex)!;
    // Binary and metadata-only changes remain visible even when text has filled the preview.
    if (!remaining && entry.count) return [];
    const hunks: { hunk: DiffHunk; shown: DiffLine[]; offset: number }[] = [];
    const lines: string[] = [];
    for (const hunk of entry.file.hunks) {
      if (!remaining) break;
      const shown = hunk.lines.slice(0, remaining);
      hunks.push({ hunk, shown, offset: lines.length });
      for (const line of shown) lines.push(line.text);
      remaining -= shown.length;
    }
    return [{ ...entry, hunks, lines }];
  });
  return { files, sizes, hidden };
}
