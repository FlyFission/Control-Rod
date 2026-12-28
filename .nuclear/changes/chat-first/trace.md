# Trace: Chat first

PR-01 covers R02, incremental local answers and private replay.

R01 maps to the TUI composer and web routes. R02 and R12 map to independent stream and stop tests. R03 maps to evidence fixtures. R08 is held only. R11 requires credential and tenant denial tests.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An authorized user can switch views, read partial text and cancel. Sign-in regressions, cross-actor reads and unrequested jobs block release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md

## Review map for issue #592

| Claim | Implementation | Evidence |
|---|---|---|
| PR-01 / R02 | services/api/src/chat/routes.ts and local.ts persist text before waking readers. | chat-private.test.ts, chat-access.test.ts and the controlled two-client walkthrough |
| R01 / R09 | daemon/cmd/controlrod/tui_cmd.go preserves explicit Code and one-shot entry. Both composers offer keyboard selection. | tui_cmd_test.go, chat_controls_test.go and apps/web/e2e/chat.spec.ts |
| R03 / R04 | Only selected text and exact table lookups enter scope. | chat-evidence.test.ts and chat-revision.test.ts |
| R05 | Two calls have the same packet and separate history. This is informal comparison. | chat-private.test.ts |
| R08 | Holds remain outside the work queue. | chat-holds.test.ts across twelve combinations |
| R11 / R12 | Chat-only paired session, replay and emergency stop. | chat-access.test.ts and chat-private.test.ts |
| Wire agreement | spec/chat.tsp defines fifteen operations. Regenerate with pnpm spec. | node --test spec/chat.test.mjs |
