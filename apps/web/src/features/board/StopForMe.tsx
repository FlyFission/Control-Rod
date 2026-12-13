import type { SigningSteps } from "../../api/types.js";

export type StopStep = "release" | "accept";

/** The steps to save when a person turns "Stop for me" on or off for one step. Others stay as they are. */
export function stopSteps(steps: SigningSteps, step: StopStep, stop: boolean): SigningSteps {
  return { ...steps, [step]: stop ? "click" : "auto" };
}

/**
 * What each gated column's switch is called. Before work starts it is three-way communication: the
 * agent reads the request back as a plan and the person confirms it once, then the card runs alone.
 */
export const STOP_WORDS: Record<StopStep, { label: string; on: string; off: string }> = {
  release: {
    label: "Three-way",
    on: "Three-way communication is on: each card reads its plan back to you, and starts once you confirm",
    off: "Three-way communication is off: cards start on their own",
  },
  accept: { label: "Stop for me", on: "Cards wait here for you", off: "Cards pass here on their own" },
};

/**
 * The switch at the top of a gated board column. Off lets cards pass on their own; on stops them
 * there until the person presses.
 */
export function StopForMe({ step, steps, pending, onChange }: { step: StopStep; steps: SigningSteps; pending: boolean; onChange: (steps: SigningSteps) => void }) {
  const stops = steps[step] !== "auto";
  const words = STOP_WORDS[step];
  return (
    <label className="bd-col-stop small" title={stops ? words.on : words.off}>
      <input type="checkbox" checked={stops} disabled={pending} onChange={(e) => onChange(stopSteps(steps, step, e.target.checked))} />
      {words.label}
    </label>
  );
}
