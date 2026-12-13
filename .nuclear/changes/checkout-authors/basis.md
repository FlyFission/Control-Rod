# Basis: Grok CLI and OpenCode author in a checkout

**Change slug:** `checkout-authors`
**Owner:** Ben Huffer
**Date:** 2026-12-13
**Decision this basis supports:** whether Grok CLI and OpenCode may author in a repository checkout when picked (issue #384, upgrade 5 of the eight plant-practice upgrades).

## Mission / need

Grok CLI and OpenCode run cards everywhere except in a repository, which is where most cards run. With them able to author there when picked, a card can use four agents, and a person can put either on a column.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Build the eight upgrades after a spec and a Codex plan review. | "Execute all once you've first developed an excellent spec and plan" | 2026-12-13, Control Rod project chat, 14:15 UTC | Spec v2 section 5 and its Codex changes are the design; Codex reviewed the plan before the build. | Merging. |
| D1b | Codex reviews the plan first. | "Have codex review your plan before implementation" | 2026-12-13, Control Rod project chat, 14:16 UTC | Done before the build (spec v2, "Changes from the Codex review"). | Code review rounds, which stay at two. |
| D2 | Edit the protected files for terminal answers and Grok/OpenCode authors. | "Yes, edit those files" | 2026-12-13, plant-practice thread decision card, 17:04 UTC | Edits under `daemon/internal/runner/` are allowed. | A yes to merge. |
| D3 | Explicit selection only at first. | none: authoring agent's choice, open to the owner | 2026-12-13, this thread, from the Codex plan review (gpt-6.2-sol) | They join automatic seating only after a real linked-worktree run passes on each fence. | Automatic seating. |

## Design (from spec v2 section 5 and the Codex review)

- The checkout's Git folders (`GitDir`, `CommonDir`) are added read-only (`ReadDirs`) to both fences: the agent process and its commands, on macOS (both Seatbelt profiles) and Linux (both bubblewrap sandboxes). Writes stay the checkout only.
- Instruction files: a hit that would load is allowed only when it is a plain-text instruction file (AGENTS.md, CLAUDE.md, GEMINI.md, AGENTS.override.md, CLAUDE.local.md) inside the checkout, a regular file, and exactly as the bound commit holds it (nothing untracked, ignored, modified, staged or changed since the bound head; no link or submodule). Folders that can hold settings, hooks, skills or plugins (.claude, .agents, .grok, .opencode, hooks...) and opencode.json stay refused, as does anything above the checkout. The git check is the one Codex's `.codex` check uses (`pathsAsCommitted`, extracted from `codexProjectConfigRefusal`).
- OpenCode keeps project configuration, Claude Code files and external skills off.
- The prompt is the checkout prompt Claude Code and Codex use (edit, never commit).
- The Grok session runs with `yoloMode: true`, so the fence, not permission answers, guards the checkout; the fence tests are the real guard.

## Scope

In scope: `daemon/internal/runner` (adapters, both process profiles, Linux process fences, `checkout_author.go`), `services/api` (seating when picked), `apps/web` (author picker), this packet. Out of scope: automatic seating, Antigravity, network work, checkers in a checkout.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Seats this extends: [grok-seat](../grok-seat/ship.md), [grok-seat-linux](../grok-seat-linux/ship.md), [opencode-seat](../opencode-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI and OpenCode author in a repository checkout (a linked worktree) when the card, its workflow, its column or its project picks them, on macOS and Linux: the checkout writable, its Git folders readable and never writable, the repository's own committed plain-text instruction files allowed and everything else that would load refused, checkers still refused a checkout. Automatic seating is unchanged. The Linux fence is measured, one real linked-worktree run passes on the owner's Mac for each agent, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
