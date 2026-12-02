# Ship: OpenCode Go as a confined seat

Release decision: **ready for owner review, CI, and live macOS qualification.**

- **Proposed:** open a pull request on `feat/opencode-go-seat` for CI verification (`go`, `rust`, `typescript`, `python`, `licenses`, `change-records`, `sbom`, and `daemon-macos`) and owner review.
- **Not claimed:** live macOS Seatbelt execution on a Mac host (this implementation was built and unit-tested on Linux; `opencode-bridge` Seatbelt execution is macOS-only and awaits live qualification on the owner's Mac).

## Known limits

- The OpenCode process reads its own login files in `~/.local/share/opencode/` (required for sign-in without Control Rod ever reading or copying tokens, per ADR 0021).
- Only curated open-weight OpenCode Go models registered in `models.json` are allowed; Anthropic, OpenAI, Google, xAI, and unregistered models are refused so OpenCode Go stays in an independent vendor family (`OpenCode-Go`).
- macOS only. Linux and Windows keep OpenCode Go listed with a confinement gap and never start it.
- No authoring in a repository checkout and no custom-host network work: commands are fenced to the workspace folder with no network.
- Monitoring after merge: the first real OpenCode Go run on a Mac ends with a verdict, the run log shows only `opencode.ai:443` through the egress proxy, and no per-run `OPENCODE_CONFIG` or run home is left behind.
- Rollback: revert the merge. OpenCode returns to `AwaitingConfinement` with no stored data migration.

## Signature

No trust-surface yes is required because no protected trust surface (`policies/`, `tests/redteam/`, `.github/`, `spec/` major versions, `kernel/`, `docs/adr/`) is modified.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

OpenCode Go runs author (outside a checkout), intake, and pre-check work on macOS through `controlrod opencode-bridge` under a Seatbelt profile, host-allowlist egress proxy (`opencode.ai`), and isolated `OPENCODE_CONFIG`; stays refused on non-macOS platforms, for checkout authoring, for network work, and for non-OpenCode-Go models; pre-checks count with registered OpenCode Go open-weight models under family `OpenCode-Go`; all workspace tests pass; and live macOS qualification is ready for owner sign-off.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
