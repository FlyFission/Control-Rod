# Plan: Grok CLI and OpenCode author in a checkout

1. `checkout_author.go`: the checkout's Git folders as read-only folders; the instruction-file rule.
2. `adapter_codex.go`: the git check behind `codexProjectConfigRefusal` becomes `pathsAsCommitted`, shared; Codex's messages unchanged.
3. `adapter_grok.go`, `adapter_opencode.go`: no checkout refusal for an author; Git folders, instruction rule, checkout prompt.
4. `grok_bridge.go`, `opencode_bridge.go`, `grok_fence_linux.go`: process fences show `ReadDirs` read-only (command fences already did).
5. `services/api` `runtimes.ts`, `work.ts`: `CHECKOUT_AUTHORS_WHEN_PICKED`; a checkout card seats Grok CLI or OpenCode only when picked.
6. `apps/web`: the author picker offers Grok CLI and OpenCode for a repository.
7. Tests: real linked worktree fixtures; the Linux fence measured with probes and git itself; API seating; web picker.
8. Live: `TestCheckoutAuthorQualification` (one short prompt per agent, real linked worktree) on the owner's Mac.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seats this extends: [grok-seat](../grok-seat/ship.md), [grok-seat-linux](../grok-seat-linux/ship.md), [opencode-seat](../opencode-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI and OpenCode author in a repository checkout (a linked worktree) when the card, its workflow, its column or its project picks them, on macOS and Linux: the checkout writable, its Git folders readable and never writable, the repository's own committed plain-text instruction files allowed and everything else that would load refused, checkers still refused a checkout. Automatic seating is unchanged. The Linux fence is measured, one real linked-worktree run passes on the owner's Mac for each agent, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
