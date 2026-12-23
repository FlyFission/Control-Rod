import { useContext, useState } from "react";
import { WorkspaceProjectUser } from "./projects.js";
import { readString, writeString } from "./storage.js";

/**
 * Words typed but not sent, kept so a reload, a closed drawer or a restart never loses them. Each is
 * the signed-in person's own on this browser, goes away once sent, and all of them go when the person
 * signs out (a shared computer keeps nobody's words).
 */
const PREFIX = "cr.draft:";
/** Far longer than any box here takes, so one runaway paste cannot fill the browser's storage. */
const DRAFT_MAX = 20_000;

const draftKey = (user: string | undefined, what: string) => `${PREFIX}${encodeURIComponent(user ?? "")}:${what}`;

function remove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignored: private windows and blocked storage.
  }
}

/** Like useState for a box's text, except that what is typed is still there the next time. */
export function useDraft(what: string): [string, (text: string) => void] {
  const key = draftKey(useContext(WorkspaceProjectUser), what);
  const [held, setHeld] = useState(() => ({ key, text: readString(key) ?? "" }));
  let text = held.text;
  // Another person or another card: their own draft, never the last one's words.
  if (held.key !== key) {
    text = readString(key) ?? "";
    setHeld({ key, text });
  }
  const set = (next: string) => {
    setHeld({ key, text: next });
    if (next.trim() === "") remove(key);
    else if (next.length <= DRAFT_MAX) writeString(key, next);
  };
  return [text, set];
}

/** Forgets every draft on this browser: the person signed out. */
export function clearDrafts(): void {
  try {
    const keys = Object.keys(window.localStorage).filter((k) => k.startsWith(PREFIX));
    for (const k of keys) window.localStorage.removeItem(k);
  } catch {
    // Ignored: private windows and blocked storage.
  }
}
