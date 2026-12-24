# Contributing

Thank you for your interest in Control Rod. The project is pre-alpha, and the foundation is being laid in the open.

## Current status

**Outside contributions are welcome.** For a typo, a doc fix or a small bug, open a pull request with `git commit -s`; CI does the rest. For anything larger, open an issue first so we can agree on the shape. No invitation or change record is needed for either. The kernel, control plane, daemon, and test suites exist in `main`; issues and discussion are welcome, especially reports of ways an agent could bypass a control.

## Building here

Start with [docs/getting-started.md](docs/getting-started.md) to run and test the project, and [docs/collaboration.md](docs/collaboration.md) for how issues, pull requests, reviews and merges work day to day. The rules below apply to everyone, including agents you drive.

## How changes are made here

Control Rod is built under its own discipline from the first commit.

1. **Change records are for approval and trust changes.** A change record under `.nuclear/changes/<slug>/`, following [nuclear-grade context engineering](https://github.com/FlyFission/nuclear-grade-context-engineering), is needed only when a change touches how work gets approved, signed or trusted: trust surfaces, sign-in, decisions, signing policy, or what an agent may do on its own. Everything else is a normal pull request that merges on green CI. [AGENTS.md](AGENTS.md) rule 1 is the rule, and this line restates it.
2. **Contracts come first.** Records and APIs are defined in TypeSpec under `spec/`, and every language generates from them. Do not hand-edit generated code.
3. **Trust surfaces need a human signature.** Changes to a path in [CODEOWNERS](.github/CODEOWNERS) require review by a maintainer who did not author them. The paths are listed in [docs/collaboration.md](docs/collaboration.md#who-reviews-what): `policies/`, `tests/redteam/`, anything under `.github/`, the kernel and its WebAssembly build, `spec/` major versions, `docs/adr/`, the daemon's runner, `scripts/`, the check action and passkey sign-in. While only one maintainer is listed, that maintainer's recorded yes stands in, as [docs/collaboration.md](docs/collaboration.md#sole-maintainer-sign-off) sets out.
4. **Red-team tests are first-class.** Every known way around a control becomes a test that must keep failing.
5. **Licenses are checked.** Shipped code may depend only on permissive licenses (MIT, Apache-2.0, BSD, ISC, MPL-2.0). Code ported from another project keeps its notice and is listed in `THIRD_PARTY_NOTICES.md`.

## Sign-off

Every commit must carry a Developer Certificate of Origin sign-off (`git commit -s`), certifying you have the right to submit it under the Apache License 2.0.
