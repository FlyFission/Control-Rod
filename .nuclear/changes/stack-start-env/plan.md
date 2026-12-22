# Plan: Control Rod's own programs start on macOS without the shell's secrets

1. `stackEnv`: on macOS keep only the variables the stack uses (named ones, and prefixes such as `CONTROLROD_`, `LC_`, `XDG_` whose names do not read as secrets). Off macOS nothing changes.
2. The secrets the control plane uses (external database addresses, `GH_TOKEN`) go in `<home>/stack-secrets.json` (mode 0600). The control plane reads it once at start, removes it, and keeps the values in memory, not in `process.env`. Values of the secret-named variables left out go along too, only so run logs keep hiding them.
3. A named external database is marked with `CONTROLROD_EXTERNAL_DATABASE=1`; the control plane stops rather than fall back to an embedded database when the address is missing.
4. The background launcher and the desktop app's launcher start the same way. On macOS the run daemon built from source is signed with the restrict flag.
5. Tests for each step; the existing suites still pass.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 and FR-02 are met: on macOS the launcher, control plane, database and run daemon start without the shell's secrets, the control plane still gets the ones it uses, and other platforms are unchanged; the scripts, API and desktop suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
