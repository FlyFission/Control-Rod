# Risk: The terminal room waits for setup, and reads whether it is confirmed

- The command-line token reads one more thing: which agents are seated, when Control Rod checks with the person, the writing style, and whether setup was confirmed. This is accepted for these reasons: none of it is a secret or a credential; the token already reads the projects, cards, usage and governance readouts; whoever holds it can already sign in as the owner in the browser when passkeys are off (docs/threat-model.md), where the same page is one press away; and the token's file is hidden from agent runs.
- The token must not gain a way to change setup, since benching agents changes dispatch for the whole installation. Mitigation: only `GET /setup` is added. `PUT /setup` and `PUT /setup/seats/:runtime` are not in `CLI_ROUTES`, and a test sends both with the token and checks that nothing was written.
- A hold that cannot be lifted would lock a person out of the room. Mitigation: a failed or refused read holds nothing; s skips for the session; the box lifts by itself once setup is confirmed.
- The sign-in link carries a one-time code. Mitigation: the room opens it and never draws it; a test checks the drawn output. It is the link `controlrod open` already asks for, with the same two minute life and single use.
- A person who skips works on defaults they did not confirm. This is as before this change, and the skip says so in one line.

## Selected mode

- **Mode:** Standard, with the owner's sign-off required.
- Basis: it widens what the command-line token may read, in `services/api/src/auth.ts`, a trust surface. Reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an installation whose setup has not been confirmed in the app, `controlrod` shows a box that says what Control Rod is and that setup is not confirmed, and no task can be typed or sent behind it. Enter opens the app signed in, where the unconfirmed setup shows first; s goes on without it for that session; q leaves. The box lifts by itself within a few seconds of setup being confirmed in the app. The command-line token reads `GET /setup` and is refused `PUT /setup` and `PUT /setup/seats/:runtime`. When the app cannot be asked, nothing is held.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
