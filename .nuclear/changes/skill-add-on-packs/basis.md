# Basis: Ship agent-skills and Cloudflare security-audit as add-on packs

**Change slug:** `skill-add-on-packs`
**Owner:** Ben Huffer
**Date:** 2026-12-03
**Status:** Built, for owner review.

## Mission / need

The owner wants Addy Osmani's agent-skills and a security lane such as Cloudflare's security-audit-skill in Control Rod, without mixing skills that conflict. Pull request #291 added the one-skill-per-job check and the security lane's design ([docs/patterns/skill-conflicts.md](../../../docs/patterns/skill-conflicts.md)). Until now a lane added with Import URL shipped only a pointer to each skill, not its text.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Add agent-skills, and a security lane | "addyosmani/agent-skills lets add these in." | 2026-12-03, the owner's chat with the agent | Bring in Addy Osmani's agent-skills; the same message names a security lane with Cloudflare's security-audit-skill as an example. | Other security sources |
| D2 | Keep conflicting skills apart | "Here's the thing though, we need to be careful about mixing skills because some of them conflict." | 2026-12-03, the same message | Conflicting skills must not be mixed in one workflow; done in #291 with the one-skill-per-job check. | none |
| D3 | Ship them as add-on packs | "Yes, as add-on packs" | 2026-12-03, a decision card in the same chat | Pin both as packs with no stage map, offered as lanes to place on any workflow; edit `scripts/generate-workflow-packs.mjs` with the owner's yes. | Agent Skills as a selectable workflow (would change `spec/`) |

## Proposal

1. `scripts/generate-workflow-packs.mjs`: accept the packs `agent-skills` and `cloudflare-security`; a pack pinned with `"addon": true` needs no `workflow.json` and may not carry one or stage cards.
2. `packs/workflows/pins.json`: pin both at the commits read for #291; generate them (Markdown and `LICENSE` only) with their evidence under `third_party/licenses/`.
3. API: `loadAddonPack` reads an add-on's manifest against `lock.json` and every file against its digest; the catalog offers each as a switched-off lane; a saved spec is offered the lanes it predates; a run ships the add-on skill files its stage names.
4. Notices, the packs README and the pattern note.

## Out of scope

Agent Skills as a fourth workflow, the full (sub-agent) mode of Cloudflare's audit, and the upstream helper scripts and validators.
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Both packs generate from their pins and pass `--check`; the editor offers them as lanes; a run ships the files of each add-on skill its stage names, checked against the manifest; API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
