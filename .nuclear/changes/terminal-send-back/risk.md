# Risk: Send work back, and see why it stopped, from the terminal

- A program on this computer could read the command line token and try to send work back. This is now possible where the signing settings take a press, and is accepted for these reasons: a return approves nothing and only opens a new draft revision; the token's file is hidden from agent runs; whoever can read it can already sign in as the owner in the browser when passkeys are off (docs/threat-model.md); and the note is recorded as the owner's, as an answer to an agent already is. Where a return must be signed, the server still refuses without the signature. Release, accept and reject by the token alone are refused as before, and tested.
- The work could change while a note is typed. Mitigation: the room signs only the revision on screen when r was pressed and keeps the note; the command sends the digest the challenge was made for; the server refuses a changed package, and refuses a press that does not say which version was seen.
- The note itself is not part of the signed challenge, for this path as for the browser's passkey path. It is recorded with the decision. This change does not alter that.
- Adding a Repo folder lets agents work in every repository in it. Mitigation: the question names the folder and says so, the default is no, and it is asked only in a terminal, so a script or an agent adds nothing.
- Titles and causes come from agents. Mitigation: `controlrod cards` and the signing prompt strip control characters.

## Selected mode

- **Mode:** Standard, with the owner's sign-off required.
- Basis: it adds a way to make a decision and touches `scripts/` and `daemon/internal/runner/`, which are trust surfaces. Reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`controlrod send-back <card> "<note>"` and r on the terminal room's decision card return work with a note, by a press where the project's signing settings take one and by a checked security key signature where they ask for one; without a note nothing is recorded. From the terminal, release, accept and reject still need the signature. `controlrod cards` says "Did not finish" with the reason for a card whose run ended, and what holds a card that has not started. In a terminal, a task for a repository outside the Repo folders asks once before adding its folder; anywhere else nothing is added. Launcher, terminal, daemon and API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
