# Providers

This page lists the agent CLIs the daemon knows about and what each one is allowed to do. The table is generated from the daemon's adapter registry (`RegisteredAdapters` in `daemon/internal/runner/adapter.go`). A test fails when the table and the registry disagree, so the table cannot go stale.

Do not edit the table by hand. To regenerate it after a change to an adapter:

```
cd daemon && go test ./internal/providermatrix -run TestProvidersDocMatchesRegistry -update
```

This page describes the code. It is not a compliance certification.

<!-- providermatrix:begin -->
| Runtime | Roles | Output format | Tool allowlist | Native sandbox | Network host limit | Multi-vendor | Config isolation | Sandbox required | Confinement gap | Platform limit | Offered by Detect | Daemon runs it |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `claude` (Claude Code) | author, pre-check, intake | stream-json | yes | command-sandbox | yes | no | --restricted, --strict-mcp-config, --mcp-config, --setting-sources, --disable-slash-commands, --no-session-persistence | yes | none | none | when `claude` is on PATH | yes |
| `codex` (Codex) | author, pre-check, intake | json | no | permission-profile | no | no | --ignore-user-config, --ignore-rules, --ephemeral | yes | none | none | when `codex` is on PATH | yes |
| `grok` (Grok CLI) | author, pre-check, intake | grok-bridge | yes | none | yes | no | grok-bridge, agentProfile.tools, x.ai/hooks, HOME, seatbelt | yes | none on macOS; refused elsewhere (reason in the notes below) | macOS only | when `grok` is on PATH | on macOS only |
| `opencode` (OpenCode) | author, pre-check, intake | json | no | none | yes | yes | OPENCODE_CONFIG | yes | Control Rod does not yet configure OpenCode's permissions from the run's policy or wrap it in a sandbox, and OpenCode's model vendor depends on its own configuration, so the run's disclosure lane cannot be checked. | none | when `opencode` is on PATH | no |
| `agy` (Antigravity CLI) | author, pre-check, intake | stream-json | yes | terminal-sandbox | no | no | --settings, --disable-slash-commands | yes | none on macOS; refused elsewhere (reason in the notes below) | macOS only | when `agy` is on PATH | on macOS only |
| `omp` (Oh My Pi) | author, pre-check, intake | ndjson | no | none | yes | yes | OMP_CONFIG_DIR | yes | Control Rod does not yet wrap Oh My Pi (omp) in an outer sandbox bridge (ADR 0021) or enforce single-vendor model-family pinning (O6 quorum) for its multi-provider routing. | none | when `omp` is on PATH | no |
| `fake` (fake) | author, pre-check, intake | text | no | none | no | no | none | no | none | none | test flag only | yes |
| `practice` (Practice agent) | intake, author | events | no | none | no | no | none | no | none | none | always | yes |
| `practice-check` (Practice checker) | pre-check | events | no | none | no | no | none | no | none | none | always | yes |
<!-- providermatrix:end -->

How to read the table:

- Capability columns are the fields of `Capabilities` (`adapter.go`). They describe the adapter. Only `ConfigIsolation` is read by attestation.
- Sandbox required: the daemon refuses the runtime without a sandbox policy.
- Confinement gap: the reason the daemon will not start the runtime. A macOS-only runtime has no gap on macOS and a gap elsewhere. Its reason differs by platform, so the table states the rule and the reasons are in the notes below. A test checks the rule against the code on macOS and on Linux.
- Offered by Detect: what makes the daemon offer the runtime. It is read by calling the adapter's `Available` with stubbed lookups and no environment variables. "Always" for the practice runtimes means every machine unless `CONTROLROD_PRACTICE=0` (`daemon/internal/runner/adapter_practice.go:69`).
- Daemon runs it: `yes` means the daemon will start the runtime once the probe passes. `on macOS only` means it will start only where its confinement gap is empty, which is macOS. `no` means it is listed and never started.

## Not supported, and why

Two registered runtimes are listed as not ready and never started. Each implements `AwaitingConfinement` (`daemon/internal/runner/adapter.go:56`), so `PreflightHost` and `Command` refuse it with the reason below. The reasons are the text in the code.

- **OpenCode** (`opencode`): Control Rod does not yet configure OpenCode's permissions from the run's policy or wrap it in a sandbox, and OpenCode's model vendor depends on its own configuration, so the run's disclosure lane cannot be checked. (`daemon/internal/runner/adapter_opencode.go:12`)
- **Oh My Pi** (`omp`): Control Rod does not yet wrap Oh My Pi (omp) in an outer sandbox bridge (ADR 0021) or enforce single-vendor model-family pinning (O6 quorum) for its multi-provider routing. (`daemon/internal/runner/adapter_omp.go:16`)

The code says an adapter leaves this state when its confinement is built and qualified (ADR 0021), under its own change record (`adapter.go:54`). Whether either runtime is enabled is an owner decision and is not made on this page.

Grok CLI and Antigravity CLI run on macOS only. Elsewhere they are listed and never started. The reasons the code gives off macOS:

- **Grok CLI** (`grok`): Control Rod fences Grok CLI with macOS Seatbelt profiles; on this platform it has no fence for Grok's own file tools, so Grok is not started here. (`daemon/internal/runner/adapter_grok.go:50`)
- **Antigravity CLI** (`agy`): Antigravity's terminal sandbox has been measured on macOS only; on this platform Control Rod has not checked that its commands cannot read your logins or reach the network. (`daemon/internal/runner/adapter_agy.go:42`)

## What the adapter contract covers today

The `Adapter` interface (`daemon/internal/runner/adapter.go:28`) has these methods:

- `ID`, `Binary`, `DisplayName` (`adapter.go:29`): names.
- `Capabilities` (`adapter.go:32`): the descriptive fields in the table.
- `Providers` (`adapter.go:34`): run-record names that select the runtime.
- `Available` (`adapter.go:39`): whether Detect offers the runtime.
- `Probe` (`adapter.go:42`): checks the CLI and records its version.
- `Command` (`adapter.go:43`): builds the process to start, under the run's sandbox policy.
- `LaunchInfo` (`adapter.go:44`): the launch record for the run.
- `Normalize` and `TurnEnd` (`adapter.go:45`, `adapter.go:46`): turn one stream line into events, and say whether a turn ended or failed.
- `SandboxRequired` (`adapter.go:47`): the security gate `Command` uses.

Optional interfaces extend an adapter without changing `Adapter`: confinement (`adapter.go:56`), macOS only (`adapter.go:72`), a permission hook (`adapter.go:159`), a CLI preflight (`adapter.go:179`), stream metadata (`adapter.go:242`) and others in the same file.

Outside the interface, the daemon does these itself for every runtime:

- Cancellation: a stop is handled by the daemon, which captures `out/` once the run is frozen (`daemon/internal/runner/daemon.go:1942`) and uses the stop signals named in `daemon/internal/runner/contain.go:160`. An adapter has no cancel method.
- Result extraction: the daemon reads the run's `out/` folder. An adapter returns no result. The one exception is a runtime with no process, which fills `out/` itself (`daemon/internal/runner/daemon.go:1072`, `daemon/internal/runner/daemon.go:1081`).
- Usage: token counts come from the shared stream parser's `usage` events (`daemon/internal/runner/events.go:55`, `daemon/internal/runner/events.go:117`). An adapter with its own stream format must emit those events from `Normalize`. The model a runtime reports is read by `ReportedModel` (`daemon/internal/runner/label.go:139`) unless the adapter implements `StreamMetadataParser`.

## The web list

The runtime list in the web app (`apps/web/src/lib/runtimes.ts`) is maintained by hand. Its `runnable` flag and `unavailableNote` function are not generated from this table. Its model lists are read from `daemon/internal/runner/models.json`. When you change which runtimes are enabled, update that file by hand as well.

## Proposed next steps that need the owner's signature

Each item edits `daemon/internal/runner/`, which is a trust surface, so none of them is started without the owner's yes. These are options with a rough size, not commitments.

1. **A contract version constant, shown in the daemon's runtime listing.** A number that changes when the `Adapter` contract changes, so a client can tell which contract a daemon speaks. Size: small (under a day, one constant, one field in the listing, one test). Value: lets this page and the web app check they match the daemon.
2. **One env-gated real-login smoke test for each enabled adapter.** Today `agy` has a live qualification test (`daemon/internal/runner/adapter_agy_darwin_test.go:27`, switched on by `CONTROLROD_QUALIFY_AGY=1`). The idea is a short test of the same kind for each runtime the daemon starts (`claude`, `codex`, `grok`), skipped unless its variable is set. Size: medium (about one day for each adapter, plus a few prompts on the owner's login each time). Value: catches a CLI update that breaks a run before a user does.
3. **The OpenCode decision (pull request #277).** Choose one: build OpenCode's confinement and qualify it (large, a change record and a live test run), leave it listed as not ready (none), or remove it from the registry (small). The code now says it cannot run work (`adapter_opencode.go:12`).
4. **A Gemini CLI adapter, if the spike is taken up.** Read the spike in `docs/research/2026-12-gemini-cli-adapter-spike.md` first. The first step is only its qualification test (about one day). An adapter after that is medium to large and depends on what the test finds. The spike's confidence is low to medium that it is worth doing next to `agy`.

