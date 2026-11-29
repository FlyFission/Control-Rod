# Basis: GitHub sign-off status

- **Standard**
- Execution owner: authoring agent.
- Decision owner: Ben Huffer.
- Date: 2026-11-28

## What this rests on

Issue #131 asks Control Rod to post a commit status named `control-rod/sign-off` so a repository can require it. Success is a passkey acceptance of that exact commit. A reject or a return is a failure. Work in progress, a pre-check, a later commit, or an acceptance that was not a passkey stays pending.

The owner said "Yes, start #131." That starts the API post described in the issue. It does not edit `.github/`.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Start the sign-off status | "Yes, start #131." | 2026-11-28, this chat | Build the API post, the tests, and the getting-started section in the issue. | Wiring `.github/workflows/` or making the status required on this repository. That still needs a yes that names that path. |

## What this does not do

It does not edit a trust surface. It does not split `work.ts`. It does not create the acceptance receipt page in #130. The status links to a receipt URL only when one is supplied.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

1. A mocked GitHub endpoint sees pending, success, and failure, including a later commit.
2. The token file is refused when other users can read it, and the token is not in the status body.
3. `.github/` is unchanged.

## Source-lineage note

Local engineering evidence under the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
