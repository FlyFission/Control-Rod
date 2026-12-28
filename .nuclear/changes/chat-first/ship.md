# Ship: Chat first

Draft only. Protected surfaces approved at 1e6276b. No merge, release or migration of user data. Disable the feature and terminate active streams on rollback. Keep additive schema with its matching reader.

Release decision: pending.

Monitoring: check private stream errors, stale credential rejections, and unintended capture or run creation in the isolated pilot. Keep prompt bytes out of diagnostics.

## Signature

| Decision | Question or request | Maintainer's words | When and where | Recorded by |
|---|---|---|---|---|
| Authorized publication and preparation of the protected API specification and CLI for the Chat-first draft, subsequently numbered #593. Protected-diff review was pending at preparation. | Control Rod’s AGENTS.md requires your recorded approval for protected edits. May I open a public issue and draft PR for Chat-first, then prepare the protected TypeSpec and CLI changes for your review? GitHub Actions may run. I’ll keep private research out of GitHub and leave merging to a separate decision. | Yes, publish the GitHub issue and draft PR. I approve the protected API specification and CLI changes. Continue executing all remaining stages with sub-agent-driven orchestration and work toward a clean merge. | Maintainer chat with Codex, 2026-12-27. Recorded 21:36 EST (UTC−05:00), exact send time unavailable. | Codex, agent transcription |
| PR #593 at 1e6276b. Protected API and CLI review approved. | Control Rod’s docs/collaboration.md requires a separate review of the published changes before merge. Do you approve the protected API specification and generated contracts under spec/ and the terminal CLI under daemon/cmd/controlrod/ in [PR #593 at 1e6276b](https://github.com/FlyFission/Control-Rod/pull/593/files)? This records review of those files only. The PR stays in draft while I address the remaining findings. | Yes, I approve both protected surfaces in PR #593 at 1e6276b. | Maintainer chat with Codex, 2026-12-27 21:55 EST (UTC−05:00), receipt time. | Codex, agent transcription |

Only `spec/` and `daemon/cmd/controlrod/` are in the authorized protected scope. Both trees are unchanged from the reviewed commit through 8f5656a. Further protected changes require a fresh decision. CI and all other gates still apply.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An authorized user can switch views, read partial text and cancel. Sign-in regressions, cross-actor reads and unrequested jobs block release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
