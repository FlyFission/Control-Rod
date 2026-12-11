# Plan: CI runs the API tests in their own job

1. Pull request #404 (already merged): split the API suite into an `api` job.
2. This packet, written afterwards: retain the workflow diff (E-02) and the CI result on the head (E-01), and record the owner's yes in the Signature table.
3. Merge this packet as a normal pull request on green CI. No further change to `.github/`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

Pull request #404 changed only `.github/workflows/ci.yml`, every CI job was green on its head `14caa1c8`, the owner's yes is recorded in the Signature table, and the API suite still runs on every pull request.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
