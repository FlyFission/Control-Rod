# Trace: the project's tests run before the model check

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| FR-01 The test command comes from the checkout, one per ecosystem, or none. | `tests_gate.go` `TestCommandFor` | `TestTestCommandForEachEcosystem`, `TestTestCommandForNone` | implemented |
| FR-02 Pass, fail, timeout, stop and every not-run reason are recorded with argv, exit status, duration, output digest and tail. | `tests_gate.go` `RunTests` | `TestRunTestsPassedRecordsCommandDigestAndTail`, `TestRunTestsFailedKeepsTheEndOfALongOutput`, `TestRunTestsTimedOutIsNotRun`, `TestRunTestsStoppedIsNotRun`, `TestRunTestsNotRunReasons` | implemented |
| FR-03 No shell; no program from the checkout by name. | `RunTests`, `lookIn` | `TestRunTestsPassedRecordsCommandDigestAndTail` (argv), `TestRunTestsNeverRunsAProgramFromTheCheckoutByName` | implemented |
| FR-04 Network off and home hidden in the real fence. | `tests_gate_unix.go` | `TestRunTestsInTheRealFenceHasNoNetwork` (with an unfenced control that reaches the listener) | implemented (Linux run; macOS CI runs the same test) |
| FR-05 The daemon runs the tests after a successful author run in a checkout, on the author's work, and reports them. | `daemon.go` `execute`, `runProjectTests` | `TestCheckoutAuthorRunReportsItsTests`, `TestCheckoutAuthorRunTestsOnlyAfterSuccess` | implemented |
| FR-06 Failed tests go back to the author as a counted round, no check spent; after round 3 the card waits on the person. | `work.ts` `finishAuthor`, `buildJob`, office | `tests-gate.test.ts` "sends failed tests back..." | implemented |
| FR-07 Tests that did not run never reach Ready to accept. | `work.ts` `finishPreCheck` | `tests-gate.test.ts` "never lets a card whose tests did not run..." | implemented |
| FR-08 Passed tests reach the checker as an input it can cite. | `work.ts` `buildJob`, `testsSection`; pack briefs | `tests-gate.test.ts` "gives passed tests to the checker..." | implemented |
| FR-09 Cards without a record are unchanged; a record that is not one is refused. | `work.ts` `applyCompletion` | `tests-gate.test.ts` last two cases; the whole API suite | implemented |
| FR-10 One plain line on the card. | `TestsLine.tsx`, drawer, case view | `tests-line.test.tsx` | implemented |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

As in [basis](basis.md#exit-criteria).

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
