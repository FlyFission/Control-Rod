# Ship: Baseline-first test gate and card readiness

Release decision: **pending the owner's yes for the trust surfaces daemon/internal/runner/, daemon/cmd/controlrod/, spec/ and scripts/cr.mjs.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |

- Not claimed: a real card through the real fence on macOS (E-03 deferred); the API does not hold the project on a red base (follow-up).
- Rollback: revert; the tests run once after the author, as before. `controlrod readiness --forget` (or deleting `~/.controlrod/test-baselines.json`) drops kept results at any time.
- Monitoring: the owner's next batch: a red base shows as one fast stop per card with "already fail on the unchanged base commit" and no author spend; a slow or unsandboxable base shows as a note and the author starts.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Before an author starts on a card in a checkout, the daemon runs the project's test command on the unchanged base commit in the same fence, or reads a fresh kept result for the same base and environment. A base whose tests really fail (an exit status), or that this computer's toolchain cannot run (a missing or hidden program, status 126 or 127, a package the offline sandbox could not fetch), stops the run before the author with failure kind `env-baseline` and a plain reason naming the base commit; nothing is launched. A timeout, a stop or a sandbox error is no base result: the author starts with a note and nothing is kept. Only passes and real failures are kept, never after a setup step that did not install; a rerun of the same card never reuses its own kept failure, and `controlrod readiness --forget` drops kept results. A passing base lets the author start, and the tests after the author carry the base result, so a failure after the author is said to be on a base that passed, without claiming the change caused it. The card shows the daemon's reason. `controlrod readiness` (and the full `controlrod doctor`) reports the checkout rule, setup programs, test command and fence under the author's default policy, and the newest kept base result for the current tree and command. Go tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
