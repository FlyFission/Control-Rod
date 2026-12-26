# Ship: Grok CLI and OpenCode author in a checkout

Release decision: **released on the owner's yes (2026-12-13)**. Measured on Linux with probes and git; Grok CLI passed a live linked-worktree run on the owner's Mac.

## Signature

| Field | Entry |
|---|---|
| Surface | `daemon/internal/runner/` |
| Decision | Merge PR #503: Grok CLI and OpenCode as checkout authors when picked, with the protected runner files it changes |
| Question | "Merge PR 503 so Grok CLI and OpenCode can write code in a checkout?" (decision card in the owner's project thread, 2026-12-13, with the protected runner files listed beside it) |
| Answer | Ben Huffer chose "Yes, merge it" at 2026-12-13T19:43:16Z |
| Name | Ben Huffer |
| Date | 2026-12-13 |
| Head when asked | `32e7c947` |
| Later changes | This commit only: the Signature table |
| Recorded by | Claude, from the owner's own choice on the card. No signature or initials are typed for him |

## Known limits

- Grok CLI passed a live checkout run on the owner's Mac (verification E-04). OpenCode has never started on macOS, on `main` either (#505); its checkout path is measured on Linux only and becomes usable on a Mac once #505 lands.
- Off unless picked: automatic seating waits for a passing live run on each fence.
- Repositories that commit `.claude`, `.agents`, `.grok`, `.opencode`, `hooks` or `opencode.json` at the top are refused for these two agents.
- Rollback: revert. No stored data changes shape.
- Monitoring after merge: the first picked run of each agent in a checkout ends with the bridge's result line and a patch; a fence or instruction refusal stops it with a plain reason on the card.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seats this extends: [grok-seat](../grok-seat/ship.md), [grok-seat-linux](../grok-seat-linux/ship.md), [opencode-seat](../opencode-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI and OpenCode author in a repository checkout (a linked worktree) when the card, its workflow, its column or its project picks them, on macOS and Linux: the checkout writable, its Git folders readable and never writable, the repository's own committed plain-text instruction files allowed and everything else that would load refused, checkers still refused a checkout. Automatic seating is unchanged. The Linux fence is measured, one real linked-worktree run passes on the owner's Mac for each agent, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
