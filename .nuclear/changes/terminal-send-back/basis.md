# Basis: Send work back, and see why it stopped, from the terminal

**Change slug:** `terminal-send-back`
**Owner:** Ben Huffer
**Date:** 2026-12-21
**Status:** Built, for owner review.

## Mission / need

The launch review found the terminal could accept but not send back (issue #494), listed a dead card as "Agent working" (#392), and refused the first task in a new folder with a command to type (#402). A repository with no commits answered "Git refused: Needed a single revision".

## Proposal

1. `controlrod send-back <card> "<note>"` (`scripts/lib/security-key.mjs` `sendBack`): asks for the `return` challenge, signs it with `ssh-keygen -Y sign`, and sends the decision with the note.
2. In the terminal room, r on work at its accept gate opens a note box; Enter signs the same way a does. If signing fails or is refused, the note comes back. Other work still opens in the app.
3. `controlrod cards` reads the office's `unfinished` and `lost` items as "Did not finish" and adds the reason; a held run or a waiting task shows what holds it.
4. `controlrod "<task>"` in a terminal offers once to add the folder that holds the repository. A task that will not start on its own points to `controlrod cards` rather than claim a cause.
5. A repository with no commits is refused with `repo-no-commits` and what to do.
6. The daemon's Claude Code sign-in message says to run `claude` and sign in, as the app does. "This Mac" becomes "this computer" in the passkey help.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Build the updates recommended by the launch review. | "Yes, do all your recommended updates" | 2026-12-21, in the authoring session, answering the review | Build each recommendation as a draft pull request. | The sign-off for the trust surfaces here, which is asked for separately. |
| D2 | A return from the terminal needs the security key, though #494 asked for a plain press. | none: authoring agent's choice, open to the owner | 2026-12-21, this session | The server already refuses any terminal decision without the key. This keeps that rule. | Loosening it. |
| D3 | The folder question defaults to no. | none: authoring agent's choice, open to the owner | 2026-12-21, this session | It widens where agents may work. | `controlrod folders add`. |

## Out of scope

`services/api/src/auth.ts` and the server's decision rules, `kernel/`, `policies/`, `spec/`: untouched. Someone with no security key still sends work back in the app.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`controlrod send-back <card> "<note>"` and r on the terminal room's decision card return work with a note, and only with a security key signature the server checks; without a key, a note or a signature nothing is recorded. `controlrod cards` says "Did not finish" with the reason for a card whose run ended, and what holds a card that has not started. In a terminal, a task for a repository outside the Repo folders asks once before adding its folder; anywhere else nothing is added. Launcher, terminal, daemon and API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
