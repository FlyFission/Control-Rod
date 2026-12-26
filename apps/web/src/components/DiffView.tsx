import { type CSSProperties, Fragment, useEffect, useId, useMemo, useRef, useState } from "react";
import { type DiffFile, type DiffHunk, type DiffLine, type ParsedDiff, parseUnifiedDiff } from "../lib/diff.js";
import { readingOrder } from "../lib/diffOrder.js";
import { pairDiffLines } from "../lib/diffPairs.js";
import { codeLang } from "../lib/format.js";
import { useDiffCommenting } from "../lib/diffComments.js";
import { CommentButton, CommentRows, draftKey, lineTarget } from "./DiffLineComments.js";
import type { HighlightToken } from "./viewers/highlighter.js";

/** Lines drawn before "Show all": a long patch must not stall the drawer. */
export const DIFF_LINE_CAP = 1500;

export type DiffLayout = "unified" | "split";

const SIGN: Record<DiffLine["kind"], string> = { add: "+", del: "−", ctx: "", note: "\\" };
const SIGN_WORD: Record<DiffLine["kind"], string> = { add: "Added", del: "Removed", ctx: "Unchanged", note: "Note" };

interface VisibleHunk {
  hunk: DiffHunk;
  shown: DiffLine[];
  offset: number;
}

interface VisibleFile {
  file: DiffFile;
  fileIndex: number;
  key: string;
  lang: string | undefined;
  hunks: VisibleHunk[];
  /** Flat array of visible line texts in this file, aligned 1:1 with Shiki token output. */
  lines: string[];
}

interface TokenState {
  diff: ParsedDiff | null;
  all: boolean;
  byFile: ReadonlyMap<number, HighlightToken[][]>;
}

function renderCodeLine(text: string, tokens: readonly HighlightToken[] | undefined) {
  if (text === "") return "\u200B";
  if (!tokens || tokens.length === 0) return text;
  return tokens.map((tok, idx) => {
    const style: CSSProperties | undefined =
      tok.color || tok.fontStyle
        ? {
            color: tok.color,
            fontStyle: tok.fontStyle && (tok.fontStyle & 1) ? "italic" : undefined,
            fontWeight: tok.fontStyle && (tok.fontStyle & 2) ? 600 : undefined,
            textDecoration:
              tok.fontStyle && (tok.fontStyle & 4)
                ? "underline"
                : tok.fontStyle && (tok.fontStyle & 8)
                  ? "line-through"
                  : undefined,
          }
        : undefined;
    return (
      <span key={idx} style={style}>
        {tok.content}
      </span>
    );
  });
}

function renderSplitSide(line: DiffLine | undefined, side: "left" | "right", tokens: readonly HighlightToken[] | undefined) {
  if (!line) {
    return (
      <div className={`diff-split-side diff-split-${side} diff-empty`} aria-hidden="true">
        <span className="diff-no mono" />
        <span className="diff-sign mono" />
        <span className="diff-code mono" />
      </div>
    );
  }
  const lineNo = side === "left" ? line.oldNo : line.newNo;
  return (
    <div className={`diff-split-side diff-split-${side} diff-${line.kind}`} data-kind={line.kind}>
      <span className="diff-no mono" aria-hidden="true">{lineNo ?? ""}</span>
      <span className="diff-sign mono">
        <span aria-hidden="true">{SIGN[line.kind]}</span>
        <span className="sr-only">{SIGN_WORD[line.kind]} line {lineNo ?? ""}: </span>
      </span>
      <span className="diff-code mono">{renderCodeLine(line.text, line.kind === "note" ? undefined : tokens)}</span>
    </div>
  );
}

/**
 * A unified or side-by-side split diff drawn for reading: old and new line numbers, a sign column,
 * a tint, collapsible file sections, a file-jump bar for multi-file diffs, and lazy Shiki syntax
 * tokens rendered as safe React spans. An added line carries "+" on a lit tint; a removed line
 * carries a minus sign on a hatched tint; neither depends on colour alone. Text that is not a diff
 * is drawn as plain text.
 */
export function DiffView({
  text,
  parsed,
  fileFilter,
}: {
  text: string;
  parsed?: ParsedDiff | null;
  fileFilter?: string;
}) {
  const diff = useMemo(() => (parsed !== undefined ? parsed : parseUnifiedDiff(text)), [text, parsed]);
  const [all, setAll] = useState(false);
  const [layout, setLayout] = useState<DiffLayout>("unified");
  const [query, setQuery] = useState(fileFilter ?? "");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [tokenState, setTokenState] = useState<TokenState>({ diff: null, all: false, byFile: new Map() });
  // Line comments, only where the diff sits under a card that can be sent back (DiffCommentContext).
  const commenting = useDiffCommenting();
  const [openComment, setOpenComment] = useState<string | null>(null);
  // Off: the "+" shows on hover only and is skipped by Tab. On: every line's "+" shows and takes Tab.
  const [commentMode, setCommentMode] = useState(false);
  const baseId = useId();
  const genRef = useRef(0);
  const attemptedRef = useRef<{ diff: ParsedDiff | null; all: boolean; files: Set<number> }>({
    diff: null,
    all: false,
    files: new Set(),
  });
  const fileRefs = useRef(new Map<number, HTMLElement>());
  const unmountedRef = useRef(false);

  useEffect(() => {
    if (fileFilter !== undefined) {
      setQuery(fileFilter);
    }
  }, [fileFilter]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const visibleFiles = useMemo<VisibleFile[]>(() => {
    if (!diff) return [];
    let budget = all ? Infinity : DIFF_LINE_CAP;
    const out: VisibleFile[] = [];
    // Main code first, so a long lock file never uses up the lines before it (diffOrder.ts).
    for (const fi of readingOrder(diff.files)) {
      const f = diff.files[fi]!;
      // The line cap applies to text hunks only: a binary, rename or mode-only file is always shown, so the
      // preview never hides a file without offering "Show all".
      if (budget <= 0 && f.hunks.length > 0) continue;
      const hunks: VisibleHunk[] = [];
      const lines: string[] = [];
      for (const h of f.hunks) {
        if (budget <= 0) break;
        const shown = h.lines.slice(0, budget);
        budget -= shown.length;
        const offset = lines.length;
        for (const l of shown) lines.push(l.text);
        hunks.push({ hunk: h, shown, offset });
      }
      out.push({
        file: f,
        fileIndex: fi,
        key: `${fi}:${f.path}`,
        lang: codeLang(f.path),
        hunks,
        lines,
      });
    }
    return out;
  }, [diff, all]);

  const normalizedFilter = query.trim().toLowerCase();
  const filteredFiles = useMemo<VisibleFile[]>(() => {
    if (!normalizedFilter) return visibleFiles;
    return visibleFiles.filter((vf) => vf.file.path.toLowerCase().includes(normalizedFilter));
  }, [visibleFiles, normalizedFilter]);

  useEffect(() => {
    if (!diff) {
      genRef.current += 1;
      attemptedRef.current = { diff: null, all: false, files: new Set() };
      return;
    }
    if (attemptedRef.current.diff !== diff || attemptedRef.current.all !== all) {
      genRef.current += 1;
      attemptedRef.current = { diff, all, files: new Set() };
    }
    const gen = genRef.current;
    const targets = filteredFiles.filter(
      (vf) =>
        !collapsed.has(vf.key) &&
        vf.lang !== undefined &&
        vf.lines.length > 0 &&
        vf.lines.length <= DIFF_LINE_CAP &&
        !attemptedRef.current.files.has(vf.fileIndex),
    );
    if (targets.length === 0) return;
    for (const vf of targets) attemptedRef.current.files.add(vf.fileIndex);

    void import("./viewers/highlighter.js")
      .then(({ highlightLines }) => {
        if (unmountedRef.current || genRef.current !== gen) return;
        for (const vf of targets) {
          void highlightLines(vf.lines, vf.lang!)
            .then((tokens) => {
              if (unmountedRef.current || genRef.current !== gen || !tokens) return;
              setTokenState((prev) => {
                const next = prev.diff === diff && prev.all === all ? new Map(prev.byFile) : new Map<number, HighlightToken[][]>();
                next.set(vf.fileIndex, tokens);
                return { diff, all, byFile: next };
              });
            })
            .catch(() => undefined);
        }
      })
      .catch(() => undefined);
  }, [diff, all, filteredFiles, collapsed]);

  if (diff === null) return <pre className="preview-text">{text}</pre>;

  const activeTokens = tokenState.diff === diff && tokenState.all === all ? tokenState.byFile : undefined;
  const hidden = Math.max(0, diff.lines - DIFF_LINE_CAP);

  const toggleFile = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const jumpToFile = (fileIndex: number, key: string) => {
    setCollapsed((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    fileRefs.current.get(fileIndex)?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  };

  return (
    <div className="diff" data-testid="diff-view" data-layout={layout} data-commenting={commenting && commentMode ? "" : undefined}>
      <div className="diff-toolbar">
        <p className="diff-summary mono small" aria-label={`${diff.files.length} files, ${diff.added} lines added, ${diff.removed} lines removed`}>
          <span>{diff.files.length} {diff.files.length === 1 ? "file" : "files"}</span>
          <span className="diff-count-add">+{diff.added}</span>
          <span className="diff-count-del">{"−"}{diff.removed}</span>
        </p>
        {commenting && layout === "unified" && (
          <button type="button" className="diff-mode-btn diff-comment-toggle" aria-pressed={commentMode} onClick={() => setCommentMode((v) => !v)}>
            Comment on lines
          </button>
        )}
        <div className="diff-mode-toggle" role="group" aria-label="Diff layout">
          <button
            type="button"
            className="diff-mode-btn"
            aria-pressed={layout === "unified"}
            onClick={() => setLayout("unified")}
          >
            Unified
          </button>
          <button
            type="button"
            className="diff-mode-btn"
            aria-pressed={layout === "split"}
            onClick={() => setLayout("split")}
          >
            Split
          </button>
        </div>
      </div>

      {commenting && layout === "split" && (
        <p className="small muted diff-comment-hint">Switch to Unified to comment on a line.</p>
      )}

      {diff.files.length > 1 && (
        <div className="diff-filter">
          <input
            type="search"
            className="diff-filter-input mono small"
            aria-label="Filter files"
            placeholder="Filter files…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {normalizedFilter !== "" && (
            <span className="diff-filter-count mono small" aria-live="polite">
              {filteredFiles.length} / {diff.files.length}
            </span>
          )}
        </div>
      )}

      {filteredFiles.length > 1 && (
        <nav className="diff-jump-bar" aria-label="Changed files">
          {filteredFiles.map((vf) => (
            <button
              key={vf.key}
              type="button"
              className="diff-jump-btn mono"
              title={vf.file.path || "(unnamed file)"}
              onClick={() => jumpToFile(vf.fileIndex, vf.key)}
            >
              <span className="diff-jump-path">{vf.file.path || "(unnamed file)"}</span>
              <span className="diff-jump-count">
                <span className="diff-count-add">+{vf.file.added}</span>{" "}
                <span className="diff-count-del">{"−"}{vf.file.removed}</span>
              </span>
            </button>
          ))}
        </nav>
      )}

      {normalizedFilter !== "" && filteredFiles.length === 0 && (
        <p className="diff-filter-empty mono small" role="status">
          No files match &ldquo;{query.trim()}&rdquo;.
        </p>
      )}

      {filteredFiles.map((vf) => {
        const { file: f, fileIndex: fi, key } = vf;
        const isCollapsed = collapsed.has(key);
        const bodyId = `${baseId}-file-${fi}`;
        const fileTokens = activeTokens?.get(fi);
        // Renames, mode changes, new or deleted files and binary notes are part of the change too, with or
        // without text hunks; only the git header and the index line repeat what the heading already says.
        const notes = f.meta.filter((m) => !m.startsWith("diff --git ") && !m.startsWith("index ") && m.trim() !== "");
        const showMeta = notes.length > 0 || f.hunks.length === 0;

        return (
          <section
            key={key}
            ref={(el) => {
              if (el) fileRefs.current.set(fi, el);
              else fileRefs.current.delete(fi);
            }}
            className="diff-file"
            aria-label={f.path || `File ${fi + 1}`}
          >
            <h4 className="diff-file-head mono">
              <button
                type="button"
                className="diff-file-toggle"
                aria-expanded={!isCollapsed}
                aria-controls={bodyId}
                onClick={() => toggleFile(key)}
              >
                <span className="diff-file-chevron" aria-hidden="true">{isCollapsed ? "▸" : "▾"}</span>
                <span className="diff-file-path">{f.path || "(unnamed file)"}</span>
                <span className="diff-file-count">
                  <span className="diff-count-add">+{f.added}</span>{" "}
                  <span className="diff-count-del">{"−"}{f.removed}</span>
                </span>
              </button>
            </h4>

            {!isCollapsed && (
              <div id={bodyId} className="diff-file-body">
                {showMeta && (
                  <pre className="diff-meta mono">{notes.join("\n") || "Changed with no text lines (binary or metadata only)"}</pre>
                )}

                {layout === "unified"
                  ? vf.hunks.map(({ hunk: h, shown, offset }, hi) => (
                      <table key={hi} className="diff-table">
                        <caption className="sr-only">{h.header}</caption>
                        <colgroup>
                          <col className="diff-col-no" />
                          <col className="diff-col-no" />
                          <col className="diff-col-sign" />
                          <col />
                        </colgroup>
                        <tbody>
                          <tr className="diff-hunk">
                            <td colSpan={4} className="mono">{h.header}</td>
                          </tr>
                          {shown.map((l, li) => {
                            const target = commenting ? lineTarget(l) : undefined;
                            const dk = target ? draftKey(f.path, target) : undefined;
                            return (
                              <Fragment key={li}>
                                <tr className={`diff-line diff-${l.kind}`} data-kind={l.kind}>
                                  <td className="diff-no mono" aria-hidden="true">{l.oldNo ?? ""}</td>
                                  <td className="diff-no mono" aria-hidden="true">{l.newNo ?? ""}</td>
                                  <td className="diff-sign mono">
                                    <span aria-hidden="true">{SIGN[l.kind]}</span>
                                    <span className="sr-only">{SIGN_WORD[l.kind]} line {l.newNo ?? l.oldNo ?? ""}: </span>
                                    {target && dk && <CommentButton path={f.path} target={target} tabbable={commentMode} onOpen={() => setOpenComment(dk)} />}
                                  </td>
                                  <td className="diff-code mono">
                                    {renderCodeLine(l.text, l.kind === "note" ? undefined : fileTokens?.[offset + li])}
                                  </td>
                                </tr>
                                {commenting && (
                                  <CommentRows
                                    commenting={commenting}
                                    path={f.path}
                                    l={l}
                                    open={dk !== undefined && openComment === dk}
                                    onClose={() => setOpenComment(null)}
                                    colSpan={4}
                                  />
                                )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    ))
                  : vf.hunks.map(({ hunk: h, shown, offset }, hi) => {
                      const rows = pairDiffLines(shown);
                      return (
                        <div key={hi} className="diff-split-scroll">
                          <div className="diff-split-grid" role="table" aria-label={h.header}>
                            <div className="diff-split-hunk mono" role="row">
                              <span role="cell">{h.header}</span>
                            </div>
                            {rows.map((row, ri) =>
                              row.note ? (
                                <div key={ri} className="diff-split-row diff-split-note diff-note" role="row" data-kind="note">
                                  <span className="diff-no mono" aria-hidden="true" />
                                  <span className="diff-sign mono">
                                    <span aria-hidden="true">{SIGN.note}</span>
                                    <span className="sr-only">{SIGN_WORD.note}: </span>
                                  </span>
                                  <span className="diff-code mono">{row.note.text === "" ? "\u200B" : row.note.text}</span>
                                </div>
                              ) : (
                                <div key={ri} className="diff-split-row" role="row">
                                  {renderSplitSide(
                                    row.left,
                                    "left",
                                    row.leftIndex !== undefined ? fileTokens?.[offset + row.leftIndex] : undefined,
                                  )}
                                  {renderSplitSide(
                                    row.right,
                                    "right",
                                    row.rightIndex !== undefined ? fileTokens?.[offset + row.rightIndex] : undefined,
                                  )}
                                </div>
                              ),
                            )}
                          </div>
                        </div>
                      );
                    })}
              </div>
            )}
          </section>
        );
      })}

      {!all && hidden > 0 && (
        <button type="button" className="btn small diff-more" onClick={() => setAll(true)}>
          Show all ({hidden} more lines)
        </button>
      )}
    </div>
  );
}
