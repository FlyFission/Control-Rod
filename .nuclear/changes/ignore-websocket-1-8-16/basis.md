# Basis: Ignore coder/websocket 1.8.16 until the toolchain moves to Go 1.26

**Change slug:** `ignore-websocket-1-8-16`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Approved by the owner, 2026-12-23.

## Mission / need

Dependabot's #523 bumped `github.com/coder/websocket` to 1.8.16, which needs `go 1.26`. `mise.toml` pins Go 1.24.7, and go-licenses built with it cannot read the newer standard library, so the `licenses` job fails. Dependabot did not act on `@dependabot ignore` comments, and closing a grouped PR does not ignore its versions.

## Proposal

An `ignore` rule for `github.com/coder/websocket` version 1.8.16 under the gomod entry of `.github/dependabot.yml`, with a comment saying when to drop it.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Close #523 and tell Dependabot to ignore 1.8.16, then open the `dependabot.yml` ignore PR for the owner to sign. | "Yes, close #542, do the dependabot.yml ignore PR for me to sign" | 2026-12-22, in the authoring session | Includes this ignore rule. | The merge, asked separately (see ship.md). |

## Out of scope

Any other `coder/websocket` version, and the Go toolchain move itself.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot proposes no more bumps to a version the toolchain cannot build.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
