import { type RefObject, useEffect, useRef, useState } from "react";
import type { DiffLine } from "../lib/diff.js";
import { type DiffComment, type DiffCommenting, commentPlace, sameComment } from "../lib/diffComments.js";

/** The side and number a comment on this line uses, or undefined for a line that cannot take one. */
export function lineTarget(l: DiffLine): { side: "new" | "old"; line: number } | undefined {
  if (l.kind === "del") return l.oldNo !== undefined ? { side: "old", line: l.oldNo } : undefined;
  if (l.kind === "add" || l.kind === "ctx") return l.newNo !== undefined ? { side: "new", line: l.newNo } : undefined;
  return undefined;
}

export const draftKey = (path: string, t: { side: string; line: number }) => `${path}\u0000${t.side}\u0000${t.line}`;

/** The small "+" on a diff line that opens a comment box under it. Shown on hover and on focus. */
export function CommentButton({
  path,
  target,
  tabbable,
  onOpen,
}: {
  path: string;
  target: { side: "new" | "old"; line: number };
  /** Reached with Tab only once the person turns line comments on, so the diff costs no extra stops. */
  tabbable: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="diff-comment-btn"
      data-comment-key={`${target.side}:${target.line}`}
      tabIndex={tabbable ? 0 : -1}
      aria-label={`Comment on ${commentPlace({ path, ...target })}`}
      title="Comment on this line"
      onClick={onOpen}
    >
      +
    </button>
  );
}

/** The saved comments on one line, then the open comment box when this line has it. */
export function CommentRows({
  commenting,
  path,
  l,
  open,
  draft,
  onClose,
  colSpan,
}: {
  commenting: DiffCommenting;
  path: string;
  l: DiffLine;
  open: boolean;
  draft: RefObject<string | undefined>;
  onClose: () => void;
  colSpan: number;
}) {
  const t = lineTarget(l);
  // Focus goes back to the line's "+" when its box closes, so a keyboard user keeps their place.
  const back = (el: Element | null) => {
    if (!t) return;
    // One table per hunk of one file, so side and line name the button.
    const table = el?.closest("table");
    const btn = table?.querySelector<HTMLElement>(`[data-comment-key="${t.side}:${t.line}"]`);
    btn?.focus();
  };
  if (!t) return null;
  const here = commenting.comments.filter((c) => c.path === path && c.side === t.side && c.line === t.line);
  if (here.length === 0 && !open) return null;
  return (
    <>
      {here.map((c, i) => (
        <tr key={`c${i}`} className="diff-comment-row">
          <td colSpan={colSpan}>
            <div className="diff-comment">
              <span className="diff-comment-text">{c.text}</span>
              <button
                type="button"
                className="bd-link small"
                aria-label={`Remove your comment on ${commentPlace(c)}`}
                onClick={(e) => {
                  back(e.currentTarget);
                  commenting.remove(c);
                }}
              >
                Remove
              </button>
            </div>
          </td>
        </tr>
      ))}
      {open && (
        <tr className="diff-comment-row">
          <td colSpan={colSpan}>
            <CommentBox
              place={commentPlace({ path, ...t })}
              draft={draft}
              onSave={(text, el) => {
                const c: DiffComment = { path, ...t, code: l.text, text };
                if (!commenting.comments.some((x) => sameComment(x, c))) commenting.add(c);
                back(el);
                onClose();
              }}
              onCancel={(el) => {
                back(el);
                onClose();
              }}
            />
          </td>
        </tr>
      )}
    </>
  );
}

function CommentBox({ place, draft, onSave, onCancel }: {
  place: string;
  draft: RefObject<string | undefined>;
  onSave: (text: string, el: Element) => void;
  onCancel: (el: Element) => void;
}) {
  // Preserve the pending draft if a filter or preview jump temporarily removes this row.
  const [text, setText] = useState(() => draft.current ?? "");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // Restoring a hidden draft must not take focus from the search field.
    if (draft.current === undefined) {
      draft.current = "";
      ref.current?.focus();
    }
  }, [draft]);
  const save = () => {
    if (text.trim() !== "" && ref.current) onSave(text.trim(), ref.current);
  };
  return (
    // Escape here closes only this box, never the file screen or the drawer around it.
    <div className="diff-comment-box" data-own-escape>
      <textarea
        ref={ref}
        rows={2}
        maxLength={500}
        aria-label={`Your comment on ${place}`}
        placeholder="What should change here?"
        value={text}
        onChange={(e) => {
          draft.current = e.target.value;
          setText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel(e.currentTarget);
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            save();
          }
        }}
      />
      <div className="diff-comment-actions">
        <button type="button" className="btn small" disabled={text.trim() === ""} onClick={save}>
          Add comment
        </button>
        <button type="button" className="btn ghost small" onClick={(e) => onCancel(e.currentTarget)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
