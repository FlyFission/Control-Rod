/**
 * The one rule for how loud a condition is, ISA-101 style: the screen is quiet when all is normal,
 * and colour is kept for the few things that need a person.
 *
 * - alarm (red): work is stuck, or a SCRAM is in force. Nothing moves until someone looks.
 * - attention (amber): a person must act: a decision, an answer, a sign-off.
 * - note (grey, one line): setup or environment information, and readings not taken yet.
 * - quiet: everything else, with no colour at all.
 *
 * Every status notice, legend and reading that shows red or amber takes its level from here, and
 * severity.test.tsx holds the screens to it. Red and amber are never used for a normal state, and a
 * reading that has not come in is never shown as healthy or as zero: it says NO_READING.
 */
export type Severity = "alarm" | "attention" | "note" | "quiet";

/** What is going on, in the words the rule is written in. */
export type Condition =
  /** A SCRAM stops the plant. */
  | "scram"
  /** Work stopped and will not move by itself: a run that ended without a result, a daemon gone silent mid-work. */
  | "stuck"
  /** A person must act: a decision, a question to answer, a sign-off, a check that found problems. */
  | "person-must-act"
  /** The machine is not set up yet: an agent to install or sign in to, a folder a card does not have. */
  | "setup"
  /** A reading that has not come in yet. */
  | "unknown"
  /** Anything else. */
  | "normal";

const RULE: Record<Condition, Severity> = {
  scram: "alarm",
  stuck: "alarm",
  "person-must-act": "attention",
  setup: "note",
  unknown: "note",
  normal: "quiet",
};

export function severityOf(condition: Condition): Severity {
  return RULE[condition];
}

/** The colour token each level paints with; quiet paints with none. */
export const SEVERITY_COLOR: Record<Severity, string | undefined> = {
  alarm: "var(--stuck)",
  attention: "var(--needs)",
  note: "var(--muted)",
  quiet: undefined,
};

/**
 * The older tone names some screens style by (control-room.css, shell.css): alarm is "stuck",
 * attention is "needs", a note is "note" (grey), and quiet is "ok".
 */
export type Tone = "stuck" | "needs" | "note" | "ok";
export function toneOf(severity: Severity): Tone {
  return severity === "alarm" ? "stuck" : severity === "attention" ? "needs" : severity === "note" ? "note" : "ok";
}

/** What a reading that has not come in says, everywhere. Never "healthy", "nominal" or zero. */
export const NO_READING = "No reading yet";
