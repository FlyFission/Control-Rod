# Plan: Fix a failing check in one press

1. Spec operation, regenerate.
2. fixup.ts with unit tests (`test/fixup.test.ts`): failed checks, log tail, attachment text and every refusal before anything is made.
3. Publisher update mode with tests in `test/publish-checkout.test.ts` against a local bare remote: push on top of the start head, no push when the branch moved, retry recorded as done, no push when the lane is raised.
4. publishClaimed routing and the route.
5. Web button with tests (`components/pull-request-line.test.tsx`).
6. Typecheck, related suites, draft PR, merge with the owner's yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own draft pull request is open with failing checks, one press puts a follow-up card on the board that works on that pull request's branch, carrying the failed logs as an evidence attachment. Once that card is accepted, its one commit is pushed to the same pull request only while the branch on GitHub still ends where the fix started; otherwise nothing is pushed and the card says why. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
