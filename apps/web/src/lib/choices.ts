/**
 * The choices an author says it made that the card did not settle (CHOICES.json, written under the
 * brief's "Choices you made" section; services/api/src/questions.ts CHOICES_GUIDE). The file is the
 * agent's own text: it is shown as plain text, clipped, at most three, and anything malformed is dropped.
 */
export const CHOICES_FILE = "CHOICES.json";
export const MAX_CHOICES = 3;

export interface AgentChoice {
  choice: string;
  ifWrong?: string;
}

const clip = (v: unknown, n: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");

/** The choices in a CHOICES.json body; an empty list when there are none or the file is not one. */
export function parseChoices(text: string): AgentChoice[] {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return [];
  }
  const list = v && typeof v === "object" && Array.isArray((v as { choices?: unknown }).choices) ? (v as { choices: unknown[] }).choices : [];
  const out: AgentChoice[] = [];
  for (const item of list) {
    if (out.length >= MAX_CHOICES) break;
    if (!item || typeof item !== "object") continue;
    const choice = clip((item as { choice?: unknown }).choice, 300);
    if (!choice) continue;
    const ifWrong = clip((item as { if_wrong?: unknown }).if_wrong, 300);
    out.push(ifWrong ? { choice, ifWrong } : { choice });
  }
  return out;
}

/** The note a send back carries when the person says one choice is wrong. */
export function wrongChoiceNote(c: AgentChoice): string {
  return `This choice is wrong: "${c.choice}". `;
}

/** The output that holds the choices, when the run delivered one at the top level. */
export function choicesOutput<T extends { path: string }>(outputs: readonly T[]): T | undefined {
  return outputs.find((o) => o.path.replace(/^\.?\/+/, "") === CHOICES_FILE);
}
