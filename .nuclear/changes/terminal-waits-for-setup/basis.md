# Basis: The terminal room waits for setup, and reads whether it is confirmed

**Change slug:** `terminal-waits-for-setup`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Built, for owner review.

## Mission / need

On 2026-12-23 the owner installed v0.3.1 on a Mac, ran `controlrod`, and was put straight at a task line with no setup and no word on what Control Rod is. The installation's own record shows why. The app registered the first person six seconds after its first start (passkeys are off by default), and setup was never confirmed: there is no `agent_setup` setting at all. The launcher's only test for "not set up yet" is the `setup-code` file (`scripts/cr.mjs` `sessionCommand`), which exists only until someone is registered, so that test cannot fire on an installed app. The room could not ask the real question either: `GET /setup` with the command-line token answers 401, because the route is not in `CLI_ROUTES`.

## Proposal

1. `services/api/src/auth.ts`: add `GET /setup` to `CLI_ROUTES`. It is the read the app's own first-run redirect uses (`apps/web/src/lib/firstRun.ts`). The two routes that change setup stay closed to the token.
2. `daemon/internal/tui/setup.go`: the room reads whether setup is confirmed. While it is not, a box holds the room: what Control Rod is, what Setup asks, where typed tasks will go, and three keys. Enter opens the app signed in, with the one-time link `controlrod open` already uses (`POST /auth/cli/sign-in-link`), and the app then shows Setup first. s skips for this session, as the Setup page's "Skip for now" does for a browser session. q leaves.
3. The room asks again every two seconds while setup is unconfirmed, and the box lifts by itself when the person presses "Looks right" in the app.
4. A read that fails holds nothing, so an app that is down or older never locks a person out of their room.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Let the terminal's token read setup status, and hold the task line until setup is confirmed. | "yes, go ahead" | 2026-12-23, in the authoring session, answering "Do you want me to go ahead and let the terminal's token read setup status, and have the terminal hold the task prompt until setup is confirmed?" | Build it as a pull request. | The sign-off for the trust surface here, which is asked for separately once the pull request exists. |
| D2 | Setup comes before the first task. | "we need to frame it up first with where we want someone working and other things and then setting up defaults and agents and all these other things. I just installed it and it went straight to having me type a task in without actually any setup or orientation" | 2026-12-23, in the authoring session | The room says what Control Rod is and sends the person to Setup before a task can be typed. | Doing setup inside the terminal; a wider redesign of onboarding. |
| D3 | The box can be skipped for one session. | none: authoring agent's choice, open to the owner | 2026-12-23, this session | The terminal cannot tell whether this person may confirm setup (only the first person or an administrator may), so a hold with no way past could lock someone out. | Remembering the skip past the session. |

## Out of scope

Changing setup from the terminal. `scripts/cr.mjs`, whose `setup-code` test stays as it is. Why setup was left unconfirmed in the app window on that first run, which the record does not show. The signing policy, `kernel/`, `policies/`, `spec/`: untouched.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an installation whose setup has not been confirmed in the app, `controlrod` shows a box that says what Control Rod is and that setup is not confirmed, and no task can be typed or sent behind it. Enter opens the app signed in, where the unconfirmed setup shows first; s goes on without it for that session; q leaves. The box lifts by itself within a few seconds of setup being confirmed in the app. The command-line token reads `GET /setup` and is refused `PUT /setup` and `PUT /setup/seats/:runtime`. When the app cannot be asked, nothing is held.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
