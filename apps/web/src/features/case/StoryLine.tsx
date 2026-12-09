import { memo, useState } from "react";
import { api } from "../../api/client.js";
import type { StoryStep } from "./story.js";

/** Maximum character length shown in a collapsed StoryLine before offering lazy expansion. */
export const STORY_TEXT_CAP = 160;

/** One step of a run story: what the agent said, a tool call with its result, or a notice. */
export const StoryLine = memo(function StoryLine({ step, runEnded = false }: { step: StoryStep; runEnded?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const kind = typeof step.kind === "string" ? step.kind : "notice";
  const rawText = typeof step.text === "string" ? step.text : "";
  const rawDetail = typeof step.detail === "string" && step.detail.length > 0 ? step.detail : undefined;
  const mark = kind === "tool" ? (step.ok === false ? "✕" : step.ok === true ? "✓" : "…") : "";

  const isLongText = rawText.length > STORY_TEXT_CAP;
  const deferDetail = rawDetail !== undefined && (kind === "tool" || rawDetail.length > STORY_TEXT_CAP);
  const collapsible = isLongText || deferDetail;
  const displayText = !expanded && isLongText ? `${rawText.slice(0, STORY_TEXT_CAP).trimEnd()}…` : rawText;

  return (
    <li data-story-seq={step.seq} className={`story-step ${kind}${step.ok === false ? " failed" : ""}`}>
      {mark && (
        <span className="story-mark" aria-label={step.ok === false ? "failed" : step.ok === true ? "succeeded" : "no result reported"}>
          {mark}
        </span>
      )}
      <span className="story-text">{displayText}</span>
      {kind === "tool" && step.ok === undefined && runEnded && <span className="muted small"> No result: the run ended first.</span>}
      {rawDetail && (!deferDetail || expanded) && <span className="muted small"> {rawDetail}</span>}
      {collapsible && (
        <button
          type="button"
          className="btn ghost small"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </li>
  );
});

/** Every event of a run, page by page (2,000 per page, up to the run's limit). */
export async function allRunEvents(packageId: string, runId: string, from = 0) {
  const out: Awaited<ReturnType<typeof api.runEvents>>["events"] = [];
  let after = from;
  for (let page = 0; page < 12; page++) {
    const { events } = await api.runEvents(packageId, runId, after);
    out.push(...events);
    if (events.length < 2000) break;
    after = events.at(-1)!.seq;
  }
  return out;
}
