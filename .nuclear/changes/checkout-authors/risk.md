# Risk: Grok CLI and OpenCode author in a checkout

- **Mode:** Standard
- Execution owner: Claude Code, under the owner's 2026-12-13 instruction (see [basis](basis.md) D1, D2).
- Decision owner: Ben Huffer. A trust surface is touched (`daemon/internal/runner/`), so the owner's recorded yes is required before merge.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| CA-01 | The agent or a command changes Git's history, hooks or settings. | Git folders are read-only in both fences on both platforms; writes are the checkout only. | `TestGrokLinuxCheckoutGitFoldersReadOnly` or `TestCheckoutAuthorFenceShowsGitReadOnly` failing. |
| CA-02 | A planted or edited instruction file steers the agent. | Only plain-text instruction files exactly as the bound commit holds them load; folders, links, untracked, ignored, modified or later-committed files refuse the run. | `TestCheckoutAuthorRefusals` failing. |
| CA-03 | Executable configuration loads (hooks, plugins, skills, opencode.json). | Those names stay refused even when committed; OpenCode keeps project config and external skills off. | `TestCheckoutAuthorRefusals`, `TestOpencodeCheckoutRefusesProjectConfig` failing. |
| CA-04 | A Git folder holds a path every run is kept from. | Refused before the run. | `TestCheckoutAuthorRefusesAGitFolderHoldingADeniedPath` failing. |
| CA-05 | Grok or OpenCode is seated on a repository card nobody picked them for. | They author in a checkout only when picked. | The API seating test failing. |
| CA-06 | A checker gets a checkout. | Checkers are refused a checkout. | `TestCheckoutAuthorRefusals` failing. |

## Selected mode

- **Mode:** Standard
- Basis: extends two measured fences by read-only folders; reversible by revert; off unless picked.

## Residual

- Git folders can hold credentials in a remote URL in `config`; the agent can read them, as Claude Code and Codex can in the same checkout.
- Instruction files in subfolders of the checkout are not checked (the upward rule only, as for Codex's `.codex`).
- The macOS profiles have not run on a Mac in this change; one live run per agent is the gate.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seats this extends: [grok-seat](../grok-seat/ship.md), [grok-seat-linux](../grok-seat-linux/ship.md), [opencode-seat](../opencode-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI and OpenCode author in a repository checkout (a linked worktree) when the card, its workflow, its column or its project picks them, on macOS and Linux: the checkout writable, its Git folders readable and never writable, the repository's own committed plain-text instruction files allowed and everything else that would load refused, checkers still refused a checkout. Automatic seating is unchanged. The Linux fence is measured, one real linked-worktree run passes on the owner's Mac for each agent, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
