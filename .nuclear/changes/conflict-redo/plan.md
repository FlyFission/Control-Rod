# Plan: Redo a conflicting pull request on the latest code

1. Spec operation; regenerate.
2. `fixup.ts` startRedo and redoOf, with tests against real local repositories.
3. `publishClaimed`: name the replaced pull request and keep the issue.
4. Route, command catalog, plain refusals.
5. Web button with tests.
6. Typecheck, suites, draft PR, at most two review rounds, merge on the owner's yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own pull request is open and conflicts with its base, one press puts a card on the board that starts from the newest base with the old change attached. Once accepted it opens a pull request of its own that names the one it replaces. The old pull request and its branch are never changed. One such card is made per head. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
