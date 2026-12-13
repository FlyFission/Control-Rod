/**
 * Cause trending, kept to one sentence: when several cards stopped on the same failure, each says so,
 * because one fix then clears them all and the person looks at the cause, not at each card.
 */

/** The failure with what differs from card to card (ids, digests, numbers, temp names) taken out. */
export function causeKey(detail: string): string {
  return detail
    .toLowerCase()
    .replace(/[0-9a-f]{6,}/g, "#")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .replace(/[.\s]+$/, "")
    .trim();
}

/**
 * Adds "The same reason stopped N other cards." to each failed-run item that shares its cause with
 * another. Only failed runs count: a run a person stopped is not a cause.
 */
export function noteSameCause<T extends { kind?: unknown; detail?: unknown }>(items: T[]): T[] {
  const failed = (it: T) => it.kind === "unfinished" && typeof it.detail === "string" && it.detail.startsWith("Run failed:");
  const counts = new Map<string, number>();
  for (const it of items) if (failed(it)) counts.set(causeKey(String(it.detail)), (counts.get(causeKey(String(it.detail))) ?? 0) + 1);
  return items.map((it) => {
    const others = failed(it) ? (counts.get(causeKey(String(it.detail))) ?? 1) - 1 : 0;
    if (others < 1) return it;
    const said = String(it.detail).replace(/[.\s]*$/, ".");
    return { ...it, detail: `${said} The same reason stopped ${others === 1 ? "1 other card" : `${others} other cards`}, so one fix clears ${others === 1 ? "both" : "them all"}.` };
  });
}
