# Ship: Grok CLI on Linux

Release decision: **merge on the owner's yes (below)**. The fence is measured on Linux with controls; a live prompt with a Grok login has not been run on Linux.

## Signature

| Field | Entry |
|---|---|
| Surface | `daemon/internal/runner/` |
| Decision | Merge the Grok CLI Linux fence (commit 1 of pull request #337) |
| Question | A Control Rod project chat post listing the pull requests still waiting on the owner's yes to merge, #337 among them; an earlier post told him #337 touches the sandbox (`daemon/internal/runner/`) and needs his recorded sign-off. |
| Answer | Yes. "Yes merge all" |
| Name | Ben Huffer |
| Date | 2026-12-09 03:57 UTC |
| Head when asked | `5cfe0917` |
| Later changes | A merge of `main` (conflicts only in `services/api/test/workflow-spec.test.ts` and `site/src/pages/index.astro`), the generated provider table and `daemon/internal/providermatrix` rule for macOS-and-Linux runtimes, `docs/providers.md`, and this table. The pull request's own changes under `daemon/internal/runner/` are unchanged since the yes; the merge only brings in what `main` already holds there. |
| Recorded by | Claude Code (Opus 5.5), from the owner's message in the project chat, relayed word for word |

## Known limits

- Live qualification with a Grok login on Linux not run yet (verification E-05).
- Unix sockets outside the runtime and temporary folders stay connectable by commands (risk residual).
- As on macOS: no checkout authoring and no network work; commands cannot read the home folder, so tools installed only there are unavailable to them.
- Windows outside WSL2 keeps Grok listed and switched off.
- Rollback: revert. Grok returns to macOS only; no stored data changes shape.
- Monitoring after merge: the first real Grok run on a Linux machine ends with a result line; any fence probe failure stops it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Earlier record: [grok-seat](../grok-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI runs author (outside a checkout), intake and pre-check work on Linux and WSL2 through the same ACP bridge as on macOS, with the two Seatbelt profiles replaced by two bubblewrap sandboxes that keep the same limits: Grok with no network but a relay to the host-allowlist proxy, reading only its named login files, never writing the workspace; each command with no network, no home folder, login or run home, and writes only where the role may write. The fence is measured on Linux with positive and weakened controls, a live prompt qualification passes on a Linux machine with a Grok login, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
