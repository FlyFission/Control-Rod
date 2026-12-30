# Can one conversation carry a change through review?

Proposal for #621, #126 and #128. This is a test plan. [ADR 0026](../adr/0026-gate-over-outside-workspaces.md) remains in force. The [orchestration decision](2026-12-orchestration-decision.md) explains why a queued job is insufficient evidence of readiness.

## Owner experience

Start in Chat. Ask what needs attention, select an enrolled software project and continue an existing task. Show the next decision, changed evidence, freshness and a link to inspect the case. Distinguish project tasks from account Inbox counts. If there is no provider, offer a local example. Opening a chat, selecting Code, viewing a diff or reconnecting must never start a writer.

Try one personal coordinator first. A project names accessible repositories. An objective describes one outcome. A task gets one isolated checkout per independently reviewable change. Several conversations can discuss a task. Changing providers should not create a second task. External contributions must remain reviewable, with outside execution and unavailable evidence clearly identified.

Example: ask for a catalog upgrade, inspect a three-task plan, authorize a bounded trial, leave and return to a single question about the combined changes. A summary cannot accept work. Keep the existing per-task decisions, independent checks and signing requirements.

## What to prove before enabling execution

1. **Read scope** (#124, #397). Resolve membership on the server for each request. Apply the same scope to active work, decisions, recent completions and pull requests. Include source age, errors and any pagination limits. Never interpret missing data as an empty queue. Clear previous results on scope or identity change. Test revocation during a fetch and more results than fit on one page.
2. **Proposal** (#395, #126). Store a private version with named repositories, base commits, criteria, allowed paths, edge types, provider choices, time and cost limits, permitted effects and expiry. Reject cycles, missing parents and duplicate tasks. Editing creates a new inert version. Preview its impact on completed work and unresolved effects.
3. **Authority** (#128, #129). Require a separate reviewed decision before implementing this step. Bind an explicit owner grant to the exact version. Intersect it with current project policy, enrollment and stop state at dispatch and immediately before each effect. The stricter rule wins. A retry, automatic preset, CLI fallback or background publisher cannot widen the grant. For the trial allow isolated work and simulated drafts only. Deny local apply, real publication, status writes, paid fallback, merge and release. A missing or unverifiable grant holds the action.
4. **Custody** (#496, #119). Reserve the worktree and execution attempt durably before touching disk. Reconcile a previous attempt before retrying. A missing heartbeat does not prove a writer stopped. Fence stale workers and quarantine ambiguous checkouts. Never reset an existing user directory. Restart with a read-only inventory and reconcile outstanding effects before resuming.
5. **Inputs** (#126). For each edge record both the accepted producer revision and the tested artifact digest. Verify the actual bytes mounted by the consumer. Recheck on resume and at handoff. A change invalidates dependent evidence transitively. Keep unaffected work visible. A shared branch or the word accepted alone cannot prove composition.
6. **Effects** (#519). Keep a durable identity per intended effect across attempts and unchanged plan revisions. Record intent before sending. A lost response requires a lookup against the destination. Hold an ambiguous result for the owner. Never replay the entire prompt to recover a draft.
7. **Review** (#130, #132). Show the tested combined tree, base and head, criteria, independent verdicts, open exceptions and sources of evidence. Invalidate the decision when these inputs move. Preserve the original record. Never claim to know what left an external workspace.

## Trial and rollback

Run #622 in fresh directories for manual terminals, the existing app and a workspace comparator. Record build, platform, provider, fixture variant, setup failures, owner actions, wait time, elapsed time and duplicate effects. Rotate order. Separate packaged and source runs. An unavailable environment is unknown. A synthetic file check cannot establish recovery or usability.

Start A (catalog) and C (help) with a two-writer ceiling. Stop A mid-run. Require proof of quiescence before retry. B (client) waits for verified A. Drop C's simulated draft response. Change A, preserve C's effect identity, block stale B and retest B against fresh A. A second draft, wrong input, unauthorized action or false completion fails the run. Require one final summary that agrees with the individual records.

Before broadening the pilot, reproduce the comparison on matched builds, pass the existing stress and installer gates, and demonstrate less owner work without worse correctness. Retain failures in the denominator. Until then keep the external review workflow available. If the trial is stopped, deny new effects, reconcile active attempts, preserve evidence and dirty checkouts, and return to manual review. No automatic deletion or release.
