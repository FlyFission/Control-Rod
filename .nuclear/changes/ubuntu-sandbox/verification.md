# Verification: Control Rod on Ubuntu

- Status: pass (measurement). `ubuntu-userns-probe` on PR #421: on 24.04 bwrap is refused from a shell and allowed under the app-style profile, including nested; on 26.04 nested /usr/bin/bwrap is refused under the app-style profile, while an outer copy at another path works.
- Status: deferred. Implementation evidence follows the owner yes on the plan.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On stock Ubuntu 24.04 and 26.04 with the user-namespace restriction on, the installed .deb runs a sandboxed author and checker with no manual system step, proven by a CI job that gates the release attach; the website offers the Ubuntu and Windows downloads.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
