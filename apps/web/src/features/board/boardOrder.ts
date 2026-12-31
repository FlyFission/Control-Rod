import type { BoardCard } from "./useBoardData.js";

/**
 * Attention-first order inside one column: cards marked Needs you or Blocked come first, then the
 * rest, keeping the incoming order inside each group. A card's mark counts only while the stream is
 * live and the card's reads are current; a last-known or unknown card is never promoted, because its
 * mark may already be out of date. Columns fold after a few cards, so this keeps work that waits on a
 * person above the fold. Never mutates the input.
 */
export function attentionFirst<T extends Pick<BoardCard, "next" | "lastKnown">>(
  cards: readonly T[],
  stream: "connecting" | "live" | "unknown",
): T[] {
  const needsYou = (c: T) => stream === "live" && !c.lastKnown && (c.next.tone === "needs" || c.next.tone === "block");
  return [...cards.filter(needsYou), ...cards.filter((c) => !needsYou(c))];
}

/** The displayed line must describe a running agent. Another run on a held card is not enough. */
export function showsRunSpinner(card: Pick<BoardCard, "lastKnown" | "next">, stream: "connecting" | "live" | "unknown"): boolean {
  return stream === "live" && !card.lastKnown && card.next.running === true;
}
