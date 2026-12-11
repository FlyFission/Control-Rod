# Risk: Quiet patch checks for new packages and hidden text

- **A check slows or fails a run.** Both checks read the patch text the daemon already holds, once, in memory; neither returns an error or holds the run. A broken flight recorder never fails a run (ADR 0027).
- **False alarms.** Version bumps are not reported as new packages; lockfiles are skipped; a lone emoji variation selector is ordinary text. A false line costs a glance, never a hold.
- **Missed cases.** The package read is line-based per manifest format and can miss unusual layouts; it informs a reviewer and makes no safety claim.
- **Content reaching the flight log.** Only package names and a count of hidden lines are kept, never patch text (metadata-only mode).
- **Override breaks desktop builds.** cross-spawn 7.1 and minimatch 11.0.10 are the same majors; the installer workflow builds every platform on this PR.
- **Trust surfaces:** daemon/internal/runner/ and tests/redteam/. Owner's yes recorded in ship.md before merge.

## Selected mode

- **Mode:** Standard
- Basis: informational lines and records only; revert removes them.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Each author run reads its own patch once: packages it adds to a manifest (npm, Go, PyPI, Cargo, RubyGems; version bumps left out) and added lines that hide characters from a reviewer (direction controls, zero-width, tag characters) each get one run-log line, names and a count in the flight record, and a row in `exceptions.csv` for hidden text; nothing holds the run. `controlrod aibom` lists the SHA-256 of each instruction file at the head commit. Red-team cases RT-030 and RT-031 are active with tests; RT-032 to RT-035 are recorded as pending. The critical cross-spawn advisory in build tooling is fixed by an override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
