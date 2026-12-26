# Plan: The terminal room waits for setup, and reads whether it is confirmed

1. `services/api/src/auth.ts`: `GET /setup` in `CLI_ROUTES`, with a comment saying it is read only.
2. `services/api/test/cli-token.test.ts`: the token reads setup, is refused both writes, and nothing is written; a wrong or missing token reads nothing.
3. `daemon/internal/tui/setup.go`, with `model.go`, `render.go` and `runner.go`: the read, the sign-in link, the box, its keys and the two second poll.
4. `daemon/internal/tui/setup_test.go`: each of those, and the running room held, opened, lifted and not held on a failed read.
5. A run on a throwaway installation built from this branch.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an installation whose setup has not been confirmed in the app, `controlrod` shows a box that says what Control Rod is and that setup is not confirmed, and no task can be typed or sent behind it. Enter opens the app signed in, where the unconfirmed setup shows first; s goes on without it for that session; q leaves. The box lifts by itself within a few seconds of setup being confirmed in the app. The command-line token reads `GET /setup` and is refused `PUT /setup` and `PUT /setup/seats/:runtime`. When the app cannot be asked, nothing is held.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
