# Ship: Subscription Chat

Draft only. Disable Chat and stop the isolated process to roll back. Do not reuse external transcripts as local history. Monitor provider refusal and cancellation without logging prompts or grants.

Release decision: pending.

## Signature

| Decision | Question or request | Maintainer's words | When and where | Recorded by |
|---|---|---|---|---|
| Prepare protected edits only | Control Rod’s AGENTS.md requires your sign-off before new edits to protected paths. May I extend spec/ and regenerate its bindings for Chat provider selection and consent, and update daemon/internal/runner/ if the existing adapters need a chat-only entry point? This does not authorize a merge, live calls or paid fallback. | Yes, approve those protected changes | Maintainer chat with Codex, 2026-12-28. Exact send time unavailable. | Codex, agent transcription |
| Publish draft | May I publish the tested integration as a new GitHub issue and draft PR stacked on #595? That runs Actions. I’ll leave both PRs unmerged. | Yes, publish the tested draft | Maintainer chat with Codex, 2026-12-28. Exact send time unavailable. | Codex, agent transcription |

## Rollback and monitoring

Stop the process before restarting in local mode. Verify the subscriptions no longer appear.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Refuse unapproved destinations. Preserve independent answers, stop and replay. Require separate protected review and signed-in checks before release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
