# Risk: Scripts launch-readiness fixes (`cr.mjs`, `doctor.mjs`, `site.test.mjs`)

- **Trust surface edit (`/scripts/`):** `scripts/cr.mjs` is the launcher entrypoint. Changing how `verify` and `receipt` spawn child Node processes could break offline verification or receipt generation if `ELECTRON_RUN_AS_NODE` or `process.execPath` behaves unexpectedly. Mitigation: `process.execPath` is already used for `server.js` and background `cr.mjs`; `ELECTRON_RUN_AS_NODE=1` is ignored by plain Node and required by packaged Electron binaries; covered by `scripts/test/receipt.test.mjs` and new PATH-stripped `verify`/`receipt` tests in `scripts/test/controlrod-cli.test.mjs`.
- **Doctor false-positive or false-negative on OpenCode:** Marking `opencode` as `startable` on macOS would hide issue `#505` from `doctor --strict`, whereas omitting it on Linux would falsely fail `doctor --strict` on Linux machines that only have OpenCode installed. Mitigation: platform-specific checks in `agentCliRows` and `checkMachine` with unit tests for `linux`, `darwin`, and `win32`.
- **Site test failures on newly covered pages:** Expanding `PAGES` in `scripts/test/site.test.mjs` could expose broken links, missing `<meta name="description">`, duplicate IDs, or unqualified claims on the 7 newly checked pages. Mitigation: build the site locally and run `node --test scripts/test/site.test.mjs` and `tools/check_public_claims.py` before opening the PR.

## Selected mode

- **Mode:** Standard
- Basis: small, well-scoped launch-readiness fixes confined to `/scripts/` (a trust surface in `.github/CODEOWNERS`), fully reversible by revert, with deterministic unit tests and CI coverage.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- All identified risks are mitigated by passing local tests and CI checks, and reviewed by the sole maintainer before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
