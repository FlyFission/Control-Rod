# Trace: Redo a conflicting pull request on the latest code

| Need | Code | Test |
| --- | --- | --- |
| Starts at the newest base with the old change attached; old branch unchanged | `fixup.ts` startRedo | `fixup.test.ts` "starts from the newest base..." |
| Refuses without leaving a folder | same | "refuses when ..., and leaves no folder" |
| Never pushes to the old pull request | `fixup.ts` fixupTarget; `work.ts` publishClaimed | "is never taken for a fix..."; `signing-policy.test.ts` "sends a redo card's work to a pull request of its own..." |
| Names what it replaces and keeps the issue | `work.ts` publishClaimed, `fixup.ts` redoOf | same |
| Only the redo button shows on a conflict | `PullRequestLine.tsx` | `pull-request-line.test.tsx` "offers only a redo..." |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own pull request is open and conflicts with its base, one press puts a card on the board that starts from the newest base with the old change attached. Once accepted it opens a pull request of its own that names the one it replaces. The old pull request and its branch are never changed. One such card is made per head. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
