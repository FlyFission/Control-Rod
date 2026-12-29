# Basis: Chat assistants

**Change slug:** `chat-assistants`
**Date:** 2026-12-29
**Status:** Under review

## Mission / need

Chat answered from a local model only. Its owner wants ChatGPT, Claude and Gemini on the plans they already have, together with the council and deep research the product was designed around.

## Proposal

Each assistant is a seat with one interface. A cloud seat runs its maker's own unmodified program, under the sign-in already on that computer. Chat, Council and Deep research are three ways of using the same seats.

This record supersedes `chat-subscriptions` in PR #597. Kept from it: owner-only access, tools off, no paid fallback, and an outside answer never silently moved to another company. Changed: the sign-in stays with the maker's program instead of a separate one held in memory, a team address works, and the destination is named beside Send in place of a confirmation on every question.

## Out of scope

Approval, signing, import and repository access stay outside Chat. Code dispatch, the runner and its adapters are unchanged.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner gets answers from the assistants they already pay for, alone, as a council and as deep research. A teammate reaching a cloud seat, a seat that uses a file, command or connector, a metered key, a run that survives Stop, or a question that starts work blocks release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
