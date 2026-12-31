# ADR 0028. A daily workspace for software changes

- Status: Proposed, 2026-12-30. Pending review of this decision.
- Scope: software projects only, #126 and #624
- Would amend [ADR 0026](0026-gate-over-outside-workspaces.md) on the daily workspace boundary only. ADR 0026 remains in force until acceptance.

## Context

The owner wants to return to a single conversation to see what changed, what needs attention and what can safely continue. ADR 0026 explicitly calls for reconsideration when the owner wants to work here all day. It also identifies the cost of tracking evolving provider CLIs. A full terminal implementation for every vendor would spend that budget before we have measured the benefit.

## Proposed decision

Run a reversible opt-in trial. Keep external work review available regardless of enrollment. Start with one personal view of selected projects. Give each independently reviewable change its own task and isolated checkout. Conversations and provider choices can change without creating another writer.

A question is read-only. An explicit plan action produces an editable private proposal. Show the selected projects, versions, affected tasks, criteria, providers, inputs and maximum effects before asking for any authorization. A proposal, a model recommendation and a recovered session each confer zero execution authority.

Enroll by stable identities. Resolve current member access before reading, before sending context to a provider and before presenting results. A missing source is unknown. Drop obsolete results after revocation. Never infer project access from paths, titles or prior conversation history. Keep outside execution provenance unknown unless independently established.

## Execution boundary

The pilot permits synthetic local work and simulated drafts only. Any live execution requires a separate reviewed change and an explicit grant for that version. Recheck the intersection of current policy, grant, stop state, scope and ownership before every effect, including retries, fallback, resume and publication. Hold on uncertainty. No standing approval for spending, new providers, applying files to the user's checkout, writing statuses, opening real pull requests, merging or releasing.

Keep existing independent checks, signing policy, owner decisions and SCRAM. Approval remains kernel state. [ADR 0007](0007-workflows-dbos.md) records the accepted, unimplemented direction for durable execution. This trial adds no scheduler dependency. Rehearsal results alone cannot establish crash recovery. A live implementation must persist intents and ownership before dispatch, fence stale attempts and reconcile lost responses against the destination. A disappeared worker retains custody until proven stopped.

Require verified producer bytes for consumers. On changed inputs invalidate downstream evidence and preserve unrelated results. At handoff bind the actual integrated tree, test configuration, verdicts and scope to the reviewed revisions. One summary can point to several decisions. It cannot replace them.

## Alternatives and consequences

Keeping only external review minimizes maintenance but leaves task continuity to other tools. Owning full provider sessions immediately adds a second lifecycle to maintain for every integration. The proposed trial narrows the first comparison to completed work, recovery and owner effort. It adds costs for explicit enrollment, stale data handling and compatibility tests.

Use the [pilot protocol](../plan/2026-12-daily-workspace-pilot.md) on comparable installations. Record failed starts, human interventions and duplicate effects. Hold expansion after any wrong target, unauthorized effect, lost work or false completion, or without evidence that the owner does less work at equivalent correctness. To stop, disable new dispatch, reconcile active attempts, retain evidence and dirty checkouts, and return to manual review.
