# Ship: Look into work from Chat

Protected surface: `spec/` (chat contract and generated bindings).

Rollback: revert the change. It adds no table. Stored turns gain optional fields only.

Release decision: pending.

Monitoring: watch for look-ups that fail often, and for answers that name places which do not open.

## Signature

| Decision | Question or request | Maintainer's words | When and where | Recorded by |
|---|---|---|---|---|
| Direction: repository access in Chat | Let Chat read the repos you pick? The card said that the design kept repository access out of Chat, that code would go to OpenAI, Anthropic or Google when asked about, and that it would be read-only, only repositories they pick, with secrets left out. | Yes, repos I pick | Decision card, 2026-12-29 21:48 (America/New_York) | Claude, agent transcription |

This entry covers the direction only. The maintainer's yes for the `spec/` files and for the merge is asked on the pull request.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner can ask about their work and the repositories they pick, and open the lines behind an answer. A look-up that writes, reads outside the picked repository, returns a file that holds secrets by name, or serves anyone but the owner blocks release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
