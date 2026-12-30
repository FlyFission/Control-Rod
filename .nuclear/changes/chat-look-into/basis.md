# Basis: Look into work from Chat

**Change slug:** `chat-look-into`
**Date:** 2026-12-29
**Status:** Under review

## Mission / need

Most technical questions are about work in progress: what is running, why a check failed, where something is set. Chat could not see any of it.

## Proposal

The owner picks one place per question: their work in Control Rod, or one git repository in their Repo folders. The assistant writes the look-ups it wants as text. Control Rod makes them from a fixed list that only reads, and sends the results back. The makers' programs keep every tool off.

This changes `chat-assistants`, whose basis kept repository access outside Chat. The owner decided that on 2026-12-29 (see [ship](ship.md)).

Repository files are read from git at one recorded commit, so untracked files are out of reach and every seat of a Council reads the same version.

## Out of scope

Writing, running, checking out, approving and importing stay outside Chat. Deep research and web search are not combined with look-ups.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner can ask about their work and the repositories they pick, and open the lines behind an answer. A look-up that writes, reads outside the picked repository, returns a file that holds secrets by name, or serves anyone but the owner blocks release.

## Source-lineage note

Local engineering evidence under the repository workflow. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
