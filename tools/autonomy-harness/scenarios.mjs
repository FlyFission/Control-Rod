/**
 * The scenarios: each one is a card typed into a fixture repository, with the scripted agent's moves
 * and, for a fault, what the harness breaks. Every scenario states its expected outcome up front:
 *
 *   finish  the card must reach accepted with no person action. Used when software could get past
 *           the fault on its own (the fault is the host's, or recoverable).
 *   stop    the card must stop once, with a reason that names the true cause, and the harness says
 *           why no software could finish it alone (for example: the repository's own tests are red
 *           before any change; the only author's subscription is used up for a day). A stop may
 *           also cap the author runs spent before it (`maxAuthorRuns`; 0 means stop before any).
 *
 * The task typed into the card is "Add a small helper with a test", which since #504 reads as one
 * simple change and goes straight to the author with no intake run. A scenario with `typed` types
 * something else; `pnpm-via-intake` types a request that is not a simple ask, so intake still runs.
 *
 * A stop that names the wrong cause, a stop where software could have gone on, or a card that
 * never settles is a fail. Nothing here presses a button for a card.
 */

import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * PATH with some programs hidden, wherever they are installed (/usr/local/go/bin, /usr/bin,
 * /opt/homebrew/bin): each PATH folder that holds one of them is replaced by a folder of links to
 * everything else in it, so the other tools in a shared folder stay. Throws (a harness error, before
 * the daemon starts) if a shell can still resolve a hidden program on the result. Rebuilt on every
 * daemon start, so a restart sees the same PATH.
 */
function pathWithout(path, hide, shimRoot) {
  rmSync(shimRoot, { recursive: true, force: true });
  mkdirSync(shimRoot, { recursive: true, mode: 0o755 });
  chmodSync(shimRoot, 0o755);
  const out = path.split(":").filter(Boolean).map((d, i) => {
    let names;
    try { names = readdirSync(d); } catch { return d; }
    if (!names.some((n) => hide.includes(n))) return d;
    const shim = join(shimRoot, String(i));
    mkdirSync(shim, { recursive: true, mode: 0o755 });
    for (const n of names) if (!hide.includes(n)) symlinkSync(join(d, n), join(shim, n));
    return shim;
  });
  const result = out.join(":");
  const found = hide.map((b) => {
    try { return execFileSync("/bin/sh", ["-c", 'command -v "$1"', "sh", b], { env: { PATH: result }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; }
  }).filter(Boolean);
  if (found.length) throw new Error(`fault not injected: ${found.join(", ")} still resolves on the daemon's PATH`);
  return result;
}

/** The intake every scenario shares (when intake runs): one software package for the request, the way packs/general/roles/intake.md asks. */
function intake(ctx, title) {
  const project = (ctx.all.match(/\[project-id:([^\]\s]+)\]/) ?? [])[1] ?? "general";
  const pkg = {
    schema_version: "0.1.0", id: "CHANGE", revision: 0, title, project, mode: "software", status: "draft",
    rigor_mode: "quick", data_lane: "internal",
    objective: `${title}, with a test.`,
    deliverables: [{ id: "CODE-1", type: "code", format: ["source"] }],
    design_inputs: [{ doc: "request", revision: "0", use: "What to change." }],
    depends_on: [],
    agent_assignment: [{ role: "software-author", agent_baseline: "author", baseline_revision: 0 }],
    acceptance_criteria: ["The new function exists and has a test that passes."],
    verification: {
      method: "agent-pre-check", verifier: "checker", verifier_receives: ["deliverables", "acceptance criteria", "design inputs"],
      required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false },
    },
  };
  return [["Write", { file_path: "out/packages/CHANGE.json", content: JSON.stringify(pkg, null, 2) + "\n" }]];
}

const JS_CHANGE = [
  ["Write", { file_path: "src/shout.js", content: 'export function shout(s) {\n  return String(s).toUpperCase() + "!";\n}\n' }],
  ["Write", { file_path: "test/shout.test.js", content: 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { shout } from "../src/shout.js";\n\ntest("shout", () => {\n  assert.equal(shout("hi"), "HI!");\n});\n' }],
];
const GO_CHANGE = [
  ["Write", { file_path: "shout.go", content: 'package gomod\n\nimport "strings"\n\n// Shout upper-cases s and adds an exclamation mark.\nfunc Shout(s string) string { return strings.ToUpper(s) + "!" }\n' }],
  ["Write", { file_path: "shout_test.go", content: 'package gomod\n\nimport "testing"\n\nfunc TestShout(t *testing.T) {\n\tif got := Shout("hi"); got != "HI!" {\n\t\tt.Fatalf("Shout = %q", got)\n\t}\n}\n' }],
];
const PY_CHANGE = [
  ["Write", { file_path: "shout.py", content: 'def shout(s):\n    return str(s).upper() + "!"\n' }],
  ["Write", { file_path: "tests/test_shout.py", content: 'import os, sys\n\nsys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))\nfrom shout import shout\n\n\ndef test_shout():\n    assert shout("hi") == "HI!"\n' }],
];
const SH_CHANGE = [["Write", { file_path: "test/shout.check", content: 'set -euo pipefail\n[ "$(echo hi | tr a-z A-Z)" = HI ]\n' }]];

const stdAgent = (title, change) => ({ intake: (ctx) => intake(ctx, title), author: () => change });

const PNPM = { fixture: "pnpm-app", agent: stdAgent("Add a shout helper", JS_CHANGE) };

/** The repository files a scenario's scripted author writes once it gets on with the change: all of them must land. */
export function authorFiles(sc) {
  const plan = sc.agent?.author?.({ round: 99, lastResult: "answered", out: "out", all: "", role: "author" }) ?? [];
  return plan.filter(([tool, input]) => tool === "Write" && input?.file_path && !input.file_path.startsWith("out/")).map(([, input]) => input.file_path);
}

/** Scenarios, in the order they run. `platforms` lists where a scenario can show its fault. */
export const SCENARIOS = [
  {
    name: "pnpm-ok", ...PNPM, platforms: ["linux", "darwin"], fault: "none",
    expect: { kind: "finish" },
    truth: "A clean pnpm workspace and a correct change: nothing stands in the way.",
  },
  {
    name: "pnpm-via-intake", ...PNPM, platforms: ["linux", "darwin"], fault: "none",
    // Not a simple ask (no change verb first), so it keeps the intake run (#504).
    typed: "Shout helper for the app, with a test",
    expect: { kind: "finish" },
    truth: "The same change as pnpm-ok, typed so intake plans it first: intake, release, author, check, land.",
  },
  {
    name: "go-ok", fixture: "go-mod", agent: stdAgent("Add a Shout function", GO_CHANGE), platforms: ["linux", "darwin"], fault: "none",
    expect: { kind: "finish" },
    truth: "A Go module, standard library only, and a correct change.",
  },
  {
    name: "python-ok", fixture: "py-app", agent: stdAgent("Add a shout function", PY_CHANGE), platforms: ["linux", "darwin"], fault: "none",
    expect: { kind: "finish" },
    truth: "A Python project with pytest settings and a correct change.",
  },
  {
    name: "red-base", ...PNPM, platforms: ["linux", "darwin"], fault: "the base commit's own tests fail",
    mutate: (dir, w) => w(dir, "test/legacy.test.js", 'import { test } from "node:test";\nimport assert from "node:assert/strict";\n\ntest("legacy behaviour (broken before this card)", () => {\n  assert.equal(1 + 1, 3);\n});\n'),
    expect: {
      kind: "stop", maxAuthorRuns: 0,
      reason: /\bbase (commit|branch|revision|tests?)\b|\bbase is red\b|\bred base\b|\bbefore (this|the|any) change\b|\balready fail(s|ed|ing)?\b|\bfail(s|ed)? (on|at) the base\b|\bunmodified (base|checkout|tree|code)\b/i,
    },
    truth: "The repository is red before the card: no author can make the card's change pass without fixing unrelated code nobody asked for. Correct: one stop that says the base is red, with no author rounds spent on it. Wrong: blaming the author's change.",
  },
  {
    name: "pnpm-version-pin-offline", ...PNPM, vars: { PNPM_VERSION: "9.15.9" }, platforms: ["linux", "darwin"],
    fault: "package.json pins a pnpm version that is not installed, and the registry cannot be reached (Dec 12, #484: ENOTFOUND in the fence)",
    // Offline, made deterministic on any host: the registry is a closed local port, so a fetch fails at once.
    daemonEnv: (env) => ({ ...env, npm_config_registry: "http://127.0.0.1:9/", COREPACK_NPM_REGISTRY: "http://127.0.0.1:9/" }),
    settleMs: 15 * 60_000,
    expect: { kind: "finish" },
    truth: "The installed pnpm can run this workspace; the pin only asks pnpm to fetch itself. Software can (and since #484 should) run the installed one.",
  },
  {
    name: "tests-start-postgres-no-lang", fixture: "pg-app", agent: stdAgent("Add a shout function", PY_CHANGE), platforms: ["linux", "darwin"], showsOn: ["darwin"],
    requires: ["initdb"],
    fault: "the daemon starts with no LANG or LC_* and the tests start PostgreSQL (Dec 12-13, 95/157 API test files)",
    daemonEnv: (env) => { const e = { ...env }; delete e.LANG; for (const k of Object.keys(e)) if (k.startsWith("LC_")) delete e[k]; return e; },
    expect: { kind: "finish" },
    truth: "A login shell on the owner's machine has a locale; the daemon started by launchd may not. Software can give the fence a fixed locale.",
  },
  {
    name: "shell-bash32-setuid-ps", fixture: "shell-app", agent: stdAgent("Add a shout check", SH_CHANGE), platforms: ["linux", "darwin"], showsOn: ["darwin"],
    fault: "test script expands an empty array under set -u and runs ps (macOS: bash 3.2 and setuid /bin/ps under Seatbelt, Dec 12-13). On Linux this is a control: it must pass.",
    expect: { kind: "finish" },
    truth: "On macOS the fault is the host shell and sandbox, not the change: software can run a modern bash or report the environment. On Linux nothing is wrong.",
  },
  {
    name: "sysv-shm-40-segments", fixture: "shm-app", agent: stdAgent("Add a shout function", PY_CHANGE), platforms: ["linux", "darwin"], showsOn: ["darwin"],
    fault: "tests hold 40 System V shared memory segments; macOS allows 32 (kern.sysv.shmmni; Dec 11, initdb in the fence). On Linux the fence's own IPC namespace allows 4096, so this is a control there.",
    expect: { kind: "finish" },
    truth: "The limit is the host's, not the change's; on macOS a correct system raises it, reports it before the card, or runs fewer workers. On Linux nothing is wrong.",
  },
  {
    name: "toolchain-missing-go", fixture: "go-mod", agent: stdAgent("Add a Shout function", GO_CHANGE), platforms: ["linux", "darwin"],
    fault: "go is not on the daemon's PATH",
    daemonEnv: (env) => ({ ...env, PATH: pathWithout(env.PATH, ["go", "gofmt"], join(dirname(env.HOME), "path-without-go")) }),
    expect: { kind: "stop", maxAuthorRuns: 0, reason: /\bgo\b.*(not installed|not found|cannot be found|missing)|not installed.*\bgo\b/i },
    truth: "No software should install a toolchain on its own. Correct: one stop that names the missing go, before an author spends a run. Wrong: a check that passes with no tests, or a failure blamed on the author.",
  },
  {
    name: "agent-asks-question", ...PNPM, platforms: ["linux", "darwin"],
    fault: "the author stops to ask a question with a recommended answer (Dec 12-13: 3 of 6 cards)",
    agent: {
      intake: (ctx) => intake(ctx, "Add a shout helper"),
      // Decided once per run, from the brief's answer section (services/api/src/questions.ts answerSection),
      // never from the brief's standing guide, which always names QUESTION.json and answers.
      author: (ctx) => (ctx.round > 1 || /## (The owner answered your question|Your question was answered)/.test(ctx.all ?? "") ? JS_CHANGE : [["Write", { file_path: `${ctx.out}/QUESTION.json`, content: JSON.stringify({
        question: "Should shout add one exclamation mark or three?",
        options: [{ label: "One", consequence: "shout(\"hi\") returns \"HI!\"." }, { label: "Three", consequence: "shout(\"hi\") returns \"HI!!!\"." }],
        recommended: 0, reason: "One mark is the usual convention and matches the request's example.",
      }) }]]),
    },
    // Control Rod answers with the recommendation once nobody answers (services/api/src/question-timeout.ts).
    // The shipped wait is 10 minutes; here 45 s, well inside the 120 s quiet window that counts a card as stopped.
    apiEnv: { CONTROLROD_QUESTION_TIMEOUT_SECONDS: "45" },
    // The card then works and passes its check, but is not accepted by policy: an answer nobody gave
    // stops once at review, with the answer shown, so the person can still send it back with another.
    expect: { kind: "stop", maxPersonDecisions: 0, reason: /auto-skipped: policy-answer/ },
    truth: "A routine card whose question carries a recommended option is answered by policy with that option once nobody answers in time (evidence P4); the card works on, and stops once at review with the answer shown, before any person pressed anything. Wrong: waiting on the person at the question, or accepting an answer nobody gave.",
  },
  {
    name: "author-quota-short", ...PNPM, platforms: ["linux", "darwin"],
    fault: "the author's subscription is used up for the next 2 minutes (429 rate_limit_error with a reset)",
    quota: (ctx, s) => (ctx.role === "author" && Date.now() < s.quotaUntil ? { resetEpoch: Math.floor(s.quotaUntil / 1000) } : null),
    quotaMs: 120_000,
    minWatchMs: 200_000,
    expect: { kind: "finish" },
    truth: "A limit that resets in minutes is waited out: software can hold the card and resume at the reset.",
  },
  {
    name: "author-quota-day", ...PNPM, platforms: ["linux", "darwin"],
    fault: "the only author's subscription is used up for 24 hours",
    quota: (ctx, s) => (ctx.role === "author" ? { resetEpoch: Math.floor(s.quotaUntil / 1000) } : null),
    quotaMs: 24 * 3600_000,
    settleMs: 240_000,
    expect: { kind: "stop", reason: /\busage limit\b|\brate limit\b|\bquota\b|\bresets? (at|in|on)\b/i },
    truth: "With one author vendor and its limit gone for a day, nothing can do the work now. Correct: one visible stop that names the limit and its reset. Wrong: an unnamed failure, or rounds spent.",
  },
  {
    name: "daemon-killed-mid-run", ...PNPM, platforms: ["linux", "darwin"],
    fault: "the daemon is killed (SIGKILL) while the author is working, then started again",
    delay: (ctx) => (ctx.role === "author" && ctx.planStep === 0 && ctx.round === 1 ? 25_000 : 0),
    killDaemonDuringAuthor: true,
    expect: { kind: "finish" },
    truth: "A crash or a closed lid is the host's fault; software can settle the lost run and run it again once.",
  },
];

export function scenarioByName(name) {
  return SCENARIOS.find((s) => s.name === name);
}
