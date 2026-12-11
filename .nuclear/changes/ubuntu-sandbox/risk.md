# Risk: Control Rod on Ubuntu

- R-01: Agent checks fail on Ubuntu 26.04 because nested bubblewrap is refused under Ubuntu's `bwrap-userns-restrict` profile. Measured by the `ubuntu-userns-probe` workflow (removed after use). Mitigation is in the plan, section 3.1, and needs the owner's sign-off.
- R-02: A sandbox fix that widens what other programs on the machine may do. The plan rules out any machine-wide AppArmor change made by the package.
- R-04: With the private copy (Ubuntu 26.04 only), everything inside the checker mount stays in the app's own AppArmor profile, which allows user namespaces, instead of Ubuntu's `unpriv_bwrap` profile, which strips them. That includes the checked CLI and the commands it runs, so they can create user namespaces again. This is what makes the CLIs' own sandboxes work at all; the outer mount (read-only root, seccomp filter, new PID and IPC namespaces, only scratch writable) is unchanged, and on 24.04 the same was already true under the app. Accepted by the owner with the merge of this change.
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
