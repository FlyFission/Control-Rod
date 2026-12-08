import { useEffect, useMemo, useRef, useState } from "react";
import { CloseX } from "./CloseX.js";
import { backdropClose } from "../lib/dismiss.js";
import { parseFileRefs } from "../lib/fileRef.js";

/** Lines worth a first look when something went wrong: errors, failures, warnings, refusals. */
const PROBLEM = /\b(error|errors|fail(ed|ure|s)?|fatal|panic|warn(ing)?|refused|denied|exception|timed? ?out|not found)\b/i;

export function problemLines(lines: readonly string[]): number[] {
  const out: number[] = [];
  lines.forEach((l, i) => {
    if (PROBLEM.test(l)) out.push(i);
  });
  return out;
}

/**
 * The run log at full size (owner, 2026-11-25: "the window is so small that it's hard to figure
 * anything out"). In a card's side panel it opens over the card (PanelScreen); on a full page it is a
 * modal over the whole screen. Either way: what happened in one sentence first, then every line,
 * wrapped and numbered, with a switch to show only the lines that look like problems.
 */
export function LogViewer({ title, summary, lines, onClose, live = false, onOpenFile }: { title: string; summary: React.ReactNode; lines: readonly string[]; onClose: () => void; live?: boolean; onOpenFile?: (path: string, line: number) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dlg = ref.current;
    if (dlg && !dlg.open) dlg.showModal?.();
    return () => dlg?.close?.();
  }, []);
  return (
    <dialog
      ref={ref}
      className="log-viewer"
      aria-labelledby="log-viewer-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={backdropClose(onClose)}
    >
      <header className="log-viewer-head">
        <h2 id="log-viewer-title">{title}</h2>
        <CloseX onClose={onClose} label="Close full log" />
      </header>
      <LogBody title={title} summary={summary} lines={lines} live={live} {...(onOpenFile ? { onOpenFile } : {})} />
    </dialog>
  );
}

/** Initial number of tail lines rendered in LogBody, and step size for "Show earlier lines". */
export const LOG_TAIL_WINDOW = 500;

/** Renders one log line, turning file:line references into buttons when a handler is provided. */
function LogLineContent({ text, onOpenFile }: { text: string; onOpenFile?: (path: string, line: number) => void }) {
  if (!onOpenFile) return <>{text}</>;
  const segments = parseFileRefs(text);
  if (segments.length === 1 && segments[0]!.kind === "text") return <>{text}</>;
  return (
    <>
      {segments.map((seg, i) =>
        seg.kind === "ref" ? (
          <button
            key={i}
            type="button"
            className="log-file-ref"
            onClick={() => onOpenFile(seg.ref.path, seg.ref.line)}
            aria-label={`Open ${seg.ref.path} at line ${seg.ref.line}`}
          >
            {seg.text}
          </button>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </>
  );
}

/** The log itself, for the modal and for the side panel. */
export function LogBody({ title, summary, lines, live = false, onOpenFile }: { title: string; summary: React.ReactNode; lines: readonly string[]; live?: boolean; onOpenFile?: (path: string, line: number) => void }) {
  const endRef = useRef<HTMLDivElement>(null);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [copied, setCopied] = useState(false);
  const [windowSize, setWindowSize] = useState(LOG_TAIL_WINDOW);
  const [showAll, setShowAll] = useState(false);
  const problems = useMemo(() => problemLines(lines), [lines]);
  const problemSet = useMemo(() => new Set(problems), [problems]);

  const { visible, hiddenCount } = useMemo(() => {
    if (onlyProblems) {
      if (showAll || problems.length <= windowSize) {
        return { visible: problems, hiddenCount: 0 };
      }
      const start = problems.length - windowSize;
      return { visible: problems.slice(start), hiddenCount: start };
    }
    if (showAll || lines.length <= windowSize) {
      const all: number[] = new Array(lines.length);
      for (let i = 0; i < lines.length; i++) all[i] = i;
      return { visible: all, hiddenCount: 0 };
    }
    const start = lines.length - windowSize;
    const tail: number[] = new Array(windowSize);
    for (let i = 0; i < windowSize; i++) tail[i] = start + i;
    return { visible: tail, hiddenCount: start };
  }, [lines.length, onlyProblems, problems, showAll, windowSize]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <>
      <div className="log-viewer-summary">{summary}</div>
      <div className="log-viewer-bar">
        <label className="small">
          <input
            type="checkbox"
            checked={onlyProblems}
            onChange={(e) => {
              setOnlyProblems(e.target.checked);
              setWindowSize(LOG_TAIL_WINDOW);
              setShowAll(false);
            }}
            disabled={problems.length === 0}
          />{" "}
          Only problem lines ({problems.length})
        </label>
        <button type="button" className="btn ghost small" onClick={() => void copy()} disabled={lines.length === 0}>
          {copied ? "Copied" : "Copy log"}
        </button>
        <button type="button" className="btn ghost small" onClick={() => endRef.current?.scrollIntoView?.({ block: "end" })} disabled={lines.length === 0}>
          Jump to the end
        </button>
        <span className="muted small">
          {lines.length} {lines.length === 1 ? "line" : "lines"}
          {live ? ", still running" : ""}
        </span>
      </div>
      <div className="log-viewer-body" role="log" aria-label={`${title}, full log`} tabIndex={0}>
        {lines.length === 0 ? (
          <p className="muted">No log lines yet.</p>
        ) : (
          <>
            {hiddenCount > 0 && (
              <div className="log-viewer-window-bar">
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => setWindowSize((n) => n + LOG_TAIL_WINDOW)}
                >
                  Show earlier lines ({hiddenCount} remaining)
                </button>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => setShowAll(true)}
                >
                  Show all
                </button>
              </div>
            )}
            <ol className="log-viewer-lines">
              {visible.map((i) => (
                <li key={i} value={i + 1} data-problem={problemSet.has(i) || undefined}>
                  <LogLineContent text={lines[i] ?? ""} {...(onOpenFile ? { onOpenFile } : {})} />
                </li>
              ))}
            </ol>
          </>
        )}
        <div ref={endRef} />
      </div>
    </>
  );
}
