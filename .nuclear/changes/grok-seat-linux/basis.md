# Basis: Grok CLI on Linux

**Change slug:** `grok-seat-linux`
**Owner:** Ben Huffer
**Date:** 2026-12-08
**Decision this basis supports:** whether Grok CLI leaves `AwaitingConfinement` on Linux and WSL2, fenced by bubblewrap instead of Seatbelt.

## Mission / need

The council of agents is Control Rod's core promise, and Grok was the only seat that a Linux user could install but never use. The owner asked for the council gaps to be closed (2026-12-08, project chat: "Execute all of these, especially any that dont need my permission"); the project's coordinator named "Grok beyond macOS" as one of them.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Close the council gaps, Grok beyond macOS among them. | "Execute all of these, especially any that dont need my permission, I am going to bed" | 2026-12-08, Control Rod project chat | Build the change and leave it ready for review. | Merging: this record touches a trust surface (`daemon/internal/runner/`) and needs the owner's recorded yes. |
| D2 | Use bubblewrap with a Unix-socket relay for Grok's network on Linux, rather than leaving the Grok process with the host network. | none: authoring agent's choice, open to the owner | 2026-12-08, this thread | Keeps the macOS limit (Grok reaches only its proxy). | Any change to the macOS fence. |

## Measured facts (this container, Linux x86_64, bubblewrap 0.9, 2026-12-08)

- Grok CLI supports Linux x86_64 and arm64 (glibc 2.28 or later) per xAI's install page; `npm install -g @xai-official/grok` installs a static ELF (`grok-native`), here version 1.0.106.
- `grok agent stdio` answers `initialize` and `session/new` with no login on Linux, and stops at the first prompt-bearing step with "Authentication required". With no login, its debug log never reaches the allowlist line, so the allowlist check was not observed on Linux.
- Through `Command`, launch by digest (an open descriptor) and the Linux fence, the real Grok 1.0.106 started, read its program from the descriptor mounted into the sandbox, created its session and logs in the writable folders, and failed only on authentication.
- bubblewrap's mounts apply in order, so an empty tmpfs over the home folder followed by binds puts back exactly the workspace, the run home and Grok's named files. A new network namespace has only loopback: a host TCP port, a host abstract Unix socket and a filesystem socket under `/tmp` were unreachable from both sandboxes; the relay's loopback port reached the egress filter, which refused a host outside its list.

## Scope

In scope: `daemon/internal/runner` (Linux fence, the fence interface the bridge now uses, the relay, adapter platform gates, the daemon's launch confirmation for a bridged runtime, tests), `daemon/cmd/controlrod` (hidden `grok-bridge-relay`), `apps/web` (Grok no longer marked macOS only), docs and site wording, and this packet. Out of scope: the macOS profiles (unchanged), Windows outside WSL2, checkout authoring and network work for Grok, kernel, policies, workflows, spec, ADRs.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| Grok on Linux delegates the same four tools over ACP as on macOS. | Same binary family; the bridge refuses any other tool by allowlist and hook, and the allowlist check fails the run closed. | A live Linux run where the allowlist line is missing (the run stops) or a tool runs in-process. |
| bubblewrap can create user and network namespaces on the host. | Preflight runs the same probe as for Claude Code and Codex and refuses with the fix. | A host where it cannot: the run is refused, never started unfenced. |
| A socket on a read-only mount is still connectable, so sockets must be hidden or unreachable. | Linux permission rules. | Covered: runtime and temporary folders are empty and the network namespace hides abstract sockets. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Earlier record: [grok-seat](../grok-seat/ship.md). Sandbox decision: [ADR 0021](../../../docs/adr/0021-native-cli-sandboxes.md). Seats: [ADR 0024](../../../docs/adr/0024-council-first.md).

## Exit criteria

Grok CLI runs author (outside a checkout), intake and pre-check work on Linux and WSL2 through the same ACP bridge as on macOS, with the two Seatbelt profiles replaced by two bubblewrap sandboxes that keep the same limits: Grok with no network but a relay to the host-allowlist proxy, reading only its named login files, never writing the workspace; each command with no network, no home folder, login or run home, and writes only where the role may write. The fence is measured on Linux with positive and weakened controls, a live prompt qualification passes on a Linux machine with a Grok login, and the owner has made the merge decision.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
