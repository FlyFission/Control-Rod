# Basis: Scripts launch-readiness fixes (`cr.mjs`, `doctor.mjs`, `site.test.mjs`)

**Change slug:** `scripts-launch-readiness`
**Owner:** Ben Huffer
**Date:** 2026-12-27
**Status:** Authorized by the owner for implementation (2026-12-27); final PR sign-off pending.

## Mission / need

Pre-launch review of the `/scripts/` trust surface found three launch-readiness gaps:

1. `scripts/cr.mjs`: `verify` and `receipt` spawn hardcoded `"node"` instead of `process.execPath` with `ELECTRON_RUN_AS_NODE: "1"`, which fails in packaged Electron installs that do not have system `node` on `PATH`; `DAEMON_COMMANDS` omits `"readiness"` (present in `daemon/cmd/controlrod/main.go`); and `addHelpText("after", ...)` omits promoted forwarded daemon commands (`check`, `aibom`, `audit`, `readiness`, `runtimes`, `tui`).
2. `scripts/lib/doctor.mjs`: `agentCliRows` reports OpenCode (`opencode`) as `ok` on every OS while `checkMachine` omits `"opencode"` from `startable` everywhere. On Linux, OpenCode runs under bubblewrap and should be `ok` and included in `startable`; on macOS (`darwin`), OpenCode is fenced off from its local server and does not start yet (issue `#505`), so it must report a non-`ok` (`--`) row citing `#505` and stay out of `startable`; on other OSes (e.g. `win32`), it must report non-`ok` (`--`) and stay out of `startable`.
3. `scripts/test/site.test.mjs`: `PAGES` omits 7 built site pages (`download/index.html`, `docs/deeper/index.html`, `docs/install-ubuntu/index.html`, `docs/install-windows/index.html`, `docs/faq/index.html`, `docs/scram/index.html`, `docs/updating/index.html`), leaving internal links, heading structure, and public-claims checks incomplete or duplicated ad hoc.

Because `/scripts/` is a trust surface listed in `.github/CODEOWNERS`, this change carries a full change record and awaits sole-maintainer sign-off on the opened PR head.

## Proposal

1. In `scripts/cr.mjs`:
   - In `verify` and `receipt`, spawn `process.execPath` with `env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", CONTROLROD_CLI_NAME: me }`.
   - Add `"readiness"` to `DAEMON_COMMANDS`.
   - Update `addHelpText("after", ...)` to list the promoted forwarded daemon commands (`check`, `aibom`, `audit`, `readiness`, `runtimes`, `tui`) alongside `agents [check]` and `agents update`.
   - Add unit tests in `scripts/test/controlrod-cli.test.mjs` covering `verify`/`receipt` running without system `node` on `PATH` (via `process.execPath`) and verifying the updated `help` output.
2. In `scripts/lib/doctor.mjs` and `scripts/test/doctor.test.mjs`:
   - Report `opencode` as `ok` and include `"opencode"` in `startable` on `linux`.
   - Report `opencode` as `--` citing issue `#505` on `darwin` and exclude it from macOS `startable`.
   - Report `opencode` as `--` on other OSes (such as `win32`) and exclude it from `startable`.
   - Add unit tests in `scripts/test/doctor.test.mjs` covering `opencode` on `linux`, `darwin`, and `win32`.
3. In `scripts/test/site.test.mjs`:
   - Add `download/index.html`, `docs/deeper/index.html`, `docs/install-ubuntu/index.html`, `docs/install-windows/index.html`, `docs/faq/index.html`, `docs/scram/index.html`, and `docs/updating/index.html` to `PAGES`, removing the redundant ad-hoc page entries from the existence and public-claims tests.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Authorize implementing the launch-readiness fixes across `scripts/cr.mjs`, `scripts/lib/doctor.mjs`, `scripts/test/doctor.test.mjs`, and `scripts/test/site.test.mjs` in a Draft PR with a change record. | "Yes to all" | 2026-12-27, in the chat session in reply to the proposal naming `scripts/cr.mjs`, `scripts/lib/doctor.mjs`, `scripts/test/doctor.test.mjs`, and `scripts/test/site.test.mjs` | Authorizes creating the change record, making the proposed edits and tests, running verification, and opening a Draft PR for sole-maintainer review. | Merging to `main`; final sole-maintainer sign-off on the opened PR head is requested separately (see `ship.md`). |

## Out of scope

- Fixing OpenCode's macOS Seatbelt localhost fencing (tracked in issue `#505`).
- Changes to `daemon/`, `services/api/`, `site/` content, or `.github/workflows/`.
- Merging without sole-maintainer sign-off on the opened PR head.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- `verify` and `receipt` in `scripts/cr.mjs` spawn `process.execPath` with `ELECTRON_RUN_AS_NODE: "1"`, `DAEMON_COMMANDS` includes `"readiness"`, and CLI help lists the promoted forwarded daemon commands.
- `scripts/lib/doctor.mjs` reports `opencode` accurately across `linux`, `darwin` (citing `#505`), and other OSes, and `startable` includes `"opencode"` on `linux` only.
- `scripts/test/site.test.mjs` checks all built site pages in `PAGES` without redundant ad-hoc duplicates.
- All targeted `scripts/test/*.test.mjs` tests and repository governance checks pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
