# Verification: Fix a failing check in one press

- E-01: `tsc --noEmit` passes for services/api and apps/web.
- E-02: `vitest run test/fixup.test.ts test/publish-checkout.test.ts` (cloud container): 46 tests pass, 14 of them new.
- E-03: web `vitest run src/components/pull-request-line.test.tsx`: 7 pass, 2 new.
- Not covered: a live gh run against GitHub (no GitHub sign-in in the container) and the end-to-end path from press to pushed fix on a real pull request. First live use on the owner's Mac is the proof.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own draft pull request is open with failing checks, one press puts a follow-up card on the board that works on that pull request's branch, carrying the failed logs as an evidence attachment. Once that card is accepted, its one commit is pushed to the same pull request only while the branch on GitHub still ends where the fix started; otherwise nothing is pushed and the card says why. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
