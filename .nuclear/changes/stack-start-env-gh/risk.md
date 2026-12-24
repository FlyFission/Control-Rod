# Risk: GitHub sign-in survives the macOS start-up environment

- **Mode:** Standard
- Execution owner: Claude Code, owner's project thread of 2026-12-21.
- Decision owner: Ben Huffer. `scripts/` is a trust surface.
- Scope: as in [basis](basis.md).

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | A token reaches more programs than before. | Tokens go only to host git and gh children, as they did when inherited; never back into `process.env`. | A token in the control plane's own environment on macOS. |
| R-02 | gh picks a different token than it would have. | A value already in the environment is never replaced; all names are handed over, so gh applies its own order. | gh authenticating as a different account than before. |

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert; no migration; Linux and Windows unchanged.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-05 and FR-06 are met: on macOS host gh calls still find every token gh reads and a custom gh configuration folder; the scripts and API suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
