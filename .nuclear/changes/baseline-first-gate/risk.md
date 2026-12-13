# Risk: Baseline-first test gate and card readiness

- **What an agent may do on its own.** A new reason the daemon refuses to start an author: the project's tests not passing on the unchanged base in the fence. It only ever stops work earlier; it never lets a run, a check or a decision through that was refused before. The stop is typed (`env-baseline`) and says the base commit and why.
- **False stop.** A flaky base test, or a base that is red for a reason the change would fix, now stops the card before the author. A red or not-run result is kept only 30 minutes, then the base runs again. The owner can turn setup off for a project (`setup: off`), which keeps the old path (no base run). Known limit: no per-test comparison and no "run anyway" press yet.
- **Base tests write in the checkout.** They run in the card's own worktree, before the author, only when it holds exactly its commit (run folders aside). Afterwards the daemon restores tracked files and removes new files git does not ignore (`git checkout` and `git clean -f -d` on the checkout, run folders excluded), so the author's change holds nothing the base tests wrote. Ignored files (installed packages, caches) stay, as with the tests after the author today.
- **Kept results.** `~/.controlrod/test-baselines.json` (daemon home, mode 0600, written whole), keyed by base tree, command, the resolved test program and usual runtimes (path, size, modification time), locale variables, OS and a profile version. A kept green base is reused up to 7 days; anyone who can write the daemon home could already change far more. A result is never shared between computers.
- **Cost.** One extra run of the project's tests per new base commit and environment, before the first card on it, capped at half the run's remaining time (at most 15 minutes). Cards on the same base read the kept result; cards starting together wait for one base run. No agent or checker is paid for on a red base.
- **Spec.** `FailureKind` gains `env-baseline`; `TestRun` gains optional `baseline` (`TestBaseline`: outcome, commit, cached). Regenerated. The API keeps only kinds in its own list (work.ts `FAILURE_KINDS`), so until work.ts adds `env-baseline` the run is a plain failed run with the reason in its error, not retried.
- **Readiness.** `controlrod readiness` changes nothing; it starts `true` in the test fence to prove the fence starts. It holds the repository to the default CLI sandbox policy, not the control plane's policy for the project.
- **Trust surfaces:** daemon/internal/runner/, daemon/cmd/controlrod/, spec/, scripts/cr.mjs. Owner's yes to be recorded in ship.md.

## Selected mode

- **Mode:** Standard
- Basis: an earlier, typed refusal on an existing gate, reusing the existing fence and test command; revert restores the old order.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Before an author starts on a card in a checkout, the daemon runs the project's test command on the unchanged base commit in the same fence, or reads a fresh kept result for the same base and environment. A base that fails or cannot run stops the run before the author with failure kind `env-baseline` and a plain reason naming the base commit; nothing is launched. A passing base lets the author start, and the tests after the author carry the base result, so a failure the base also had is said to be there before the change. `controlrod readiness` (and the full `controlrod doctor`) reports the checkout rule, setup programs, test command and fence, and the kept base result for the current repository. Go tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
