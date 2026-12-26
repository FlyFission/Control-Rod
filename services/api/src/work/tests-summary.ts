import type { Json } from "../work-types.js";

/** The words on a card whose checker could not tell: what happened, what it said, and what the person may do. */
export function inconclusiveDetail(record: Json): string {
  const first = Array.isArray(record.findings) ? record.findings.find((f: Json) => typeof f?.text === "string" && f.text.trim() !== "") : undefined;
  const said = first ? ` It said: ${String(first.text).trim().replace(/\s+/g, " ").slice(0, 200)}` : "";
  return `The checker could not confirm this work.${said} No new agent run was started, because another run cannot change that. Accept with findings if you are satisfied, check again, or Return it to change the request.`;
}

/**
 * The project's tests as the daemon ran them after an author run (spec TestRun; change record
 * machine-gate). A checker gets the deliverables and no repository, so this is the only run of them
 * nobody had to take on an agent's word.
 */
export interface TestRun {
  outcome: "passed" | "failed" | "not-run";
  reason?: string;
  command?: string[];
  chosen_by?: string;
  exit_code?: number;
  duration_ms?: number;
  output_digest?: { algorithm: string; value: string };
  output_tail?: string;
}

/** The test record on an author run's body, or null when the run has none (no checkout, an older daemon). */
export function testsOf(run: Json): TestRun | null {
  const t = run?.tests;
  return t && typeof t === "object" && ["passed", "failed", "not-run"].includes(t.outcome) ? (t as TestRun) : null;
}

const testSeconds = (t: TestRun) => {
  const ms = Number(t.duration_ms ?? 0);
  return ms < 1000 ? "under 1 s" : ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
};

/** The record in one plain line, as the daemon's run log and the card say it. */
export function testsSentence(t: TestRun): string {
  const cmd = (t.command ?? []).join(" ");
  if (t.outcome === "passed") return `Tests passed (${cmd}, ${testSeconds(t)}).`;
  if (t.outcome === "failed") return `Tests failed (${cmd} exited with ${t.exit_code !== undefined ? `status ${t.exit_code}` : "an error"} after ${testSeconds(t)}).`;
  return `Tests did not run: ${t.reason ?? "no reason was given."}`;
}

/** The record as the summary before merge says it: whose run it was, and what it found. */
export function testsLine(t: TestRun | null): string {
  if (!t) return "none on record.";
  return t.outcome === "not-run" ? testsSentence(t) : `${testsSentence(t)} Control Rod ran them after the writer finished.`;
}

/** The finding a test record that is not a pass makes: for the author's next round, or the person. */
export function testsFinding(t: TestRun): Json {
  const tail = String(t.output_tail ?? "").trim();
  return {
    id: "TESTS",
    severity: "major",
    text: t.outcome === "failed"
      ? `${testsSentence(t)} Control Rod ran them after your round, in the same sandbox with no network. Make them pass.`
      : `${testsSentence(t)} Nobody ran the project's tests on this work, so it cannot pass the check on its own.`,
    ...(tail ? { evidence: tail.length > 4000 ? `…${tail.slice(-3990)}` : tail } : {}),
  };
}
