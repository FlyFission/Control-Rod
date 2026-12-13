import type { SigningSteps } from "../api/types.js";

export type SigningPreset = "light" | "balanced" | "everything";
export type StepMode = "auto" | "click" | "passkey";

/**
 * The three presets, in the words the Setup page shows. Balanced is the default for new projects:
 * nothing is accepted or handed over without the person's passkey. Light is a choice the person
 * makes on purpose, and its words say plainly that it starts and accepts work on its own.
 */
export const SIGNING_PRESETS: readonly { id: SigningPreset; label: string; detail: string; steps: SigningSteps }[] = [
  {
    id: "light",
    label: "Light",
    detail:
      "Cards start on their own, and work that passes its check is accepted and handed over on its own. You are not asked to sign either. Your passkey is only for big things: these settings, deleting a project, restarting after a SCRAM.",
    steps: { release: "auto", accept: "auto", return: "click", reject: "click" },
  },
  {
    id: "balanced",
    label: "Balanced",
    detail: "Cards start on their own. You sign each accept with your passkey before the work is handed over.",
    steps: { release: "auto", accept: "passkey", return: "click", reject: "click" },
  },
  {
    id: "everything",
    label: "Everything",
    detail: "You press and sign every release, accept, return and reject.",
    steps: { release: "passkey", accept: "passkey", return: "passkey", reject: "passkey" },
  },
];

/** The preset a new project starts at. The server's own default (signing-policy.ts) says the same. */
export const DEFAULT_SIGNING_PRESET: SigningPreset = "balanced";

/** The preset with this id. */
export function signingPreset(id: SigningPreset): (typeof SIGNING_PRESETS)[number] {
  return SIGNING_PRESETS.find((p) => p.id === id)!;
}

/** What every step is when no settings are saved, or on Nuclear-grade work: signed with the passkey. */
export const ALL_SIGNED: SigningSteps = signingPreset("everything").steps;

/**
 * A step as the person meets it: the setting's mode, or "sign" while it is not yet known whether a
 * signed step takes a passkey or a press (the session is still being read). "sign" never names the passkey.
 */
export type MetMode = StepMode | "sign";
export type MetSteps = { [K in keyof SigningSteps]: SigningSteps[K] | "sign" };

const RELEASE_WORDS: Record<MetMode, string> = {
  auto: "It starts on its own once the plan is drafted",
  click: "It starts when you press Release",
  passkey: "Nothing starts until you sign its release with your passkey",
  sign: "Nothing starts until you approve its release",
};

const ACCEPT_WORDS: Record<MetMode, string> = {
  auto: "work that passes its check is accepted and handed over on its own",
  click: "you press Accept before the work is handed over",
  passkey: "you sign each accept with your passkey before the work is handed over",
  sign: "you accept it before the work is handed over",
};

/**
 * One sentence on how a routine card goes under a project's signing steps: who starts it, and who
 * accepts it. Pass ALL_SIGNED where no settings are saved or the work is Nuclear-grade, since the
 * server then asks for the passkey at every step.
 */
export function cardFlowLine(steps: MetSteps): string {
  return `${RELEASE_WORDS[steps.release]}, and ${ACCEPT_WORDS[steps.accept]}.`;
}

/** Safety and Material grades: the server signs their decisions with an attested key, whatever the settings (authority.ts highConsequence). */
export function isHighConsequence(grade: string | undefined): boolean {
  return grade === "safety" || grade === "material";
}

/**
 * The steps as a person meets them. While passkeys are off (the session says "off"), the server takes
 * a press for every step its settings sign with a passkey, so the words say "press", not "passkey".
 * Until the session is read, a signed step says "sign" (neutral words). High-consequence work
 * (Safety or Material grade) is signed at every step whatever the setting or the project's policy,
 * as the server requires (work.ts packageActions mustSign, signing-policy.ts), so it is never relaxed.
 */
export function stepsAsMet(steps: SigningSteps, passkeys: "on" | "off" | undefined, opts: { highConsequence?: boolean } = {}): MetSteps {
  if (opts.highConsequence) return ALL_SIGNED;
  if (passkeys === "on") return steps;
  const as: MetMode = passkeys === "off" ? "click" : "sign";
  const met = <M extends StepMode>(m: M): Exclude<M, "passkey"> | "click" | "sign" => (m === "passkey" ? (as as "click" | "sign") : (m as Exclude<M, "passkey">));
  return { release: met(steps.release), accept: met(steps.accept), return: met(steps.return), reject: met(steps.reject) };
}

/** The slice of a workspace project these helpers read. */
type SigningProject = {
  mode?: string;
  signing?: { steps: SigningSteps } | undefined;
  effective_signing?: { source: "own" | "default" | "factory" | "none"; steps?: SigningSteps | undefined; signer_valid?: boolean | undefined } | undefined;
};

/**
 * Which signed policy governs the project's routine cards: its own, the owner's default for every
 * project without one, the factory Light default (passkeys off, nothing signed), or none. The server says (effective_signing); a project listed without it
 * (an older server) counts only its own saved settings.
 */
export function signingSource(project: SigningProject): "own" | "default" | "factory" | "none" {
  if (project.mode === "nuclear-grade") return "none";
  const e = project.effective_signing;
  // A governing policy whose signer's passkey was revoked governs nothing: every step is signed.
  if (e) return e.signer_valid === false ? "none" : e.source;
  return project.signing ? "own" : "none";
}

/**
 * The signing steps the server applies to a project's routine cards: the governing policy's (its
 * own, else the owner's default), or every step signed when none governs, its signer's passkey was
 * revoked, or the project is Nuclear-grade.
 */
export function projectSteps(project: SigningProject): SigningSteps {
  if (project.mode === "nuclear-grade") return ALL_SIGNED;
  const e = project.effective_signing;
  if (e) return e.source !== "none" && e.signer_valid !== false && e.steps ? e.steps : ALL_SIGNED;
  return project.signing?.steps ?? ALL_SIGNED;
}

export const STEP_LABEL: Record<keyof SigningSteps, string> = {
  release: "Start a card (release)",
  accept: "Accept work that passed its check",
  return: "Send a card back",
  reject: "Close a card",
};

export const MODE_LABEL: Record<StepMode, string> = {
  auto: "On its own",
  click: "A click",
  passkey: "Passkey",
};

/** Which modes each step may take: send-back and reject always need a person. */
export const STEP_MODES: Record<keyof SigningSteps, readonly StepMode[]> = {
  release: ["auto", "click", "passkey"],
  accept: ["auto", "click", "passkey"],
  return: ["click", "passkey"],
  reject: ["click", "passkey"],
};

export function presetOf(steps: SigningSteps): SigningPreset | "custom" {
  return SIGNING_PRESETS.find((p) => (Object.keys(p.steps) as (keyof SigningSteps)[]).every((k) => p.steps[k] === steps[k]))?.id ?? "custom";
}

const SIGNED_TODAY_KEY = "cr.passkey-steps";

/**
 * Counts the card steps this person signed with a passkey today, kept in this browser only. After
 * three in a day, the prompt under the buttons offers to let that kind of step go on its own.
 */
export function noteSigned(kind: string, now = new Date()): number {
  const day = now.toISOString().slice(0, 10);
  try {
    const raw = JSON.parse(localStorage.getItem(SIGNED_TODAY_KEY) ?? "{}") as { day?: string; counts?: Record<string, number> };
    const counts = raw.day === day ? (raw.counts ?? {}) : {};
    counts[kind] = (counts[kind] ?? 0) + 1;
    localStorage.setItem(SIGNED_TODAY_KEY, JSON.stringify({ day, counts }));
    return counts[kind];
  } catch {
    return 0;
  }
}

export function signedToday(kind: string, now = new Date()): number {
  try {
    const raw = JSON.parse(localStorage.getItem(SIGNED_TODAY_KEY) ?? "{}") as { day?: string; counts?: Record<string, number> };
    return raw.day === now.toISOString().slice(0, 10) ? (raw.counts?.[kind] ?? 0) : 0;
  } catch {
    return 0;
  }
}

/**
 * The one quiet line under a decision that will ask for a passkey: why it asks, and where to
 * change it. After three signed steps of one kind today it asks whether to let them go.
 */
export function passkeyHint(kind: string, label: string, preset: string | undefined, count: number): string {
  if (count >= 3) return `You've signed ${count} ${label.toLowerCase()}s today. Let these go without a passkey?`;
  if (!preset) return "Asks for your passkey because this project has no signing settings yet.";
  return `Asks for your passkey because your settings sign ${label.toLowerCase()}.`;
}
