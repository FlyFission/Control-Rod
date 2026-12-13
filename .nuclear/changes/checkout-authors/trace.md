# Trace: Grok CLI and OpenCode author in a checkout

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| CK-01 An author runs in a checkout; a checker does not. | adapters, `checkout_author.go` | `TestCheckoutAuthorFenceShowsGitReadOnly`, `TestCheckoutAuthorRefusals` | implemented and tested |
| CK-02 Git folders readable, not writable, by the agent and its commands. | both fences, both platforms | `TestGrokLinuxCheckoutGitFoldersReadOnly` (measured), `TestCheckoutAuthorFenceShowsGitReadOnly` (profiles) | measured on Linux; macOS profile text only |
| CK-03 Instruction-file rule. | `checkoutInstructionRefusal`, `pathsAsCommitted` | `TestCheckoutAuthorRefusals`, `TestOpencodeCheckoutRefusesProjectConfig`, `TestCodexProjectConfigRefusal` | implemented and tested; weakened rule fails 8 cases |
| CK-04 Seated only when picked. | `checkoutAuthorsFor` | `runs.test.ts` "seats Grok CLI or OpenCode as a checkout author only when the card picks it" | implemented and tested; weakened rule fails it |
| CK-05 The app offers them for a repository. | web `CHECKOUT_AUTHORS` | `newwork.test.tsx` | implemented and tested |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seats this extends: [grok-seat](../grok-seat/ship.md), [grok-seat-linux](../grok-seat-linux/ship.md), [opencode-seat](../opencode-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI and OpenCode author in a repository checkout (a linked worktree) when the card, its workflow, its column or its project picks them, on macOS and Linux: the checkout writable, its Git folders readable and never writable, the repository's own committed plain-text instruction files allowed and everything else that would load refused, checkers still refused a checkout. Automatic seating is unchanged. The Linux fence is measured, one real linked-worktree run passes on the owner's Mac for each agent, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
