# Plan: four unbuilt decisions, pull request template

**Change slug:** `unbuilt-adrs-and-pr-template`
**Owner:** Ben Huffer
**Date:** 2026-12-08
**Branch:** `docs/unbuilt-adrs-and-pr-template`

---

1. Search the code and package files for each named technology (`evidence/grep-unbuilt.txt`).
2. Reword line 3 of `.github/pull_request_template.md`.
3. Append one "Not built" sentence to the Status line of ADRs 0007, 0009, 0013 and 0014.
4. Run the checks in `verification.md` and validate this record.

## Affected files

`.github/pull_request_template.md`, `docs/adr/0007-workflows-dbos.md`, `docs/adr/0009-evidence-format.md`, `docs/adr/0013-identity.md`, `docs/adr/0014-model-gateway.md`, this record.

## Not touched

Any Decision text, any other ADR, `policies/`, `kernel/`, `spec/`, any code.

## Rollback

Revert the commit.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- A reviewer can repeat every check in `verification.md`.

## Source-lineage note

Structure follows nuclear-grade context engineering; public source map at https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. No compliance claim is made.
