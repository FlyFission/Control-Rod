import type { SigningSteps } from "../../api/types.js";

export type StopStep = "release" | "accept";

/** The steps to save when a person turns "Stop for me" on or off for one step. Others stay as they are. */
export function stopSteps(steps: SigningSteps, step: StopStep, stop: boolean): SigningSteps {
  return { ...steps, [step]: stop ? "click" : "auto" };
}

/**
 * The "Stop for me" switch at the top of a gated board column. Off lets cards pass on their own;
 * on stops them there until the person presses.
 */
export function StopForMe({ step, steps, pending, onChange }: { step: StopStep; steps: SigningSteps; pending: boolean; onChange: (steps: SigningSteps) => void }) {
  const stops = steps[step] !== "auto";
  return (
    <label className="bd-col-stop small" title={stops ? "Cards wait here for you" : "Cards pass here on their own"}>
      <input type="checkbox" checked={stops} disabled={pending} onChange={(e) => onChange(stopSteps(steps, step, e.target.checked))} />
      Stop for me
    </label>
  );
}
