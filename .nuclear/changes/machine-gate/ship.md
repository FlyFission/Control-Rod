# Ship: the project's tests run before the model check

Release decision: **merge to main once the owner's sign-off is recorded below.**

- **Decided:** build it (D1 in [basis](basis.md#owner-decisions), 2026-12-11T18:59:38Z, "Yes, build it"). The design follows that decision; merging is a separate yes.
- **Not claimed:** independent review; a run on a real Mac with a real agent; that this repository's own `pnpm test` passes in the sandbox on macOS. On Linux it does as of 2026-12-12 (after the Turborepo cache fix and the toolchain follow-up): all six turbo tasks, 1,851 API tests, in 2 min 44 s ([evidence](evidence/self-tests-in-fence.txt)). On 2026-12-11 it did not (turbo and initdb shared memory); risk R-03 stays open for macOS until a card run there shows it.

## Signature

| Field | Entry |
|---|---|
| Decision | Merge the pull request that carries this record to main |
| Question | "Merge PR 474 (cards prove their tests ran) and PR 473 (Grok sign-in)?" (decision card in the project thread); design: "Fix #469 by having Control Rod itself run each card's tests?"; macOS loopback: "Let card tests on the Mac use local-only network (127.0.0.1)?" |
| Answer | Ben Huffer tapped "Yes, merge both"; design "Yes, build it"; loopback "Yes, local only" |
| Given | merge 2026-12-12T01:16:27Z; design 2026-12-11T18:59:38Z; loopback 2026-12-12T01:16:26Z |
| Head when asked | `87f9ef0` |
| Later changes | `490a607` Turborepo gets a cache it can write in the test fence (every card is a worktree; without it this repository's tests never start); `be049a2` macOS loopback for card tests, on its own yes above; this Signature table |
| Limit | Covers the pull request as it stands when asked |
| Recorded by | The agent, from the owner's answer. No signature or initials are typed for the owner |

### Follow-up sign-off (R-07, R-08)

| Field | Entry |
|---|---|
| Decision | Merge the follow-up pull request (card tests see the toolchain; no tests means no record) |
| Question | "Merge PR 481 (daemon/internal/runner/ and scripts/cr.mjs) once CI is green?" (decision card in the thread "Hunt bugs in today's rushed changes") |
| Answer | Ben Huffer tapped "Yes, merge when green" |
| Given | 2026-12-12T02:15:07Z |
| Head when asked | `6d6f901` |
| Later changes | this Signature row; a tightening from the automatic Codex review: only Go's and Cargo's own "could not fetch a dependency offline" messages count as not run, never general network errors a failing test may print; from the second Codex review: a folder inside any denied path other than the home folder itself stays hidden, and version-manager lookups run from the home folder (never the checkout) and never follow a program inside the checkout |
| Limit | Covers PR 481 as it stands when asked; merged only on green CI |
| Recorded by | The agent, from the owner's answer |

### Follow-up: a check cannot repeat a not-run result

Asking for a new check of a card whose tests did not run is refused with the reason and what helps (Send back, or accept with findings): the check reads the author run's record, so it could only give the same result. Merged under the owner's standing permission of 2026-12-12T03:47:33Z: "Im going to bed you have my full permission to get all of this done and merge permissions for the next 12 hours" (Ben Huffer, project chat), on green CI.

Follow-up PR 484 (card tests run the installed pnpm instead of fetching the pinned one):

| Field | Entry |
|---|---|
| Decision | Merge PR 484 to main |
| Question | Decision card "Merge PR 484 so card tests use the installed pnpm?" (thread "Test Control Rod end to end"), then the owner's overnight permission |
| Answer | Ben Huffer, in the project chat: "Im going to bed you have my full permission to get all of this done and merge permissions for the next 12 hours" |
| Given | 2026-12-12T03:47:33Z (covers merges until 2026-12-12T15:47Z) |
| Head when asked | `669da3f` |
| Later changes | merged with main after PR 481 changed the same function (both environment additions kept); this Signature table |
| Limit | Covers PR 484 within that window; merged only on green CI |
| Recorded by | The agent, from the owner's words |

Follow-up PR 493 (this repo's own tests pass inside the macOS card test fence):

| Field | Entry |
|---|---|
| Decision | Merge PR 493 to main (packages/check-action/action.yml loop on bash 3.2; scripts/lib/instance.mjs pgrep fallback when ps cannot start) |
| Question | Decision card "Merge PR 493, changing protected files in packages/check-action/action.yml and scripts/lib/instance.mjs?" (thread "Test Control Rod end to end"; asked again because the first card, answered "Yes, merge when green" at 2026-12-13T02:07:57Z, did not name the paths) |
| Answer | Ben Huffer pressed "Yes, change those files" |
| Given | 2026-12-13T02:09:43Z |
| Head when asked | `b12800f` (with the tests of these changes in scripts/test/ and packages/check-action/action.test.mjs) |
| Later changes | this Signature table only |
| Limit | Covers PR 493; merged only on green CI |
| Recorded by | The agent, from the owner's card answer |

Follow-up PR 518 (every pnpm in a card's test run uses the installed version):

| Field | Entry |
|---|---|
| Decision | Merge PR 518 to main (daemon/internal/runner/tests_gate_unix.go writes the fence home's .npmrc; its test) |
| Question | Decision card "Merge PR 518, changing protected daemon/internal/runner/tests_gate_unix.go (and its test)?" (thread "Test Control Rod end to end") |
| Answer | Ben Huffer pressed "Yes, change those files" |
| Given | 2026-12-14T16:17:26Z |
| Head when asked | `c4c55dc` |
| Later changes | merged with main; this Signature table |
| Limit | Covers PR 518; merged only on green CI |
| Recorded by | The agent, from the owner's card answer |

Follow-up PR 521 (this repo's own tests pass inside the macOS card test fence without ps):

| Field | Entry |
|---|---|
| Decision | Merge PR 521 to main (scripts/lib/instance.mjs reads the parent with lsof and the start time from the kernel's process record when ps cannot start; its test in scripts/test/instance-proc.test.mjs) |
| Question | Decision card "Merge PR 521, changing protected scripts/lib/instance.mjs and scripts/test/instance-proc.test.mjs?" (thread "Test Control Rod end to end") |
| Answer | Ben Huffer pressed "Yes, change those files" |
| Given | 2026-12-22T03:13:34Z |
| Head when asked | `c6703bb` |
| Later changes | merged with main; this Signature table |
| Limit | Covers PR 521; merged only on green CI |
| Recorded by | The agent, from the owner's card answer |

Rollback: revert the merge. No migration: the record lives in the run body, and older daemons send none, which behaves as before.

Monitoring after merge: the "Tests passed / failed / did not run" line on cards and in run logs; `package.tests` events by outcome, and how many failed records are sandbox problems rather than tests (R-02); cards that reach three rounds on failed tests (R-03); not-run reasons such as a tool hidden in the home folder, which say where the sandbox keeps a project from testing at all.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

As in [basis](basis.md#exit-criteria).

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
