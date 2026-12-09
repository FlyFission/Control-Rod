# Trace: Fix a failing check in one press

| Need | Code | Test |
| --- | --- | --- |
| Only failed checks; job logs only from this repository's Actions | `fixup.ts` failedChecks | `fixup.test.ts` "names only failed checks..." |
| Names cleaned and capped | same | "cleans names and caps how many are read" |
| Log tails bounded and printable | logTail | "keeps only the printable end of a log" |
| Logs as an evidence attachment, never in the instructions | fixupText | "puts the logs in one attachment marked as evidence..." |
| Refuses: not accepted, no pull request, not open, nothing failing, already started | startCheckFix | "startCheckFix refuses before anything is made" (5 tests) |
| Push only on top of the start head; never over others' commits | `repo-publish.ts` pushToPullRequest | `publish-checkout.test.ts` update mode (4 tests) |
| Fix card bound to a different head is not pushed | `work.ts` publishClaimed | code review (one comparison) |
| Review decision read from GitHub's fixed word only | `pr-watch.ts` watchFromFacts | `pr-watch.test.ts` "says a reviewer asked for changes only while open..." |
| Reviews and inline comments parsed, empty and pending dropped | `fixup.ts` reviewItems | `fixup.test.ts` "reads reviews and inline comments in time order..." |
| Only new comments from write-access people, no bots, capped and clipped | reviewToCarry | "carries only new comments from people with write access..." |
| Comments as an attachment, never the card's words | reviewFixText | "puts the comments in one attachment..." |
| Three review rounds; nothing new refuses | startReviewFix | "for review fixes once three rounds are used", "for a review fix with nothing new..." |
| Review button only when changes requested and checks not failing | `PullRequestLine.tsx` | `pull-request-line.test.tsx` "offers a review fix..." |
| One press on the pull request line, only when failing and open | `PullRequestLine.tsx` FixChecksButton | `pull-request-line.test.tsx` "fix the failing checks" (2 tests) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own draft pull request is open with failing checks, one press puts a follow-up card on the board that works on that pull request's branch, carrying the failed logs as an evidence attachment. Once that card is accepted, its one commit is pushed to the same pull request only while the branch on GitHub still ends where the fix started; otherwise nothing is pushed and the card says why. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
