# Ship: Subscription Chat

Development preview only. Disable Chat and stop the isolated process to roll back. Do not reuse external transcripts as local history. Monitor provider refusal and cancellation without logging prompts or grants.

Release decision: pending.

## Signature

| Decision | Question or request | Maintainer's words | When and where | Recorded by |
|---|---|---|---|---|
| Prepare protected edits only | Control Rod’s AGENTS.md requires your sign-off before new edits to protected paths. May I extend spec/ and regenerate its bindings for Chat provider selection and consent, and update daemon/internal/runner/ if the existing adapters need a chat-only entry point? This does not authorize a merge, live calls or paid fallback. | Yes, approve those protected changes | Maintainer chat with Codex, 2026-12-28. Exact send time unavailable. | Codex, agent transcription |
| Publish draft | May I publish the tested integration as a new GitHub issue and draft PR stacked on #595? That runs Actions. I’ll leave both PRs unmerged. | Yes, publish the tested draft | Maintainer chat with Codex, 2026-12-28. Exact send time unavailable. | Codex, agent transcription |
| Protected API review for PR #597 at 6153359 | Control Rod’s docs/collaboration.md requires review of the published protected diff, separate from approval to edit it. Do you approve the API specification and generated contracts under spec/ in PR #597 at 6153359? This records your review only. Both PRs stay unmerged. https://github.com/FlyFission/Control-Rod/pull/597/files | Yes, approve the protected spec and generated contracts in #597 at 6153359 | Maintainer chat with Codex, 2026-12-28, recorded at 20:19 EST (UTC−05:00). | Codex, agent transcription |

The reviewed protected tree is `6153359:spec/`. Check it again after syncing the parent. A change to a protected file needs a fresh review. This entry grants no merge, release or live provider authorization.

## Rollback and monitoring

Stop the process before restarting in local mode. Verify the subscriptions no longer appear.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Refuse unapproved destinations. Preserve independent answers, stop and replay. Require separate protected review and signed-in checks before release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
