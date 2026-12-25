# Basis: Ignore TypeScript 7 and Mermaid 13 in Dependabot until the toolchain and the offline-assets rule catch up

**Change slug:** `ignore-typescript-7-mermaid-13`
**Owner:** Ben Huffer
**Date:** 2026-12-25
**Status:** Authored 2026-12-25; the sign-off was recorded 2026-12-25 (see ship.md).

## Mission / need

Dependabot's #573 bumped `typescript` to 7.1.2 (the native port). Contract regeneration fails with `TypeError: Cannot read properties of undefined (reading 'createKeywordTypeNode')` and builds fail on all five platforms. Dependabot's #572 bumped `mermaid` to 13.0.0, whose dist bundle carries an `https://example.com` placeholder; the offline-assets check (`tools/check_offline_assets.py`) only allowlists the `http://example.com` form, so the self-host rule fails. Both PRs were closed after triage, and closing a PR does not ignore its versions, so Dependabot would reopen them weekly.

## Proposal

Two `ignore` rules under the npm entry of `.github/dependabot.yml`: `typescript` `>= 7` and `mermaid` `>= 13`, each with a comment saying when to drop it.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Open a `dependabot.yml` ignore PR for typescript 7 and mermaid 13, same pattern as the websocket ignore, for the owner to sign; asked as the agent's third decision question of that reply, "Want a `dependabot.yml` ignore PR for typescript 7 and mermaid 13 (same pattern as the websocket ignore), so those two don't come back every week?". | "Yes I approve 1, 2, yes, 3. sure" | 2026-12-25, in the authoring session | Includes both ignore rules. | The merge, asked separately (see ship.md). |

## Out of scope

TypeScript 6 and Mermaid 12 (still proposed normally), the toolchain move to TypeScript 7 support, and the offline-assets allowlist or self-hosting decision for Mermaid 13.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot's next weekly npm run proposes neither a TypeScript 7 bump nor a Mermaid 13 bump.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
