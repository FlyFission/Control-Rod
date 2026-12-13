# Basis: Baseline-first test gate and card readiness

**Date:** 2026-12-13

The test gate (change record machine-gate) runs the project's tests once after the author. Nothing tells "the base cannot pass on this computer" apart from "the change broke it", so every host problem (Dec 11-13: an offline pnpm pin, a hidden toolchain, locale, shared memory) became a stop on every card after an author run was paid for, and a not-run test still spent a checker run. Host facts are the same for every card on one base and computer, yet were found once per card. The swarm program's autonomy evidence (owner-held, 01-autonomy.md, P1 and P2) ranks a baseline-first gate, cached per environment, as the largest single removal of stops, and a readiness check as the way to find host problems once, before a card.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D-01 | Run a software engineering swarm to make the program better | "You need to make my program better. This can be a software engineering swarm." | 2026-12-13, project timeline | Build the highest-value engine fix from the autonomy evidence | Merging; the trust-surface signature is asked separately |
| D-02 | Base failing or not runnable stops the card before the author, cached per environment; readiness shown in doctor | none: authoring agent's choice, open to the owner | 2026-12-13, swarm lane brief | As built here | A project-level hold in the API, retry on environment change, per-test comparison |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Before an author starts on a card in a checkout, the daemon runs the project's test command on the unchanged base commit in the same fence, or reads a fresh kept result for the same base and environment. A base that fails or cannot run stops the run before the author with failure kind `env-baseline` and a plain reason naming the base commit; nothing is launched. A passing base lets the author start, and the tests after the author carry the base result, so a failure the base also had is said to be there before the change. `controlrod readiness` (and the full `controlrod doctor`) reports the checkout rule, setup programs, test command and fence, and the kept base result for the current repository. Go tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
