import type { AttentionItem } from "../api/types.js";
import { plainItem } from "./plainError.js";

/**
 * Inbox items that ask for the same thing for the same reason, so one press can handle all of them:
 * ten cards stopped by one usage limit are one thing to settle, not ten.
 */
export interface InboxGroup {
  key: string;
  /** What the items ask, in the words of their tag ("Did not finish"). */
  label: string;
  /** The reason every item shares, said once for the group; absent when the items differ. */
  detail?: string;
  items: AttentionItem[];
}

/** The server's note that other cards stopped for the same reason: the group's own count says it. */
const SAME_REASON = / The same reason stopped [\s\S]*$/;

/** What an item says, without the count of others like it. */
export const itemReason = (item: AttentionItem): string => plainItem(item).detail.replace(SAME_REASON, "");

/** Kinds where the reason is what makes two items alike; the rest are alike by what they ask. */
const BY_REASON: ReadonlySet<AttentionItem["kind"]> = new Set(["unfinished", "lost", "permission"]);

/** Groups in the order the server ranked their first item, so the riskiest group stays on top. */
export function groupItems(items: readonly AttentionItem[]): InboxGroup[] {
  const groups = new Map<string, InboxGroup>();
  for (const item of items) {
    const label = plainItem(item).label;
    const key = `${item.kind}|${label}|${BY_REASON.has(item.kind) ? itemReason(item) : ""}`;
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { key, label, items: [item] });
  }
  return [...groups.values()].map((g) => {
    const reason = itemReason(g.items[0]!);
    return reason && g.items.every((i) => itemReason(i) === reason) ? { ...g, detail: reason } : g;
  });
}

/** A run that may still be going: only its run log can settle it, one at a time. */
const outcomeUnknown = (item: AttentionItem) => item.kind === "lost" && item.risk.label === "Outcome unknown";

/** Whether the card can be closed from the list. */
export const canClose = (item: AttentionItem): boolean => item.package_id !== undefined && item.kind !== "scram" && !outcomeUnknown(item);

/** Whether the item stands for a run that ended and can be queued again. */
export const canRunAgain = (item: AttentionItem): boolean => canClose(item) && (item.kind === "unfinished" || item.kind === "lost");

/** Whether the side panel can settle it; the rest need the page their link names. */
export const opensInPanel = (item: AttentionItem): boolean => item.package_id !== undefined && item.kind !== "confirm" && item.kind !== "scram" && !outcomeUnknown(item);
