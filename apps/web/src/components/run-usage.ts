import type { NormalizedEvent } from "../api/types.js";

/**
 * One running total of tokens for a run, from the daemon's recorded usage events, or null when the
 * events cannot give a trustworthy one.
 *
 * - A usage event marked cumulative (Claude's closing result, Antigravity's result) is the whole run's
 *   count, so the latest one replaces everything else; nothing is added to it.
 * - Without one, per-step events are added only for a runtime whose events are known to be one count
 *   per step: Codex reports one `turn.completed` per turn. Claude Code writes one usage block for every
 *   content block of a message, so the same message is counted again and again; while a Claude run is
 *   going its steps cannot be added up, and the total appears when the run reports its own.
 * - Events the daemon had to drop (admission) leave holes, so a sum over them is not shown either.
 */
export function runTokens(events: readonly { event: NormalizedEvent }[], runtime: string): { input: number; output: number } | null {
  let cumulative: { input: number; output: number } | undefined;
  let input = 0;
  let output = 0;
  let seen = false;
  let dropped = false;
  for (const { event: e } of events) {
    if (e.kind === "dropped") dropped = true;
    if (e.kind !== "usage") continue;
    if (e.cumulative) {
      cumulative = { input: e.input_tokens ?? 0, output: e.output_tokens ?? 0 };
      continue;
    }
    seen = true;
    input += e.input_tokens ?? 0;
    output += e.output_tokens ?? 0;
  }
  if (cumulative) return cumulative;
  if (!seen || dropped || runtime !== "codex") return null;
  return { input, output };
}

/** 950, 12.4k, 1.2M. */
export function compactCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 100_000 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export function tokensText(t: { input: number; output: number }): string {
  return `${compactCount(t.input)} in · ${compactCount(t.output)} out`;
}
