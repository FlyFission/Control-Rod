# Risk: Control Rod on Ubuntu

- R-01: Agent checks fail on Ubuntu 26.04 because nested bubblewrap is refused under Ubuntu's `bwrap-userns-restrict` profile. Measured by `.github/workflows/ubuntu-userns-probe.yml` (temporary). Mitigation is in the plan, section 3.1, and needs the owner's sign-off.
- R-02: A sandbox fix that widens what other programs on the machine may do. The plan rules out any machine-wide AppArmor change made by the package.
- R-03: An installed build that does not work reaches users. Mitigated by an install-and-run proof job that gates the release attach (plan section 3.2).
- Trust surface: `daemon/internal/runner/` and `.github/` need the sole maintainer's recorded yes, naming the pull request, before merge; edits to them wait for his yes on the plan.

## Selected mode

- **Mode:** Standard
- Basis: touches how agent runs are confined on Linux.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On stock Ubuntu 24.04 and 26.04 with the user-namespace restriction on, the installed .deb runs a sandboxed author and checker with no manual system step, proven by a CI job that gates the release attach; the website offers the Ubuntu and Windows downloads.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
