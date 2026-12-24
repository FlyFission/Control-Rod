import { type ReactNode, useEffect, useMemo, useState } from "react";
import { readNote } from "../../lib/usage.js";
import type { PackageView } from "../../api/types.js";
import type { DecisionSigner } from "../../components/DecisionBar.js";
import {
  type DiffComment,
  type DiffCommenting,
  DiffCommentContext,
  commentPlace,
  mergeNote,
  readLastNote,
  writeLastNote,
  readComments,
  sameComment,
  useDiffCommenting,
  writeComments,
} from "../../lib/diffComments.js";

/**
 * Line comments on a card's change: every diff under this provider offers a "+" on each line while
 * the card can be sent back. The comments are kept per card and version in this browser tab.
 */
export function DiffCommentsProvider({
  view,
  d,
  onValue,
  children,
}: {
  view: PackageView;
  d: DecisionSigner;
  /** Hands the value to a full-size file screen, which sits outside this tree. */
  onValue?: (v: DiffCommenting | null) => void;
  children: ReactNode;
}) {
  const { id, revision } = view.package;
  const key = `${id}:${revision}`;
  const [state, setState] = useState(() => ({ key, comments: readComments(id, revision) }));
  // A new card or version loads its own comments once (React re-renders at once with the new state).
  if (state.key !== key) setState({ key, comments: readComments(id, revision) });
  const comments = state.key === key ? state.comments : [];
  const setComments = (next: DiffComment[]) => setState({ key, comments: next });
  const update = (next: DiffComment[]) => {
    setComments(next);
    writeComments(id, revision, next);
  };
  const canComment = d.allowed.includes("return");
  const value = useMemo<DiffCommenting | null>(
    () =>
      canComment
        ? {
            comments,
            add: (c) => update([...comments, c]),
            remove: (c) => update(comments.filter((x) => !sameComment(x, c))),
          }
        : null,
    // update closes over id and revision, which key follows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canComment, comments, key],
  );
  useEffect(() => {
    onValue?.(value);
  }, [value, onValue]);
  useEffect(() => () => onValue?.(null), [onValue]);
  return <DiffCommentContext.Provider value={value}>{children}</DiffCommentContext.Provider>;
}

/**
 * The comments left on the change, and one press that opens Send back with them as the note.
 * Nothing shows until there is a comment.
 */
export function DiffCommentsTray({ view, d }: { view: PackageView; d: DecisionSigner }) {
  const value = useDiffCommenting();
  const [full, setFull] = useState(false);
  if (!value || value.comments.length === 0) return null;
  const n = value.comments.length;
  const ready = d.current && !d.busy && !d.scramLock.locked;
  const send = () => {
    // Send back starts from the note in the box, or the card's saved "note for the next run".
    const { id, revision } = view.package;
    const before = d.reason.trim() !== "" ? d.reason : readNote(id, revision);
    const last = readLastNote(id, revision);
    const merged = mergeNote(before, value.comments, last);
    d.choose("return");
    if (merged === null) setFull(true);
    else {
      setFull(false);
      d.setReason(merged.note);
      // Remember exactly what this press wrote, so the next press swaps only that part.
      writeLastNote(id, revision, merged.written);
    }
  };
  return (
    <section className="bd-diff-comments" aria-labelledby="bd-diff-comments-title">
      <h3 id="bd-diff-comments-title" className="small">
        Your comments on the change ({n})
      </h3>
      <ol className="bd-drawer-list">
        {value.comments.map((c, i) => (
          <li key={i} className="small">
            <span className="mono muted">{commentPlace(c)}</span> {c.text}{" "}
            <button type="button" className="bd-link small" aria-label={`Remove your comment on ${commentPlace(c)}`} onClick={() => value.remove(c)}>
              Remove
            </button>
          </li>
        ))}
      </ol>
      <button type="button" className="btn small" disabled={!ready} onClick={send}>
        Send back with {n === 1 ? "this comment" : "these comments"}
      </button>
      {full && (
        <p className="small muted" role="status">
          Your note is too long to add these. Shorten it, then press again.
        </p>
      )}
    </section>
  );
}
