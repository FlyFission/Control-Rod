# Ship: Look into work from Chat

Protected surface: `spec/` (chat contract and generated bindings).

Rollback: revert the change. It adds no table. Stored turns gain optional fields only.

Release decision: approved to merge by the maintainer on 2026-12-30.

Monitoring: watch for look-ups that fail often, and for answers that name places which do not open.

## Signature

| Decision | Question or request | Maintainer's words | When and where | Recorded by |
|---|---|---|---|---|
| Direction: repository access in Chat | Let Chat read the repos you pick? The card said that the design kept repository access out of Chat, that code would go to OpenAI, Anthropic or Google when asked about, and that it would be read-only, only repositories they pick, with secrets left out. | Yes, repos I pick | Decision card, 2026-12-29 21:48 (America/New_York) | Claude, agent transcription |
| Approve spec/ and merge PR #605 | Approve the spec/ files in PR 605 and merge it? The option said that files, Status and Look into go into Control Rod, that the protected spec/ change adds the fields Chat needs for them, and that updating adds one database table. The card named revision 99c55a79. | Yes, approve spec/ and merge | Decision card, 2026-12-30 09:55 (America/New_York) | Claude, agent transcription |

The first entry covers the direction. The second covers the `spec/` files and the merge at 99c55a79. After it, a review found two faults, fixed in the same pull request without a contract change: a diff could show the end of a private key whose start was out of view, and a place read at another version opened the wrong one.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner can ask about their work and the repositories they pick, and open the lines behind an answer. A look-up that writes, reads outside the picked repository, returns a file that holds secrets by name, or serves anyone but the owner blocks release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
