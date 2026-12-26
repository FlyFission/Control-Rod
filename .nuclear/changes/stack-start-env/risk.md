# Risk: Control Rod's own programs start on macOS without the shell's secrets

- **Mode:** Standard
- Execution owner: Claude Code, owner's project thread of 2026-12-21.
- Decision owner: Ben Huffer. `scripts/`, `apps/desktop/src/main/` and `daemon/internal/runner/` are trust surfaces.
- Scope: as in [basis](basis.md).

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | A variable a tool needs is left out on macOS and the tool breaks. | The kept set is the union of what the stack, agent CLIs and setup step read; it was checked against a real Mac's login shell. | A macOS run that fails for a missing variable. |
| R-02 | The control plane starts against the wrong database. | The external-database marker; the control plane stops if the address did not arrive. | Any start on an embedded database when an external one was named. |
| R-03 | The secrets file is left on disk. | Written 0600 in the daemon home; removed by the control plane when it starts. | A secrets file left after a successful start. |
| R-04 | Run logs stop hiding a secret that left the environment. | Its value is handed over for masking only. | A known secret shown in a run log. |

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert; no migration; Linux and Windows unchanged.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 and FR-02 are met: on macOS the launcher, control plane, database and run daemon start without the shell's secrets, the control plane still gets the ones it uses, and other platforms are unchanged; the scripts, API and desktop suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
