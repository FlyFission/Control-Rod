# Ship: OpenCode seat

Release decision: **merge on the owner's yes (below)**. The bridge and the Linux fence are measured with a scripted OpenCode; no live run with an OpenCode login has been made, and the macOS profile has not run on a Mac.

## Signature

| Field | Entry |
|---|---|
| Surface | `daemon/internal/runner/` |
| Decision | Merge the OpenCode seat (commit 2 of pull request #337) |
| Question | A Control Rod project chat post listing the pull requests still waiting on the owner's yes to merge, #337 among them; an earlier post told him #337 touches the sandbox (`daemon/internal/runner/`) and needs his recorded sign-off. |
| Answer | Yes. "Yes merge all" |
| Name | Ben Huffer |
| Date | 2026-12-09 03:57 UTC |
| Head when asked | `5cfe0917` |
| Later changes | A merge of `main` (conflicts only in `services/api/test/workflow-spec.test.ts` and `site/src/pages/index.astro`), the generated provider table and `daemon/internal/providermatrix` rule for macOS-and-Linux runtimes, `docs/providers.md`, and this table. The pull request's own changes under `daemon/internal/runner/` are unchanged since the yes; the merge only brings in what `main` already holds there. |
| Recorded by | Claude Code (Opus 5.5), from the owner's message in the project chat, relayed word for word |

## Known limits

- Live run with an OpenCode login not made on either platform (verification E-05); the macOS Seatbelt profile for OpenCode is unmeasured.
- No checkout authoring and no network work; OpenCode checks need an owner override, since it has no vendor family.
- OpenCode's model checks do not count toward the model registry until OpenCode models are registered in `models.json`.
- Builds on the Grok Linux fence change (`grok-seat-linux`); merge that first.
- Rollback: revert. OpenCode returns to listed and switched off; no stored data changes shape.
- Monitoring after merge: the first real OpenCode run on each platform ends with the bridge's result line; a built-in tool or a fence failure stops it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Fence this builds on: [grok-seat-linux](../grok-seat-linux/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode runs author (outside a checkout) and intake work on macOS and Linux on open models, with every built-in tool denied by its own configuration, its four working tools served by Control Rod's bridge under the command fence, and the OpenCode process under the process fence (network only through the egress filter and the tool server, its login readable by it alone). The Linux fence is measured with a scripted OpenCode, a live run with a real OpenCode login passes on macOS and on Linux, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
