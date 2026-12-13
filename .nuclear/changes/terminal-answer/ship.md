# Ship: Answer a card or send it a note from the terminal

Release decision: **pending**. Merge needs the owner's yes naming the protected paths.

## Signature (to edit)

| Field | Entry |
|---|---|
| Decision | Edit the protected files for terminal answers and Grok/OpenCode authors |
| Question | "Can I edit the protected files for terminal answers and Grok/OpenCode authors?" (decision card in the project thread, 2026-12-13); option named services/api/src/auth.ts, scripts/cr.mjs, scripts/lib/cards.mjs and daemon/internal/runner/ |
| Answer | Ben Huffer tapped "Yes, edit those files" (2026-12-13 17:04 UTC) |
| Limit | Covers editing, not merging. Merge is asked on its own card |
| Recorded by | The agent, from the owner's answer. No signature or initials are typed for the owner |

- Rollback: revert the merge.
- Monitoring after merge: on the owner's Mac, `controlrod answer <card> 1` on a card that asked a question starts its next run; `controlrod note <card> ...` on a working card restarts it with the note.
- Limits: the CLI was tested against a stand-in app and the API with the fake runtime.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From a terminal, `controlrod answer <card> <n>` (or `--text`) answers the question a card's agent stopped on, and `controlrod note <card> <words>` sends a note to its working author. The command-line token opens exactly three more routes (read one card, answer, note), none of which signs, accepts, releases or changes a decision. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
