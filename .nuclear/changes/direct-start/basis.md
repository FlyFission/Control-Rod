# Basis: A simple ask goes straight to the author

**Change slug:** `direct-start`
**Owner:** Ben Huffer
**Date:** 2026-12-13
**Status:** Built, for owner review.

## Mission / need

Issue #376: every typed task runs an intake agent before the author starts, even "Add a health check". That run costs a model call, can wait on usage limits, and can fail on its own, and the owner's rule (2026-12-13) is that a simple ask runs as a simple ask. Item 6 of the eight upgrades; Codex reviewed the design (verdict: build with changes) before it was built.

## Proposal

1. `services/api/src/direct-start.ts`: `simpleChange` reads a request as one change only when it opens with a change verb (add, fix, rename, update...), has no question mark or question opening, and has fewer than two list items. `directPackage` drafts the one package intake would draft for a small change: request as objective and design input, each attachment cited, one quick software deliverable, the software author, the standard agent pre-check, playbook workflow, and the criterion "The change does what the request asks, and nothing it does not ask for."
2. `createCapture` (`work.ts`): a classified capture first tries `startWithoutIntake`. It applies only with a repository checkout, a routine lane, no guided preparation, no non-software or workflow tag, exactly one named project that is active, software mode and not Nuclear-grade, a signed policy that releases on its own now (`policyReleasesNow`, signer validity included), the playbook workflow, and no saved workflow spec. Otherwise intake is queued as before.
3. The draft is filed through the same helper as intake's drafts (`insertDraftTx`: lane floor, schema, marking, `package.drafted` with nuclear false), then `autoDecide(release)`. If that release still refuses (SCRAM, an administrative change in flight), the card waits as a draft for a person, as an intake draft does. Commands may not use savepoints, so every rule that decides the release is checked before the draft is filed.

## Given up on purpose

For these requests only: intake's answer-only reply, splitting one request into several cards, and model-written criteria. The checker judges the change against the request text.

## Out of scope

Captures classified later (`classifyCapture`) keep intake. `spec/`, `kernel/`, `policies/`, the runner, ADRs untouched.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A request typed against a repository, in a playbook software project whose signed policy releases routine cards on its own, that reads as exactly one change, is drafted into one package without an intake run and released at once. Questions, lists of tasks, vague asks, Nuclear-grade, capital projects, workflow packs, saved workflow specs, guided preparation, non-routine lanes and Three-way (a press before release) all keep intake. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
