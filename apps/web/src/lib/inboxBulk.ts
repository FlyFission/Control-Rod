import { api, explain } from "../api/client.js";
import type { AttentionItem } from "../api/types.js";
import { DECISION_LABEL, decide } from "./decide.js";
import { stalledLine, stalledRun } from "./next.js";
import { type ScramLock, lockedFor } from "./scramLock.js";

export type BulkAction = "run-again" | "close";

export interface BulkResult {
  action: BulkAction;
  done: number;
  /** Cards left as they were, each with why. */
  left: { id: string; title: string; why: string }[];
}

/** One card, as a sentence that ends: why it was left as it was. */
class Left extends Error {}

/**
 * One action on one card, through the same calls a single card uses: the server decides each one and
 * records each one. The card is read first, so a card that moved on since the list was drawn, or that
 * an agent has picked up, is left alone and said so.
 */
async function one(action: BulkAction, item: AttentionItem, of: number, lock: ScramLock): Promise<void> {
  const id = item.package_id!;
  const view = await api.packageView(id);
  const held = lockedFor(lock, view.package.project);
  if (held.locked) throw new Left(held.why);
  if (view.package.revision !== item.package_revision) throw new Left("It changed since this list was drawn.");
  if ((view.runs ?? []).some((r) => r.status === "running")) throw new Left("An agent is working on it now.");
  if (action === "run-again") {
    const run = stalledRun(view.runs, view.package.revision);
    const line = run && stalledLine(run, view.check_blocked);
    if (!run) throw new Left("It is no longer stopped.");
    if (line?.command !== "requeue") throw new Left("Open it: it needs a look before it can run again.");
    await api.requeueRun(id, run.id);
    return;
  }
  const offered = (await api.packageActions(id)).find((a) => a.command === "reject");
  if (!offered?.allowed) throw new Left(offered?.reason ?? "Closing it is not open to you.");
  // A passkey is asked for one card at a time, over that card's own record: never many in a row.
  if (offered.signature !== "none") throw new Left(`Closing it needs your signature. Open it and choose ${DECISION_LABEL.reject}.`);
  await decide({
    packageId: id,
    revision: view.package.revision,
    kind: "reject",
    // What the list showed where it carried a digest: the server refuses if the work changed since.
    shownDigest: item.subject_digest ?? view.subject_digest,
    noPasskey: true,
    reason: of === 1 ? "Closed from the Inbox." : `Closed from the Inbox with ${of - 1} more like it.`,
  });
}

/** One after another, so a slow server is never sent many at once; one refusal never stops the rest. */
export async function runBulk(action: BulkAction, items: readonly AttentionItem[], lock: ScramLock, onProgress: (n: number) => void): Promise<BulkResult> {
  const result: BulkResult = { action, done: 0, left: [] };
  for (const [i, item] of items.entries()) {
    onProgress(i + 1);
    try {
      await one(action, item, items.length, lock);
      result.done++;
    } catch (e) {
      const why = e instanceof Left ? e.message : explain(e, "Control Rod did not accept it.");
      result.left.push({ id: item.package_id!, title: item.title, why });
    }
  }
  return result;
}
