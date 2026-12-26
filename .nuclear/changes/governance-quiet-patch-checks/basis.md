# Basis: Quiet patch checks for new packages and hidden text

**Date:** 2026-12-11

A document-by-document pass over the owner's AI governance library (186 documents) found a few practices worth adding that put no step in front of a coder: telling a person when an agent adds a dependency (OWASP LLM03 and LLM09, hallucinated packages), when added text hides characters (OWASP LLM01, Trojan Source), and fingerprinting the instruction files agents follow (NIST SP 800-128 configuration baselines).

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Add only governance that costs coding nothing | "I dont want to add overhead burden to coding, so dont add bells and whistles to gemini's plan (neon reasoning high) unless we know they add significant value." | 2026-12-10, project chat (7:21 PM America/New_York) | Each check is one run-log line and a flight-record field; none holds a run or asks for a step | Blocking a run on a new package or hidden text |
| D2 | Build the missing pieces from the governance library | "and did we make sure all of the proper AI governance from our AI governance repo made it into control rod? The stuff that adds value, not bureaucracy" | 2026-12-11, project chat (9:14 AM America/New_York) | Account for every document, then build what passes D1 | Organization-program material (classified, export licensing, NRC licensing) |
| D3 | No CI advisory job; fix the critical advisory instead | none: authoring agent's choice, open to the owner | 2026-12-11, this record | GitHub's dependency alerts already list advisories on main; a second scanner would repeat them. The critical and two high cross-spawn advisories and one minimatch advisory are fixed with same-major overrides | node-tar 8 (a major bump inside electron-builder; 20 high advisories remain, build-time only) and release provenance attestations |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

At the end of each author run, the daemon reads the patch it already holds in memory: packages it adds to a manifest (npm, Go, PyPI, Cargo, RubyGems; version bumps and moved manifests left out) and added lines that hide characters from a reviewer (direction controls, zero-width, tag characters) each get one run-log line, names and a count in the flight record, and a row in `exceptions.csv` for hidden text; nothing holds the run. `controlrod aibom` lists the SHA-256 of each instruction file at the head commit (the first 200, with a warning when there are more). Red-team cases RT-030 and RT-031 are active with tests; RT-032 to RT-035 are recorded as pending. The critical cross-spawn advisory in build tooling is fixed by an override. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
