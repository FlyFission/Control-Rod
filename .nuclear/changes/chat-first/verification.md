# Verification: Chat first

Perform controller, renderer, evidence and database integration tests with disposable synthetic records. Record results and remaining gaps before promotion.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An authorized user can switch views, read partial text and cancel. Sign-in regressions, cross-actor reads and unrequested jobs block release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md

## Observations from the local development build

- API typecheck and production build passed. 163 tests passed in 11 suites against synthetic inputs, including real PostgreSQL transactions. The hold matrix used three default signing presets, both guided preparation states and both prepared release states. Duplicate holds left capture, package and run counts unchanged. Import remained unavailable.
- Browser typecheck, build and offline assets passed. Eleven Chat tests passed. Two Chromium cases covered phone and desktop layouts, accessibility, routes and drafts. A session-gate timeout in a larger run passed on isolated rerun.
- TUI and command package tests passed, including targeted race tests for Chat. The whole Go tree had 13 failing top-level tests. All 13 also failed separately on the base tree. The environment denied local socket and containment operations. A separate terminal history test failed in both checkouts. The API dependency check also reported pre-existing cycles.
- A local development harness ran the built web application and Go terminal over the same Fastify service and database. The simulated Ollama endpoint withheld the rest of each answer until the respective client displayed the first part. The browser recovered the terminal reply on reload. This did not run any model weights.
- Local access, classification, generated bindings, cross-platform interaction, extended recovery and external data boundaries need review. Neither live alpha nor connected release is accepted.
