# Back to work in five seconds

## The product contract

On an ordinary desktop launch with Chat enabled, reopen a verified running or interrupted turn in the active project. A 750 ms lookup budget protects startup. A link directly to Code, a package or a conversation takes precedence. Never resubmit a question or repeat an action. A provider still in setup must remain reachable.

Otherwise, show the most important current task. The person's highest-risk decision takes precedence, then holds, running agents, queued work and open tasks. Identify the project, title, reason and first safe action. Keep related conversations a click away and show evidence in the existing drawer. Moving projects closes that drawer. The last visited thread and explicit task shortcuts are scoped to the local user, mode and project. The conversation history remains account-wide. Shortcuts grant no permissions and add no model context. Unsaved drafts remain in memory during navigation and disappear after a process restart.

No approval is implied by a completed check or by opening the drawer. Keep findings, scope drift and inconclusive checks visible. Only current-revision evidence may drive the decision. A disconnected stream suppresses live claims and the decision shortcut. Unscoped alerts remain in the Inbox.

## Repeatable browser run

From apps/web with Chromium installed and an idle worker, run

```sh
WORKSPACE_BENCH=1 pnpm exec playwright test --project=chromium --workers=1 --repeat-each=5 --trace off --reporter=list chat-workspace
```

Each test uses a fresh browser context and recorded API fixtures. The clock starts at document navigation. Measure first usable input with a starter in view, one-click populated draft, fully visible task with status, reason, next action and related chat, and one-click opening of the review drawer. The budget applies to each elapsed value from navigation. Normal CI checks correctness and visibility without benchmarking the shared worker. Run chat-restart and board-card-outcome alongside these for replay prevention and evidence access.

### 2026-12-30 local Chromium run

Five observations per cell. Values in milliseconds show median / maximum. Both viewports were 844 pixels high. No chat sends or approvals occurred.

| Width | Ready to ask | Draft ready | Decision visible | Review open |
| --- | ---: | ---: | ---: | ---: |
| 1440 | 1864 / 2406 | 1975 / 2485 | 1340 / 3451 | 2251 / 3703 |
| 390 | 2416 / 2713 | 2566 / 2924 | 1956 / 3293 | 2107 / 3773 |

These figures exclude device boot, installation, provider sign-in, real inference and human reading time.

## Human comprehension and matched comparison

Use [the local timer](five-seconds.html) with a screenshot from the run. It decodes locally, reveals it for five seconds and hides it before asking the participant to recall the task, current state and responsible person, and next action. Discard interrupted trials. Prepare the answer key before testing. For the sample, require the P-101 datasheet, a passed pre-check awaiting the participant's decision, and inspection of evidence before deciding. Reject a claim that approval has already happened. Proposed pilot gate is at least 9 of 10 fresh participants correct on all three and no mistaken approvals. Repeat after 72 hours away using a second equivalent task. Report actual counts and errors by width.

Compare against [Conductor onboarding](https://www.conductor.build/docs/first-workspace) and [workspace workflow](https://www.conductor.build/docs/concepts/workflow) on the same Mac with the same disposable repository and provider. Use different equivalent tasks and counterbalance order. Include a stopped agent, a running agent and one pending review. Keep an observer log for each session.

| Trial | Start | End | Record |
| --- | --- | --- | --- |
| Onboarding | First launch, provider already signed in | First correct repo-bound request submitted | Time, setup actions, wrong repo, abandoned |
| Return | Launch after three days | Identifies task, state, owner and next action | Five-second recall score, wrong project |
| Complete | Two equivalent prepared changes available | Correct changed line inspected, required revision requested and visible in the same task | Time, interactions, context re-entry, duplicate run, wrong decision |

Use the timer with matched screenshots for recall only. Use the running products for completion. Record provider wait separately. Count abandoned or incorrect trials in the denominator. Do not compare a synthetic page timing to a live user session. No participant or native Conductor results have been collected.
