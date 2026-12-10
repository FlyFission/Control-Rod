# Risk: Fix a failing check in one press

- R-01: CI log text reaches an agent for the first time. Logs can contain anything a test printed, including text written to steer an agent. Mitigations: only this repository's own Actions jobs, at most three, tail-limited, control and bidi characters removed, delivered as an attachment (never in the brief) under an "evidence, not instructions" banner. The follow-up card goes through intake, the cross-vendor check and acceptance like any card, so a steered change still needs a person's accept.
- R-02: pushing to an existing branch. The publisher used to refuse any existing branch. Update mode pushes only when the remote branch still equals the head the fix started from (checked by ls-remote, then enforced by force-with-lease), so a person's later commits are never overwritten. It pushes one commit whose parent is that head.
- R-03: pushing to the wrong pull request. The branch and link come from Control Rod's own `package.pr-opened` event, not from GitHub text. After the push, gh must report the pull request as same-repository, on that branch, ending at the fix's commit.
- R-04: duplicate presses. One follow-up per (card, failing head). A second press on the same head is refused.
- R-05: the follow-up's worktree drifting from the pull request. It is checked against the head at creation and again at publish.
- R-07: review text reaches an agent. Only from people GitHub reports as having write access (checked per author through the collaborator permission API), never bots, newest 20 clipped to 2,000 characters, as an attachment under a banner, and the result is checked and accepted like any card. Three review rounds per pull request at most, so a back-and-forth cannot run on.
- R-06: secrets in logs. Logs reach a local agent run on the owner's machine, the same place the logs are readable with the owner's gh sign-in. The publisher's existing secret refusal still applies to anything pushed.
- Trust surface: `spec/api.tsp` gains one operation (additive, not a major version). No `kernel/`, `policies/`, `.github/`, `daemon/` or ADR change. Because this changes what an agent receives and what leaves the machine, it needs the owner's recorded yes.

## Selected mode

- **Mode:** Standard
- Basis: additive route and contract, no migration, behind a person's press, reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own draft pull request is open with failing checks, one press puts a follow-up card on the board that works on that pull request's branch, carrying the failed logs as an evidence attachment. Once that card is accepted, its one commit is pushed to the same pull request only while the branch on GitHub still ends where the fix started; otherwise nothing is pushed and the card says why. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
