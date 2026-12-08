export interface FileRef {
  path: string;
  line: number;
  col?: number;
}

export type LogSegment =
  | { kind: "text"; text: string }
  | { kind: "ref"; text: string; ref: FileRef };

/**
 * Matches path:line and path:line:col references in log text.
 *
 * Rules to avoid false positives:
 * - The path must end with a file extension (a dot followed by one or more letters), so bare
 *   numbers like `12:30:45` (timestamps) are not matched.
 * - The match must not be immediately preceded by a letter, digit, `:`, or `/`.  This prevents
 *   matching sub-strings of URL hostnames (e.g. `xample.com:443` inside `https://example.com:443`)
 *   and standard `scheme://` URLs where `h` in `host` is preceded by `/`.
 * - A negative lookahead also blocks matches that start with a URL scheme (`letters://`),
 *   covering the scheme itself when it appears at the start of the string.
 * - The line number must be a positive integer (no leading zero), so `col:0` is not matched.
 * - The character after the optional column number must not be a digit, to avoid matching
 *   the middle of longer numeric sequences.
 *
 * Supported path prefixes: none (bare relative), `./`, `../`, `~/`, or `/` (absolute).
 */
export const FILE_REF_RE =
  /(?<![A-Za-z0-9:/])(?![A-Za-z]+:\/\/)(?<path>(?:(?:\.\.?|~)?\/)?[A-Za-z0-9_][A-Za-z0-9_.\-\/]*\.[A-Za-z][A-Za-z0-9]*):(?<line>[1-9]\d*)(?::(?<col>[1-9]\d*))?(?!\d)/g;

/** Split a log line into plain-text and file-reference segments. */
export function parseFileRefs(text: string): LogSegment[] {
  const segments: LogSegment[] = [];
  let lastIndex = 0;
  FILE_REF_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FILE_REF_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: "text", text: text.slice(lastIndex, match.index) });
    }
    const path = match.groups!["path"]!;
    const line = parseInt(match.groups!["line"]!, 10);
    const colStr = match.groups!["col"];
    const col = colStr !== undefined ? parseInt(colStr, 10) : undefined;
    segments.push({ kind: "ref", text: match[0], ref: { path, line, ...(col !== undefined ? { col } : {}) } });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    segments.push({ kind: "text", text: text.slice(lastIndex) });
  }
  return segments;
}
