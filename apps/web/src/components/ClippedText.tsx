import { useState } from "react";

/**
 * A log line can be 256 KB with no newline in it. Put that in the page whole and the browser stalls
 * laying it out, so anything shown from the agent's own output starts at its first characters, and
 * the rest is drawn only when the reader asks for it.
 */
export const SHOW_CHARS = 4000;

/** The first `n` characters of `text`, never ending inside a surrogate pair. */
export function headOf(text: string, n = SHOW_CHARS): string {
  if (text.length <= n) return text;
  const lead = text.charCodeAt(n - 1);
  return text.slice(0, lead >= 0xd800 && lead <= 0xdbff ? n - 1 : n);
}

/** "3,200 characters", "256 KB": how big the hidden text is, in words a reader can weigh. */
export function sizeWords(chars: number): string {
  return chars >= 10 * 1024 ? `${Math.round(chars / 1024).toLocaleString("en-US")} KB` : `${chars.toLocaleString("en-US")} characters`;
}

/**
 * The name a screen reader gets for the button that opens or closes long text. It starts with the
 * visible label and says what it opens, so a log with many of them is not a row of the same name.
 */
export function moreName(open: boolean, chars: number, what: string): string {
  return open ? `Show less ${what}` : `Show all ${sizeWords(chars)} ${what}`;
}

/** Text that starts at its first `limit` characters, with a button for the rest. Short text is drawn as it is. */
export function ClippedText({ text, limit = SHOW_CHARS, what = "of this line" }: { text: string; limit?: number; what?: string }) {
  const [all, setAll] = useState(false);
  if (text.length <= limit) return <>{text}</>;
  return (
    <>
      {all ? text : headOf(text, limit)}
      {!all && "… "}
      <button type="button" className="btn ghost small ct-more" aria-expanded={all} aria-label={moreName(all, text.length, what)} onClick={() => setAll((v) => !v)}>
        {all ? "Show less" : `Show all ${sizeWords(text.length)}`}
      </button>
    </>
  );
}
