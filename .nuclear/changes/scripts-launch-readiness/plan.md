# Plan: Scripts launch-readiness fixes (`cr.mjs`, `doctor.mjs`, `site.test.mjs`)

1. Create the change record under `.nuclear/changes/scripts-launch-readiness/`.
2. Edit `scripts/cr.mjs`:
   - Replace hardcoded `"node"` in `verify` and `receipt` with `process.execPath` and pass `ELECTRON_RUN_AS_NODE: "1"` in `env`.
   - Add `"readiness"` to `DAEMON_COMMANDS`.
   - Add promoted forwarded daemon commands (`check`, `aibom`, `audit`, `readiness`, `runtimes`, `tui`) to `addHelpText("after", ...)`.
   - Add tests in `scripts/test/controlrod-cli.test.mjs` for `verify`/`receipt` using `process.execPath` without system `node` on `PATH`, and for the updated help text.
3. Edit `scripts/lib/doctor.mjs` and `scripts/test/doctor.test.mjs`:
   - Report `opencode` as `ok` on `linux` and include `"opencode"` in Linux `startable`.
   - Report `opencode` as `--` citing issue `#505` on `darwin` and exclude it from macOS `startable`.
   - Report `opencode` as `--` on other OSes (`win32`, etc.) and exclude it from `startable`.
   - Add tests in `scripts/test/doctor.test.mjs` for `opencode` on `linux`, `darwin`, and `win32`.
4. Edit `scripts/test/site.test.mjs`:
   - Add all 7 missing built pages to `PAGES` and remove the redundant ad-hoc duplicates.
5. Build the site and run the Node test suite (`doctor.test.mjs`, `controlrod-cli.test.mjs`, `receipt.test.mjs`, `site.test.mjs`, and remaining `scripts/test/*.test.mjs`) plus all governance validators (`ng.py validate --strict-custody`, `check_owner_decisions.py`, `check_evidence_manifest.py`, `check_public_claims.py`).
6. Record exact verification outputs in `verification.md`, push `fix/scripts-launch-readiness`, and open a Draft PR for sole-maintainer sign-off.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- All three `/scripts/` fixes are implemented with unit tests and pass locally and in CI.
- The change record validates cleanly under `--strict-custody` and owner-decision / evidence-manifest checks.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
