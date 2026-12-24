import type { AttentionItem } from "../api/types.js";
import { attentionKey } from "./attention.js";

/**
 * The waiting item to open next: the one after the item opened last, in Inbox order (riskiest first),
 * wrapping at the end. When the last one has been handled, or none was opened, it starts at the top.
 */
export function nextWaiting(items: readonly AttentionItem[], lastKey: string | undefined): AttentionItem | undefined {
  const at = items.findIndex((i) => attentionKey(i) === lastKey);
  return items[(at + 1) % items.length];
}
