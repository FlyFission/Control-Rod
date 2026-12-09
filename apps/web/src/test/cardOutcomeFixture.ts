import type { Decision, Finding, PackageView } from "../api/types.js";
import { view } from "./fixtures.js";

/**
 * The real card the owner opened on 2026-12-08: "recommend UI/UX upgrades", a report by Claude, three
 * rounds of an Antigravity pre-check that came back inconclusive with three findings about its own
 * environment, then accept-with-findings. The finding texts follow the real ones; where the brief
 * elided words ("...") the elided part is written out in the same style.
 */
export const D = (c: string) => ({ algorithm: "sha256" as const, value: c.repeat(64) });

export const FINDINGS: Finding[] = [
  {
    id: "F-001",
    severity: "major",
    text: "out/UX-RECOMMENDATIONS.md:214,230: Cited repository file paths, line numbers, commit 3e526ab0, and measurement counts (19, 86, 24, 1110 px, ...) could not be independently verified because no FlyFission/Control-Rod checkout is present in the pre-check workspace. Fix: provide a FlyFission/Control-Rod checkout at the reviewed commit in the checker workspace and re-run node out/work/measure.mjs plus direct source inspection.",
    evidence:
      "Expected a FlyFission/Control-Rod repository checkout (with apps/web and .git) to verify Criterion 2 file:line citations, Criterion 5 commit SHA, and out/work/measure.mjs output. Saw only inputs/ (BRIEF.md, CAPTURE.md, PACKAGE.json, TOOLS.txt, pack/, deliverables/) and scratch/, and git rev-parse --show-toplevel exited 128 (not a git repository).",
    location: { line: 214, path: "out/UX-RECOMMENDATIONS.md" },
    scope_paths: ["out/UX-RECOMMENDATIONS.md", "out/work/round2-checks.log"],
  },
  {
    id: "F-002",
    severity: "major",
    text: "The four repo checks named in the brief (pnpm typecheck, pnpm test, pnpm build, cargo clippy) did not run in the author's sandbox (pnpm EPERM, crates.io denied, listen EPERM), so no exit codes or counts are recorded. Fix: run the four checks in a checkout outside the sandbox and record exit codes and counts.",
    evidence: "out/work/round2-checks.log shows pnpm EPERM on the store, cargo could not reach crates.io (denied), and a listen EPERM from the test server.",
    scope_paths: ["out/work/round2-checks.log"],
  },
  {
    id: "F-003",
    severity: "minor",
    text: "Only the 8-character short SHA is recorded because git failed in the author's sandbox. Fix: run git rev-parse HEAD in the checkout outside the sandbox and record the full 40-character commit.",
    evidence: "out/RESPONSE.md records 3e526ab0 only; the author log shows git exited non-zero inside the sandbox.",
  },
];

const A = (n: number, outcome: "inconclusive") => ({
  schema_version: "0.1.0" as const, id: `CA-${n}`, package_id: "EE7C39E3-UX-REVIEW", package_revision: 0, run_id: `R-C${n}`, round: n,
  checker_runtime: "agy", outcome, counts_as: outcome, started_at: `2026-12-08T0${n}:00:00Z`, finished_at: `2026-12-08T0${n}:10:00Z`, evidence: "run log", seq: n,
});

const art = (path: string, c: string) => ({ path, digest: D(c) });
export const OUTPUTS = [
  art("changes.patch", "1"),
  art("RESPONSE.md", "2"),
  art("UX-RECOMMENDATIONS.md", "3"),
  art("work/measure.log", "4"),
  art("work/round2-checks.log", "5"),
];

const run = (id: string, role: "author" | "pre-check", provider: string, extra: Record<string, unknown> = {}) => ({
  schema_version: "0.1.0" as const, id, package_id: "EE7C39E3-UX-REVIEW", package_revision: 0, role, agent_baseline: role === "author" ? "site-author" : "site-checker", round: 1, status: "succeeded" as const,
  runtime: { kind: "local" as const, provider, model: "any" }, queued_at: "2026-12-08T00:00:00Z", started_at: "2026-12-08T00:01:00Z", finished_at: "2026-12-08T00:20:00Z", ...extra,
});

export const RUNS = [
  run("R-A1", "author", "claude", { checkout: { repo: "FlyFission/Control-Rod", root: "/work", path: "/Volumes/P7/dev/worktrees/cr-ee7c39e3-ux-review", branch: "controlrod/ee7c39e3-ux-review", head: "3e526ab0" + "0".repeat(32) } }),
  run("R-C1", "pre-check", "agy", { queued_at: "2026-12-08T00:30:00Z" }),
];

const pre = {
  schema_version: "0.1.0" as const, package_id: "EE7C39E3-UX-REVIEW", package_revision: 0, output: art("RESPONSE.md", "2"),
  method: "agent-pre-check", verifier: "checker-agy", evidence: [], findings: FINDINGS, outcome: "inconclusive" as const,
};

const base = { id: "EE7C39E3-UX-REVIEW", title: "Recommend UI/UX upgrades" };

/** In verification, the check inconclusive three rounds running, nobody has decided yet. */
export const inconclusiveView = (): PackageView =>
  view({ runs: RUNS, outputs: OUTPUTS, pre_check: pre as never, checker_attempts: [A(1, "inconclusive"), A(2, "inconclusive"), A(3, "inconclusive")] as never }, { ...base, status: "in-verification" });

export const acceptDecision = (): Decision =>
  ({
    schema_version: "0.1.0", id: "DEC-2", package_id: "EE7C39E3-UX-REVIEW", package_revision: 0, kind: "accept-with-findings",
    actor: { kind: "human", id: "mem_ben" }, subject_digest: D("a"), reason: "Accepted with the findings as listed; no note typed.",
    assertion: { credential_id: "c", authenticator_data: "a", client_data_json: "d", signature: "s" }, decided_at: "2026-12-08T19:31:00",
  }) as Decision;

const releaseDecision = (): Decision => {
  const { reason: _reason, ...rest } = acceptDecision();
  return { ...rest, id: "DEC-1", kind: "release", decided_at: "2026-12-08T00:00:00" };
};

/** Accepted during the pre-check; the server tried to open a pull request for an empty patch. */
export const acceptedView = (pull_request?: PackageView["pull_request"]): PackageView => ({
  ...inconclusiveView(),
  package: { ...inconclusiveView().package, status: "accepted" },
  decisions: [releaseDecision(), acceptDecision()],
  pull_request: pull_request ?? { state: "not-opened", detail: 'error: No valid patches in input (allow with "--allow-empty")', at: "2026-12-08T19:31:05Z" },
});
