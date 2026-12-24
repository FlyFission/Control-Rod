import type { Run, TestRun } from "../api/types";

/** The test record of the latest author run that has one, or undefined. */
export function latestTests(runs: readonly Run[] | undefined): TestRun | undefined {
  return [...(runs ?? [])].reverse().find((r) => r.role === "author" && r.tests !== undefined)?.tests;
}

function took(ms: number | undefined): string {
  const n = ms ?? 0;
  if (n < 1000) return "under 1 s";
  if (n < 60_000) return `${Math.round(n / 1000)} s`;
  return `${Math.floor(n / 60_000)} min ${Math.round((n % 60_000) / 1000)} s`;
}

/** The record in one plain line, as the run log says it. */
export function testsSentence(t: TestRun): string {
  const cmd = (t.command ?? []).join(" ");
  if (t.outcome === "passed") return `Tests passed (${cmd}, ${took(t.duration_ms)})`;
  if (t.outcome === "failed") return `Tests failed (${cmd} exited with ${t.exit_code !== undefined ? `status ${t.exit_code}` : "an error"} after ${took(t.duration_ms)})`;
  return `Tests did not run: ${(t.reason ?? "no reason was given").replace(/\.$/, "")}`;
}

/**
 * One line on the card: what happened when Control Rod ran the project's tests after the author
 * finished, and whether the change edits those tests (services/api test-changes.ts). A failed or not-run line opens the end of the output. Renders nothing without a record.
 */
export function TestsLine({ runs, findings }: { runs: readonly Run[] | undefined; findings?: readonly { id: string }[] | undefined }) {
  const t = latestTests(runs);
  if (t === undefined) return null;
  const tail = t.output_tail?.trim();
  const edited = findings?.some((f) => f.id === "TEST-CHANGES") === true;
  return (
    <div className="small tests-line" role="status">
      <p className="small">{testsSentence(t)}{edited ? ". This change also edits its tests." : ""}</p>
      {t.outcome !== "passed" && tail ? (
        <details>
          <summary className="small muted">End of the test output</summary>
          <pre className="mono small">{tail}</pre>
        </details>
      ) : null}
    </div>
  );
}
