# Basis: Redo a conflicting pull request on the latest code

**Change slug:** `conflict-redo`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Built, for owner review.

## Mission / need

When other work merges first, a card's pull request can conflict with its base. The card said so, hid its fix buttons and left the person to resolve the branch by hand. Change record `check-fixup` left conflicts out because resolving one in place needs a merge commit, which the one-commit publisher does not build.

The idea of handing a conflict to the agent comes from a public study of n8n's Werk (Apache-2.0); ideas only, no code taken.

## Proposal

1. `services/api/src/fixup.ts` startRedo: for an accepted card with a recorded pull request, reads its state, mergeability, base and head with gh in one call. It refuses unless the pull request is open and GitHub says it conflicts now.
2. It makes a worktree on a new branch from the freshly fetched base, and attaches the pull request's whole change since it left the base as `previous-change.patch`, described as evidence and not instructions.
3. The new card goes through intake, the author, the independent check and acceptance like any card. Its work opens a new pull request on the ordinary publishing path, which is unchanged. The text says which pull request it replaces, and still closes the first card's GitHub issue.
4. The event `package.redo-started` records the old pull request, its head and the new card. It is separate from `package.fixup-started`, which alone makes the publisher push to an existing branch.
5. Route `POST /packages/{id}/redo` (spec op `redo`, additive), command `package.redo`, and a "Redo on the latest code" button in place of the fix buttons while there is a conflict.

## Out of scope

Merge commits and pushes to the old branch. Closing the old pull request. Starting without a press. Work that conflicts while landing in a local repository. `kernel/`, `policies/`, `.github/`, `daemon/`, ADRs untouched.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own pull request is open and conflicts with its base, one press puts a card on the board that starts from the newest base with the old change attached. Once accepted it opens a pull request of its own that names the one it replaces. The old pull request and its branch are never changed. One such card is made per head. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
