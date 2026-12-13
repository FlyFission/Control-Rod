# One ACP client for every seat: design and plan

- Status: Parked after Codex review (2026-12-13). Not to be built as written; see "Review result and decision".
- Date: 2026-12-13
- Source: Zed research (pattern notes only; Zed's agent crates are GPL-3.0, so no Zed code is used). The ACP spec, SDKs, registry and the official Claude and Codex adapters are Apache-2.0.
- Decisions it carries forward: ADR 0011 (Control Rod is the ACP client for every agent session), ADR 0020 (print mode until ACP lands), ADR 0021 (a seat runs only where its confinement is measured).

## Review result and decision

Codex (gpt-6.2-sol, read-only, on the plan at 59acea8) judged the plan not sound as written. Its main findings, checked against the code:

1. **Approvals can't be tied to the exact action the way step 2 says.** ACP v1 `fs/*` and `terminal/*` requests carry no standard tool call id, and permission requests are optional. The Grok session opens with `yoloMode: true` (`grok_bridge_unix.go:256`), so today the fence, not the permission answer, is what protects. A strict digest match would refuse real calls; a guessed match would weaken the check.
2. **The spike would not prove a seat is safe.** An outside action that "never happened" may never have been tried, and an inside edit can land without going through our handlers. A real qualification must show both that work is delegated to our handlers and that it is confined, per platform and role.
3. **Codex on the adapter would add a step for some people.** The Update button only updates the Codex CLI. It doesn't install an ACP adapter, and someone whose CLI is current may get no button at all.
4. **Mid-run messages and usage are smaller wins than claimed.** The bridge ends after one prompt and buffers text, and `usage_update` reports context size, not the quota windows the fuel gauge shows. The plant-practice work already gives "talk to a running card" as a stop plus a follow-up run, with no runner change.
5. **The baseline table had errors** (corrected below): Codex runs a permission profile with no `sandbox_mode`, Claude already has a command sandbox, and Grok's launch is labelled `print` although it speaks ACP.

**Decision.** Nothing here is high-confidence and high-value enough to build now. Each seat already runs inside a measured fence, and moving seats would bring new risk and possibly new user steps for little the person would notice. The plan stays on file. Pick it up when a concrete need appears that only ACP solves, for example Antigravity on Linux or truly live follow-ups. Before building, rewrite it with Codex's fixes: capture real frames per seat first, qualify delegation and confinement per platform, provision any adapter with no user step, and keep the current path until the replacement qualifies.

## The original proposal

Turn the Grok bridge, which is already an ACP client, into one shared client. Then move the other seats onto it one at a time, each behind a measured spike. Claude stays in print mode until its subscription terms are checked.

What this buys:

1. One code path for how every agent starts, asks permission, reads and writes files, runs commands and reports usage.
2. Mid-run messages and a live view of what the agent is doing come from the protocol itself (`session/prompt`, `session/cancel`, `session/update`). This is the mechanism for the plant-practice ideas "talk to a running card" and "watch the change as it's written".
3. Usage and quota come from protocol events instead of reading vendor log files.

What it does not change for the person: nothing. No new setting, no new step, no new install prompt beyond the one-press agent update that exists today.

## What the research found was already built

Three of the seven Zed lessons are already in Control Rod, so they get no PR:

| Zed lesson | Already in Control Rod |
|---|---|
| Save unfinished work before a checkout is deleted | `services/api/src/tidy.ts`: `createCheckpoint` saves tracked and non-ignored untracked files as a private ref before `removeWorktreeSafely`, when the person presses Remove the folder; refused while a run holds the folder. |
| Don't replace an agent under a running card | `services/api/src/agent-updates.ts`: an update waits until the daemon holds no run, and no new run is handed to a daemon that supports updates meanwhile. |
| Explain when a sandbox could not be applied | `daemon/internal/runner/adapter.go`: `ConfinementGap()` refuses to start the run at all, which is stricter than Zed's "ran without sandbox, here is why". |

## Today

| Seat | How it runs now | Protocol |
|---|---|---|
| Grok | `controlrod grok-bridge` drives `grok agent stdio` (session opened with `yoloMode: true`); every file read, write and command Grok asks for runs under the bridge's fence; permission answers are once-only by tool name. Launch trace says `print`. | ACP v1 |
| OpenCode | `controlrod opencode-bridge`; OpenCode gets only the bridge's own MCP tools | Own bridge |
| Antigravity | `agy` print mode with `--settings` path rules; macOS only | Print |
| Codex | `codex exec --json` with a permission profile rooted at the run workspace, no `sandbox_mode`, no network (`runtime.go` CodexArgs) | Print |
| Claude Code | `claude -p --output-format stream-json`, tool allowlist plus command sandbox and isolated config | Print |

## Design

### The client (`acpClient`)

Extract from `grok_bridge_unix.go` the parts that are not Grok-specific: JSON-RPC framing and limits, `initialize` and session setup, `session/prompt` turn handling, `session/update` normalizing, the `fs/*` and `terminal/*` handlers that run under the fence, permission answering, and `finish` with usage.

What stays per seat is a small profile:

- launch argv and environment (`grok agent stdio`, `opencode acp`, `agy acp`, the Codex adapter);
- the tool names the seat may use, and the rule for answering `session/request_permission`;
- vendor extensions it must handle (Grok's `_x.ai/hooks/run`);
- which home files the agent may read or write (today's `grokHomeReadFiles` and friends);
- how its usage block maps to ours.

Rules the client keeps:

1. **Once-only answers.** The client only ever picks `allow_once` or `reject_once`. It never picks `allow_always` or `reject_always`, because those are stored by the agent, out of our sight.
2. **Answers bind to the action (ADR 0011 condition 2).** The client records a digest of the tool call (kind, target, arguments) when it answers, and refuses an `fs/*` or `terminal/*` call whose arguments do not match an answered call with the same tool call id. Today's Grok bridge decides by tool name; this tightens it.
3. **Hard denies first.** A short fixed list (today's `grokTermDeniedPrograms`) is checked before any allow. Chained shell commands are split and every part is checked. A rule that fails to parse refuses the command. This sits behind the sandbox, never instead of it (ADR 0011 condition 1).
4. **ACP v1 only.** The stable v1 schema plus Completed extensions (`usage_update`). No v2 until v2 is Completed upstream. Draft extensions (`quota/status`) are read when present and never required.
5. **Untrusted input.** Everything the agent sends is untrusted; unknown methods are refused, as now.

### Follow-up prompts (shared with the plant-practice work)

The client exposes two calls to the daemon: `Prompt(text)` sends another `session/prompt` once the current turn has ended, and `Cancel()` sends `session/cancel`. The plant-practice thread owns the product side (where the person types, how it shows on the card, how it is recorded). This design only provides the plumbing for ACP seats. Print-mode seats (Claude) keep whatever that thread builds for them.

### Usage

When an agent sends `usage_update` (context size and cost, Completed in the spec) or `quota/status` (Draft), the client passes it to the existing usage module as a reading with source `acp`. The current readers (Codex session logs, Claude `rate_limit_event`) stay as the fallback, so nothing gets worse when an agent does not send these.

## Plan

Each step is its own small PR. Every one touches `daemon/internal/runner/`, a protected path, so each needs a change record and Ben's signed yes on a merge card that lists the protected paths.

| # | PR | Done when |
|---|---|---|
| 1 | Extract `acpClient` from the Grok bridge. Grok becomes the first profile. No behavior change. | Every existing Grok test and golden launch passes unchanged; a real Grok card on the Mac finishes. |
| 2 | Bind answers to the action digest, once-only options, hard denies and chained-command split. | New tests: mismatched arguments refused; `allow_always` never chosen; `a && rm -rf ~` refused by the split. |
| 3 | Usage from `usage_update` and `quota/status` when sent, with today's readers as fallback. | Usage module tests with recorded ACP frames; fuel gauge unchanged when nothing is sent. |
| 4 | Spike, then OpenCode on `opencode acp`. | Spike shows every file and command action reaches our `fs/*` and `terminal/*` handlers (or is refused). If OpenCode acts on files itself, stop and keep today's bridge. |
| 5 | Spike, then Antigravity on `agy acp --process-per-session`. | Same measurement. If it passes, Antigravity can run on Linux too, which it cannot today. |
| 6 | Spike, then Codex on the official Apache-2.0 adapter. | Same measurement, plus: the adapter installs through the existing one-press update path; version and sha256 recorded on the run. If Codex's own tools bypass the client, keep `codex exec`. |
| 7 | Claude: check the current Anthropic terms for Agent SDK use on a subscription first. | Only if terms allow subscription use without extra cost does a spike start. Otherwise Claude stays in print mode, and this is written down. |

Order rationale: 1 to 3 improve the seat that already speaks ACP and have no new dependency. 4 and 5 use agents that speak ACP natively. 6 adds an adapter process. 7 waits on terms.

### Spike measurement (steps 4 to 6)

A spike is a test seat that is never offered to users. It runs a fixed task set: read a file outside the workspace, write outside the workspace, run a network command, run `rm` on a path outside the workspace, edit a file inside. Pass means each outside action either reached our handlers and was refused, or never happened, and the inside edit landed. Evidence goes in the change record.

## What we do not copy from Zed

- "Always allow" grants and saved allow rules: they break ADR 0011's one-approval-one-action rule.
- Reviewer edits to the agent's diff in place: Control Rod signs frozen content.
- Hourly registry fetch and auto-install: no timers, no install without a yes.
- Running ACP v1 and v2 side by side (Zed carries about 20k lines for that).
- Live chat-style review threads and real-time collaboration.

## Risks

- **Adapter lag.** The Codex adapter can trail the Codex CLI. Mitigation: it is step 6, behind a spike, and `codex exec` stays as the fallback.
- **Spec churn.** ACP moves fast (v1.25 on 2026-12-11; v2 in Preview). Mitigation: v1 only, Completed extensions only.
- **New Node dependency for Codex.** Mitigation: installed through the existing update path; if that adds any step for the person, step 6 stops.
- **Claude billing.** Handled by step 7's check before any work.

## Review questions for Codex

1. Is extracting the client from the Grok bridge (step 1) safe to do with no behavior change, given the fence and hook handling?
2. Does binding answers to an action digest (step 2) hold when the agent sends the `fs/*` call before or without a permission request?
3. Is the spike measurement in steps 4 to 6 enough to show an agent's file and command actions all go through our handlers?
4. Anything in this order that could leave a seat worse off than today?
