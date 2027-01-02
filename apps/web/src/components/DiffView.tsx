import { type CSSProperties, Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type DiffLine, type ParsedDiff, parseUnifiedDiff } from "../lib/diff.js";
import { indexDiffFiles, matchingFiles, previewFiles, searchPath } from "./diffPreview.js";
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

interface TokenState {
  preview: ReturnType<typeof previewFiles>;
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
  const [layout, setLayout] = useState<DiffLayout>("unified");
  const [query, setQuery] = useState(fileFilter ?? "");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [tokenState, setTokenState] = useState<TokenState>();
  const commenting = useDiffCommenting();
  const [openComment, setOpenComment] = useState<string | null>(null);
  const commentDraft = useRef<string | undefined>(undefined);
  const [commentMode, setCommentMode] = useState(false);
  const baseId = useId();
  const fileRefs = useRef(new Map<number, HTMLElement>());
  const [jump, setJump] = useState<{ fileIndex: number }>();
  const [expanded, setExpanded] = useState(false);
  const [scope, setScope] = useState({ diff, fileFilter });
  // Reset on input changes before drawing. An expansion for a narrow search must
  // never expand the entire next patch, even during the first render.
  const changed = scope.diff !== diff || scope.fileFilter !== fileFilter;
  const all = !changed && expanded;
  if (changed) {
    setScope({ diff, fileFilter });
    setQuery(fileFilter ?? "");
    setExpanded(false);
    setJump(undefined);
    if (scope.diff !== diff) {
      setCollapsed(new Set());
      setOpenComment(null);
    }
  }

  const index = useMemo(() => diff ? indexDiffFiles(diff.files, readingOrder(diff.files)) : [], [diff]);
  // Single-file views have no search field to clear a stale external filter.
  const normalizedFilter = index.length > 1 ? searchPath(query.trim()) : "";
  const matches = useMemo(() => matchingFiles(index, normalizedFilter), [index, normalizedFilter]);
  const selected = jump?.fileIndex;
  const preview = useMemo(
    () => previewFiles(matches, all ? Infinity : DIFF_LINE_CAP, selected),
    [matches, all, selected],
  );

  useLayoutEffect(() => {
    if (!jump) return;
    const section = fileRefs.current.get(jump.fileIndex);
    section?.querySelector<HTMLButtonElement>(".diff-file-toggle")?.focus({ preventScroll: true });
    section?.scrollIntoView?.({ block: "start" });
  }, [jump]);

  // A different search or jump can change the visible prefix of the same file.
  // Scope both attempts and results to this exact set of slices.
  const attempted = useRef<{ preview: typeof preview; files: Set<number> } | undefined>(undefined);
  useEffect(() => {
    if (attempted.current?.preview !== preview) {
      attempted.current = { preview, files: new Set() };
      setTokenState(undefined);
    }
    const generation = attempted.current;
    const targets = preview.files.flatMap((vf) => {
      if (collapsed.has(vf.key) || !vf.lines.length || vf.lines.length > DIFF_LINE_CAP || generation.files.has(vf.fileIndex)) return [];
      const lang = codeLang(vf.file.path);
      if (!lang) return [];
      generation.files.add(vf.fileIndex);
      return [{ ...vf, lang }];
    });
    if (!targets.length) return;
    void import("./viewers/highlighter.js")
      .then(({ highlightLines }) => {
        if (attempted.current !== generation) return;
        for (const vf of targets) {
          void highlightLines(vf.lines, vf.lang)
            .then((tokens) => {
              if (attempted.current !== generation || !tokens) return;
              setTokenState((prev) => {
                const next = prev?.preview === preview ? new Map(prev.byFile) : new Map<number, HighlightToken[][]>();
                next.set(vf.fileIndex, tokens);
                return { preview, byFile: next };
              });
            })
            .catch(() => undefined);
        }
      })
      .catch(() => undefined);
  }, [preview, collapsed]);
  useEffect(() => () => { attempted.current = undefined; }, []);

  if (diff === null) return <pre className="preview-text">{text}</pre>;

  const activeTokens = tokenState?.preview === preview ? tokenState.byFile : undefined;
  const { hidden } = preview;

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
    setJump({ fileIndex });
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
            onChange={(e) => {
              setQuery(e.target.value);
              setExpanded(false);
              setJump(undefined);
            }}
          />
          {normalizedFilter !== "" && (
            <span className="diff-filter-count mono small" aria-live="polite">
              {matches.length} / {diff.files.length}
            </span>
          )}
        </div>
      )}

      {matches.length > 1 && (
        <nav className="diff-jump-bar" aria-label="Changed files">
          {matches.map((vf) => (
            <button
              key={vf.key}
              type="button"
              className="diff-jump-btn mono"
              title={vf.label}
              onClick={() => jumpToFile(vf.fileIndex, vf.key)}
            >
              <span className="diff-jump-path">{vf.label}</span>
              {preview.sizes.get(vf.fileIndex)! < vf.count && (
                <span className="small">{preview.sizes.get(vf.fileIndex) ? "Partial" : "Outside preview"}</span>
              )}
              <span className="diff-jump-count">
                <span className="diff-count-add">+{vf.file.added}</span>{" "}
                <span className="diff-count-del">{"−"}{vf.file.removed}</span>
              </span>
            </button>
          ))}
        </nav>
      )}

      {normalizedFilter !== "" && matches.length === 0 && (
        <p className="diff-filter-empty mono small" role="status">
          No files match &ldquo;{query.trim()}&rdquo;.
        </p>
      )}

      {preview.files.map((vf) => {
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
            aria-label={vf.label}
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
                <span className="diff-file-path">{vf.label}</span>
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
                            const dk = target ? draftKey(key, target) : undefined;
                            return (
                              <Fragment key={li}>
                                <tr className={`diff-line diff-${l.kind}`} data-kind={l.kind}>
                                  <td className="diff-no mono" aria-hidden="true">{l.oldNo ?? ""}</td>
                                  <td className="diff-no mono" aria-hidden="true">{l.newNo ?? ""}</td>
                                  <td className="diff-sign mono">
                                    <span aria-hidden="true">{SIGN[l.kind]}</span>
                                    <span className="sr-only">{SIGN_WORD[l.kind]} line {l.newNo ?? l.oldNo ?? ""}: </span>
                                    {target && dk && (
                                      <CommentButton
                                        path={f.path}
                                        target={target}
                                        tabbable={commentMode}
                                        onOpen={() => {
                                          if (openComment !== dk) commentDraft.current = undefined;
                                          setOpenComment(dk);
                                        }}
                                      />
                                    )}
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
                                    draft={commentDraft}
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
        <button type="button" className="btn small diff-more" onClick={() => setExpanded(true)}>
          Show all ({hidden} more lines)
        </button>
      )}
    </div>
  );
}
