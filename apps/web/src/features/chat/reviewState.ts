import type { NextWork } from "./nextWork.js";

/** A navigation hint for this session only. Opening a card never records a review or decision. */
export interface SeenTask {
  revision: number;
  kind: string | undefined;
  askingRun?: string;
  digest: string | undefined;
}

export function observation(row: NextWork): SeenTask | undefined {
  if (row.state === "stale") return;
  const digest = row.item?.subject_digest;
  return {
    revision: row.task.revision,
    kind: row.item?.kind,
    ...(row.item?.kind === "question" && row.item.question?.run_id ? { askingRun: row.item.question.run_id } : {}),
    digest: digest ? digest.algorithm + ":" + digest.value : undefined,
  };
}

export function changeNote(previous: SeenTask | undefined, current: SeenTask | undefined) {
  if (!previous || !current) return;
  if (previous.revision !== current.revision) return "Revision changed from " + previous.revision + " to " + current.revision;
  if (previous.kind && current.kind && previous.kind !== current.kind) return "Decision requested has changed";
  if (previous.askingRun && current.askingRun && previous.askingRun !== current.askingRun)
    return "The agent asked a new question";
  if (previous.kind && previous.kind === current.kind && previous.digest && current.digest && previous.digest !== current.digest)
    return "Review evidence changed";
}
