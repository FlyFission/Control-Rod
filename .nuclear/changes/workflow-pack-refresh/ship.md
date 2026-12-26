# Ship: Refresh the workflow packs and add an on-demand refresh command

Release decision: **approved for merge: signed by the sole maintainer's recorded yes on the `scripts/` change (see Signature), once CI is green.**

- Rollback: revert the merge. No data or migration.
- Monitoring after merge: the Workflow editor shows every lane with no pack error.
- Limits: tested in a Linux cloud container; no real agent run read the refreshed skills.

## Signature

Recorded under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

| Field | Entry |
|---|---|
| Decision | Approve: pull request #581 as it stood at `092d315c` |
| Trust-surface files | `scripts/generate-workflow-packs.mjs`, `scripts/sync-workflow-packs.mjs`, `scripts/test/workflow-packs.test.mjs` |
| Question | "Merge PR 581 (updated skill sets, changes scripts/) once its checks pass?", on a decision card in the owner's project chat thread |
| Answer | "Yes, merge when green", the option Ben Huffer, project owner and sole maintainer, pressed on that card, 2026-12-26 02:47:13 UTC. Its text: "Approves PR 581, including its changes under scripts/. You get the new skills with your next controlrod update." The words are the card's; the press is the owner's |
| Head when asked | `092d315c`. After the yes, only this record was changed; it touches nothing under `scripts/` |
| Recorded by | The implementing agent, from the owner's answer. Ben Huffer did not write this entry, and no signature or initials were typed for him |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Superpowers, Pocock and Agent Skills sit at their authors' newest commits and pass `--check`; every stage skill resolves; one command refreshes the packs on request, with a dry run; the pack, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
