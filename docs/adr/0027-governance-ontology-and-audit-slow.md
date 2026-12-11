# ADR 0027: Governance is recorded while work runs and read when someone asks

- Status: Accepted 2026-12-10 by the owner's recorded yes in the `Signature` table of `.nuclear/changes/governance-runtime-wiring/ship.md` (`0025-sole-maintainer-sign-off`, `docs/collaboration.md`).
- Date: 2026-12-11
- Relates to: ADR 0021 (sandbox), ADR 0024 (council first), ADR 0026 (gate and record layer). PR #414 (the ontology, flight recorder, firewall, AIBOM and terminal control room).

## Context

PR #414 added the Control Rod Governance Ontology (CRGO): 9 families and 36 controls in `governance/ontology.json`, each with an honest status (13 evidenced at runtime, 13 partial, 5 gaps, 2 inherited from the provider, 3 the organization's own). It also added a hash-chained flight recorder, an instruction and memory firewall, an AI bill of materials and read-only API views. None of it was connected to real card runs yet.

The owner's rule for this work: governance must not add overhead to coding. People who use agents want speed. Organizations that adopt them need proof of who ran what, what changed and what was checked.

## Decision

**Build fast, audit slow.** Recording happens during a run, quietly, and never stops it. Reading, rolling up and exporting happen only when someone asks.

1. **The daemon records every run** in `~/.controlrod/flight-recorder/flight.jsonl`. That is inside the daemon home, which every agent sandbox denies. Each run writes a start, the files its patch touched, a firewall event when relevant, and an end with status, executable digest and output digests. Only metadata is kept: paths, digests and counts, never prompts, diffs or output bodies.
2. **Recording never fails a run.** A recorder that cannot open or append logs a warning, and the run carries on. A log that fails verification is never appended to (fail closed on integrity, fail open on availability).
3. **The instruction firewall informs and does not hold.** When an author's patch edits files agents follow (CLAUDE.md, AGENTS.md, hooks, MCP config, skills, CI workflows), the run log gets one plain line and the flight recorder gets a firewall event. Merging stays the person's decision, through the same sign-off as any other work.
4. **The API contract covers governance.** The four read-only routes are in `spec/governance.tsp`, and a test checks real responses against the generated contract.
5. **The ontology is checked in CI**, and its framework pointers are orientation only. CRGO makes no compliance claim.

## Consequences

- `controlrod audit status` reads the daemon's own log with no flags, so the audit trail exists from the first run.
- Each run appends 2 to 4 lines of JSON and scans its patch's paths once.
- Not decided here, and kept in #414's Phase 4B queue until real runs show a need: kernel enforcement of assurance floors, Cedar policy floors, spillage purge in the kernel, check-action output, and hardware-key signing in `auth.ts` (wave 5, a separate PR).
