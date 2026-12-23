# Ship: The terminal room waits for setup, and reads whether it is confirmed

Release decision: **hold until the owner's yes is recorded below, then ship once CI is green**. Trust surface: `services/api/src/auth.ts` (one route added to `CLI_ROUTES`).

- Rollback: revert the merge. No data or migration. A room from this change against an app without it reads a refusal and holds nothing.
- Monitoring after merge: on a fresh installation, run `controlrod` before confirming setup and see the box; press Enter, confirm in the app, and see the box lift.
- Limits: macOS arm64 only by hand; Windows and Linux by CI alone. Enter opening a real browser was not pressed by hand (the test stands in for the opener). The full API suite ran in CI only. The box is skipped for one session at a time and the skip is not remembered.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Not yet given. The question is asked once the pull request exists, naming it and `services/api/src/auth.ts`. |
| Question | Pending |
| Answer | Pending |
| Given | Pending |
| Head when asked | Pending |
| Later changes | None |
| Limit | Not to be merged before the answer is recorded here |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an installation whose setup has not been confirmed in the app, `controlrod` shows a box that says what Control Rod is and that setup is not confirmed, and no task can be typed or sent behind it. Enter opens the app signed in, where the unconfirmed setup shows first; s goes on without it for that session; q leaves. The box lifts by itself within a few seconds of setup being confirmed in the app. The command-line token reads `GET /setup` and is refused `PUT /setup` and `PUT /setup/seats/:runtime`. When the app cannot be asked, nothing is held.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
