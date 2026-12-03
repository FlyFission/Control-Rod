# Ship: Ship agent-skills and Cloudflare security-audit as add-on packs

Release decision: **pending**. Merging waits for the owner's signature on the `scripts/` change (below).

- Rollback: revert the merge. No data or migration; saved specs that placed an add-on skill stop at dispatch with "not installed" until it is removed.
- Monitoring after merge: the Workflow editor lists "Agent Skills (Addy Osmani)" and "Security audit (Cloudflare)" lanes with no pack error.
- Limits: tested in a Linux cloud container; the editor was not checked in a real browser; no real agent run read the shipped skills.

## Signature

| Field | Entry |
|---|---|
| Decision | **Pending.** |
| Trust-surface files | `scripts/generate-workflow-packs.mjs` (and its test `scripts/test/workflow-packs.test.mjs`) |
| Question | pending |
| Answer | pending |
| When and where | pending |
| Head when asked | pending |
| Recorded by | The authoring agent (Claude), from the owner's own words once given. No signature or initials are typed for Ben Huffer. |
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Both packs generate from their pins and pass `--check`; the editor offers them as lanes; a run ships the files of each add-on skill its stage names, checked against the manifest; API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
