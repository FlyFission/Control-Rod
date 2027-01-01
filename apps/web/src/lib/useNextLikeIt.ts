import { useEffect, useRef, useState } from "react";
import type { AttentionItem } from "../api/types.js";
import { attentionKey } from "./attention.js";
import { type InboxGroup, opensInPanel } from "./inboxGroups.js";

export interface NextLikeIt {
  /** The card the side panel shows, or null. */
  openId: string | null;
  /** Set when the open card is one the last one's settling opened by itself. */
  movedOn: { title: string; left: number } | null;
  open: (id: string) => void;
  close: () => void;
}

/**
 * One card open at a time out of what waits on the person. When the open card is settled it leaves
 * the Inbox: the next one like it opens, and after the last the panel closes. A card that was not
 * waiting when it was opened simply stays open.
 */
export function useNextLikeIt(items: readonly AttentionItem[] | undefined, groups: readonly InboxGroup[]): NextLikeIt {
  const [at, setAt] = useState<{ id: string; listed: boolean } | null>(null);
  const [movedOn, setMovedOn] = useState<{ title: string; left: number } | null>(null);
  const listed = (id: string) => items?.some((i) => i.package_id === id) ?? false;
  const settled = at !== null && at.listed && items !== undefined && !listed(at.id);
  // The open card's group as it was last seen, since the card is gone from the list by the time it is needed.
  const beside = useRef<readonly AttentionItem[]>([]);
  const openGroup = at === null ? undefined : groups.find((g) => g.items.some((i) => i.package_id === at.id));
  useEffect(() => {
    if (openGroup) beside.current = openGroup.items;
  });
  useEffect(() => {
    if (!settled || at === null) return;
    const was = beside.current;
    const n = was.findIndex((i) => i.package_id === at.id);
    const still = [...was.slice(n + 1), ...was.slice(0, Math.max(n, 0))].filter(
      (i) => i.package_id !== at.id && opensInPanel(i) && items?.some((now) => attentionKey(now) === attentionKey(i)),
    );
    const next = still[0];
    setAt(next?.package_id ? { id: next.package_id, listed: true } : null);
    setMovedOn(next ? { title: next.title, left: still.length } : null);
  }, [settled, at, items]);
  useStrayClickGuard(movedOn);
  return {
    openId: settled ? null : (at?.id ?? null),
    movedOn,
    open: (id) => {
      setMovedOn(null);
      setAt({ id, listed: listed(id) });
    },
    close: () => {
      setMovedOn(null);
      setAt(null);
    },
  };
}

/** How long after the next card opens by itself a click in it is ignored. */
const STRAY_CLICK_MS = 1000;

/**
 * The next card opens where the last one's buttons were, so a second click meant for the last card
 * could accept or close this one. For a moment after it opens by itself, a click inside it does nothing.
 */
function useStrayClickGuard(movedOn: object | null) {
  useEffect(() => {
    if (!movedOn) return;
    const swallow = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(".bd-drawer")) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const stop = () => window.removeEventListener("click", swallow, true);
    window.addEventListener("click", swallow, true);
    const timer = window.setTimeout(stop, STRAY_CLICK_MS);
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [movedOn]);
}
