import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "../../api/client.js";
import { isVisible, liveFallback } from "../../lib/live.js";
import { planStep, planStepText } from "../../lib/planStep.js";

/**
 * How often a running card reads its run's log again for the plan when the event stream is down.
 * While it is live, the stream's run-log frames carry each new line into this shared read.
 */
export const PLAN_POLL_MS = 20_000;

/**
 * "Step 2 of 5: Writing tests" under a running card's status line, from the plan the agent last
 * wrote in its run log. It shares the run log's read (one cache entry per run) and shows nothing
 * until the agent has written a plan, or when the log cannot be read.
 */
export function PlanStepLine({ packageId, runId }: { packageId: string; runId: string }) {
  const log = useQuery({
    queryKey: ["runlog", packageId, runId],
    queryFn: () => api.runLog(packageId, runId),
    refetchInterval: () => (isVisible() ? liveFallback(PLAN_POLL_MS) : false),
    retry: false,
  });
  const step = useMemo(() => (log.data ? planStep(log.data.lines) : undefined), [log.data]);
  if (!step) return null;
  const text = planStepText(step);
  return (
    <p className="bd-plan-step small" title={step.text || undefined}>
      {/* One mark per step, so progress reads at a glance; a long plan keeps the words alone. */}
      {step.total <= 12 && (
        <span className="bd-plan-meter" aria-hidden="true">
          {Array.from({ length: step.total }, (_, i) => (
            <span key={i} data-done={i + 1 < step.step || undefined} data-now={i + 1 === step.step || undefined} />
          ))}
        </span>
      )}
      <span className="bd-plan-text">{text}</span>
    </p>
  );
}
