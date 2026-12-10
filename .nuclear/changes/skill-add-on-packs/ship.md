# Ship: Ship agent-skills and Cloudflare security-audit as add-on packs

Release decision: **approved for merge: signed by the sole maintainer's recorded yes on the `scripts/` change (see Signature), once CI is green.**

- Rollback: revert the merge. No data or migration; saved specs that placed an add-on skill stop at dispatch with "not installed" until it is removed.
- Monitoring after merge: the Workflow editor lists "Agent Skills (Addy Osmani)" and "Security audit (Cloudflare)" lanes with no pack error.
- Limits: tested in a Linux cloud container; the editor was not checked in a real browser; no real agent run read the shipped skills.

## Signature

Recorded under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

| Field | Entry |
|---|---|
| Decision | Approve: pull request #293 as it stood at `3dad6d40` |
| Trust-surface files | `scripts/generate-workflow-packs.mjs` (and its test `scripts/test/workflow-packs.test.mjs`) |
| Question | The paragraph quoted word for word below, asked by the agent in the owner's omp session on 2026-12-10, after the review of #293 and #329 and before 21:44 UTC (16:44 America/New_York) |
| Answer | "Yes, I approve merging #293. Merge it, then merge #329 as is, with the warnings.", Ben Huffer, project owner and sole maintainer, in the same session, 2026-12-10, after the question and before 21:44 UTC; the chat does not carry a finer timestamp |
| Head when asked | `3dad6d40`. After the yes, only this record was added; it touches nothing under `scripts/` |
| Recorded by | An agent (omp) working for the owner in that session, from the owner's answer. Ben Huffer did not write this entry, and no signature or initials were typed for him |

The question, word for word:

> #293 (add-on packs for Agent Skills and the Cloudflare security audit, head `3dad6d40`) changes a trust surface: `scripts/generate-workflow-packs.mjs`, and its test `scripts/test/workflow-packs.test.mjs`. The change lets the pack generator accept packs pinned with `"addon": true`, which need no stage map and may not carry one. The rest of the PR is generated Markdown packs, API code and tests, and nothing under `.github/`. Do you approve merging #293?

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Both packs generate from their pins and pass `--check`; the editor offers them as lanes; a run ships the files of each add-on skill its stage names, checked against the manifest; API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
