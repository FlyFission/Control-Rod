# Ship: Baseline-first test gate and card readiness

Release decision: **pending the owner's yes for the trust surfaces daemon/internal/runner/, daemon/cmd/controlrod/, spec/ and scripts/cr.mjs.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |

- Not claimed: a real card through the real fence on macOS (E-03 deferred); work.ts does not yet keep `env-baseline` or hold the project (follow-up).
- Rollback: revert; the tests run once after the author, as before. `~/.controlrod/test-baselines.json` can be deleted at any time.
- Monitoring: the owner's next batch: a red base shows as one fast stop per card with "already fail on the unchanged base commit" and no author spend.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Before an author starts on a card in a checkout, the daemon runs the project's test command on the unchanged base commit in the same fence, or reads a fresh kept result for the same base and environment. A base that fails or cannot run stops the run before the author with failure kind `env-baseline` and a plain reason naming the base commit; nothing is launched. A passing base lets the author start, and the tests after the author carry the base result, so a failure the base also had is said to be there before the change. `controlrod readiness` (and the full `controlrod doctor`) reports the checkout rule, setup programs, test command and fence, and the kept base result for the current repository. Go tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
