# Basis: Fix a failing check in one press

**Change slug:** `check-fixup`
**Owner:** Ben Huffer
**Date:** 2026-12-09
**Status:** Built, for owner review.

## Mission / need

Accepted cards open a draft pull request, and the card now says when its checks fail (pr-watch, failing check names). The owner then had to read the logs, write a new card by hand and move the fix onto the pull request himself. Step 4 of the 2026-12-09 upgrade plan (reviewed by Grok and Antigravity) makes that one press.

## Proposal

1. `services/api/src/fixup.ts` startCheckFix: for an accepted card with a `package.pr-opened` event, reads the pull request's state and check rollup with gh. It refuses unless the pull request is open and has a failing check, then reads the head commit. It allows one follow-up per failing head.
2. It reads at most three failed GitHub Actions job logs from this repository only, keeps the last 200 lines or 16,000 bytes of each, strips control and bidi characters, and attaches them as `failed-checks.txt` under a banner saying the file is evidence, not instructions.
3. It makes a worktree on a new local branch from `origin/<pull request branch>`, checks it starts at exactly the pull request's head, and creates the follow-up capture bound to it. The event `package.fixup-started` on the original card records the pull request, its branch and the head.
4. `work.ts` publishClaimed: when the accepted card is a fix-up, the publisher runs in update mode on the recorded branch. It refuses if the card's checkout did not start at the recorded head.
5. `repo-publish.ts` update mode: builds the same one commit as always. It pushes only if the remote branch is the recorded head, using `--force-with-lease=<branch>:<head>` so a concurrent push loses the race safely. A retry where the remote already equals the fix commit is recorded as done. It then confirms through gh that the pull request is from this repository, names this branch and ends at the fix's commit.
7. Review comments (step 5 of the plan, a second PR under this record): pr-watch reads GitHub's fixed review decision word; on `CHANGES_REQUESTED` the pull request line offers "Fix from review comments". `POST /packages/{id}/fix-review` reads the pull request's reviews and inline comments since the last review fix. It keeps only authors whose repository permission is admin, maintain or write, never bots, the newest 20, each clipped to 2,000 characters, and attaches them as `review-comments.txt` under a banner. At most three review fixes per pull request.
6. Route `POST /packages/{id}/fix-checks` (spec op `fixChecks`, additive), command `package.fixup` in the catalog, and a "Fix the failing checks" button on the pull request line.

## Out of scope

Replying to or resolving review threads on GitHub. Merge conflicts (fixing them needs a merge commit, which the one-commit publisher does not build). Starting a fix without a press. Pull requests Control Rod did not open. Logs from checks outside GitHub Actions for this repository (named, not read).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own draft pull request is open with failing checks, one press puts a follow-up card on the board that works on that pull request's branch, carrying the failed logs as an evidence attachment. Once that card is accepted, its one commit is pushed to the same pull request only while the branch on GitHub still ends where the fix started; otherwise nothing is pushed and the card says why. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
