import { memo, useDeferredValue, useEffect, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { logParts } from "../../lib/logLinks.js";
import type { Turn, Citation } from "./client.js";

// Follow parent pointers instead of rendering siblings as conversational context.
export function branch(turns: Turn[], leaf?: string) {
  const index = new Map(turns.map(t => [t.turnId, t]));
  const seen = new Set<string>();
  const path: Turn[] = [];
  let t = (leaf !== undefined ? index.get(leaf) : undefined) ?? turns.at(-1);
  while (t && !seen.has(t.turnId)) {
    path.push(t);
    seen.add(t.turnId);
    t = t.parentTurnId ? index.get(t.parentTurnId) : undefined;
  }
  return path.reverse();
}

// No images, embeds or executable diagrams, also while text streams in. Nothing loads by itself.
// A web link opens in its own tab, only on a press, and tells the page nothing about this one.
export const Answer = memo(function Answer({ text, openPlace }: { text: string; openPlace?: ((path: string, line: number) => void) | undefined }) {
  // A long answer may take longer to lay out than the next words take to arrive. Typing stays first.
  const shown = useDeferredValue(text);
  return <div className="chat-answer">
    <Markdown skipHtml remarkPlugins={[remarkGfm]} disallowedElements={["img", "input"]} unwrapDisallowed components={{
      a: ({ href, children }) => /^https?:/i.test(href ?? "") ?
        <a href={href} title={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a> : <>{children}</>,
      // A place in the code, such as `src/app.ts:42`, opens the lines behind it.
      code: ({ children, className }) => {
        const place = openPlace && !className && typeof children === "string" ? codePlace(children) : undefined;
        return place ? <button type="button" className="link chat-place" onClick={() => openPlace!(place.path, place.line)}><code>{children}</code></button>
          : <code className={className}>{children}</code>;
      },
    }}>{shown}</Markdown>
  </div>;
}, (a, b) => a.text === b.text && !a.openPlace === !b.openPlace); // The opener is made anew on each paint and always does the same.

/** `path:line`, or a range or list of lines, of which the first is opened. */
function codePlace(text: string) {
  // One read at another version names it: `src/app.ts@0123456789ab:42`.
  const m = /^(\S+?)(@[0-9a-f]{12})?(:\d+)(?:[-–,]\s?\d+)*$/.exec(text.trim());
  const [part, ...rest] = m ? logParts(m[1]! + m[3]!) : [];
  return part?.kind === "file" && !rest.length ? { path: part.path + (m![2] ?? ""), line: part.line } : undefined;
}

/** What the answer rests on: every look-up, in the order it was made. */
export function Looked({ turn }: { turn: Turn }) {
  const n = turn.looked?.length;
  if (!n) return null;
  return <details className="chat-links"><summary>{n} {n === 1 ? "look-up" : "look-ups"}{turn.about ? " in " + turn.about.name : ""}</summary>
    <ol>{turn.looked!.map((l, i) => <li key={i}>{l}</li>)}</ol>
  </details>;
}

export function References({ citations, open }: { citations: Citation[]; open: (c: Citation) => void }) {
  if (!citations.length) return null;
  return <div className="chat-references">
    {citations.map((c, i) => <button key={i} className="link" onClick={() => open(c)}>[{i + 1}] {c.title} · {c.locator}</button>)}
  </div>;
}

export function CopyAnswer({ text }: { text: string }) {
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!said) return;
    const timer = window.setTimeout(() => setSaid(""), 2000);
    return () => window.clearTimeout(timer);
  }, [said]);
  return <button className="link" onClick={async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Copied");
    } catch { setSaid("Copy failed"); }
  }}><span aria-live="polite">{said || "Copy"}</span></button>;
}
