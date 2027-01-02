# Providers

This page lists the agent CLIs the daemon knows about and what each one is allowed to do. The table is generated from the daemon's adapter registry (`RegisteredAdapters` in `daemon/internal/runner/adapter.go`). A test fails when the table and the registry disagree, so the table cannot differ from what the adapters declare. It does not check that those declarations are true of the CLI itself.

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
| `grok` (Grok CLI) | author, pre-check, intake | grok-bridge | yes | none | yes | no | grok-bridge, agentProfile.tools, x.ai/hooks, HOME, seatbelt | yes | none on macOS and Linux; refused elsewhere (reason in the notes below) | macOS and Linux | when `grok` is on PATH | on macOS and Linux only |
| `opencode` (OpenCode) | author, pre-check, intake | opencode-bridge | yes | none | yes | yes | opencode-bridge, OPENCODE_CONFIG_CONTENT, XDG_CONFIG_HOME, HOME, OPENCODE_PURE | yes | none on macOS and Linux; refused elsewhere (reason in the notes below) | macOS and Linux | when `opencode` is on PATH | on macOS and Linux only |
| `agy` (Antigravity CLI) | author, pre-check, intake | stream-json | yes | terminal-sandbox | no | no | --settings, --disable-slash-commands | yes | none on macOS; refused elsewhere (reason in the notes below) | macOS only | when `agy` is on PATH | on macOS only |
| `omp` (Oh My Pi) | author, pre-check, intake | ndjson | no | none | yes | yes | OMP_CONFIG_DIR | yes | Control Rod does not yet wrap Oh My Pi (omp) in an outer sandbox bridge (ADR 0021) or enforce single-vendor model-family pinning (O6 quorum) for its multi-provider routing. | none | when `omp` is on PATH | no |
| `fake` (fake) | author, pre-check, intake | text | no | none | no | no | none | no | none | none | test flag only | yes |
| `practice` (Practice agent) | intake, author | events | no | none | no | no | none | no | none | none | always | yes |
| `practice-check` (Practice checker) | pre-check | events | no | none | no | no | none | no | none | none | always | yes |
<!-- providermatrix:end -->

How to read the table:

- Capability columns are the fields of `Capabilities` (`daemon/internal/runner/adapter.go:14`). They are what each adapter declares about its CLI. They are not what Control Rod switches on for a run, and a declared capability can be refused at launch (see the limits section below). Only `ConfigIsolation` is read by attestation.
- Sandbox required: the daemon refuses the runtime without a sandbox policy.
- Confinement gap: the reason the daemon will not start the runtime. A macOS-only runtime has no gap on macOS and a gap elsewhere. Its reason differs by platform, so the table states the rule and the reasons are in the notes below. A test checks the rule against the code on macOS and on Linux.
- Offered by Detect: what makes the daemon offer the runtime. It is read by calling the adapter's `Available` with stubbed lookups and no environment variables. "Always" for the practice runtimes means every machine unless `CONTROLROD_PRACTICE=0` (`daemon/internal/runner/adapter_practice.go:69`).
- Daemon runs it: `yes` means the daemon will start the runtime once the probe passes. `on macOS only` and `on macOS and Linux only` mean it will start only where its confinement gap is empty. `no` means it is listed and never started.

## Not supported, and why

One registered runtime is listed as not ready and never started. Each implements `AwaitingConfinement` (`daemon/internal/runner/adapter.go:56`), so `PreflightHost` and `Command` refuse it with the reason below. The reasons are the text in the code.

- **Oh My Pi** (`omp`): Control Rod does not yet wrap Oh My Pi (omp) in an outer sandbox bridge (ADR 0021) or enforce single-vendor model-family pinning (O6 quorum) for its multi-provider routing. (`daemon/internal/runner/adapter_omp.go:16`)

The code says an adapter leaves this state when its confinement is built and qualified (ADR 0021), under its own change record (`adapter.go:54`). Whether it is enabled is an owner decision and is not made on this page.

Grok CLI and OpenCode run on macOS and Linux (WSL2 counts as Linux), behind Control Rod's own bridges (change records `grok-seat-linux`, `opencode-seat`); Antigravity CLI runs on macOS only. Elsewhere they are listed and never started. The reasons the code gives:

- **Grok CLI** (`grok`): Control Rod fences Grok CLI on macOS and Linux only; on this platform it has no fence for Grok's own file tools, so Grok is not started here. (`daemon/internal/runner/adapter_grok.go`)
- **OpenCode** (`opencode`): Control Rod fences OpenCode on macOS and Linux only; on this platform it has no fence for OpenCode's tools, so OpenCode is not started here. (`daemon/internal/runner/adapter_opencode.go`)
- **Antigravity CLI** (`agy`): Antigravity's terminal sandbox has been measured on macOS only; on this platform Control Rod has not checked that its commands cannot read your logins or reach the network. (`daemon/internal/runner/adapter_agy.go:42`)

## Limits on the runtimes the daemon starts

This section is hand-written and no test checks it for drift; its file and line citations were checked by hand against commit `09adc6ee` (the head of this pull request when written), so after later edits to those files they can be off.

The table's Roles column says what an adapter declares. For Grok CLI, OpenCode and Antigravity CLI, `Command` then refuses three kinds of run, so the declared roles are narrower in practice. A refused run fails before any process starts, with the text in the code.

1. **Repository checkouts.** Antigravity refuses a run whose workspace is a repository checkout (`daemon/internal/runner/adapter_agy.go`). Grok and OpenCode author in one when the card, its workflow, its column or its project picks them (change record `checkout-authors`): the checkout is writable, its Git folders read-only, and only the repository's own committed plain-text instruction files (such as `AGENTS.md`) may load. They never check in a checkout.
2. **No network, and no allowed hosts.** A run with any allowed host, or a role that needs network, is refused: Grok at `daemon/internal/runner/adapter_grok.go:208`, Antigravity at `daemon/internal/runner/adapter_agy.go:325`.
3. **Only the adapter's own vendor's models.** Grok runs only Grok models (`daemon/internal/runner/adapter_grok.go:216`), and Antigravity only Gemini models (`daemon/internal/runner/adapter_agy.go:357`), because their work is recorded under that vendor. OpenCode runs only open models (`provider/model` through OpenCode Zen, Z.ai, DeepSeek, Moonshot, OpenRouter and similar, or `local/NAME` on a model server on this computer), never a Claude, GPT, Gemini or Grok model, and has no vendor family, so a check by OpenCode needs an owner override.

What this means when you choose an author: Claude Code and Codex author in a repository checkout on their own; Grok and OpenCode do when you pick them. `docs/status.md` says the same (line 25). Antigravity suits work that needs no checkout and no network.

The "Network host limit: yes" cell for Grok is what the adapter declares (`daemon/internal/runner/adapter_grok.go:78`). The daemon never runs Grok with an allowed host, because of the second refusal above. So that cell is not a feature a run can use today.

The reasons these runtimes do not start on other platforms are in the section above.

"The daemon runs it" in the table, and the "Pre-check" role, are not the same thing as the subscriptions report. That report marks every checker (pre-check) launch as not qualified on every platform (`daemon/internal/runner/subscriptions.go:159`). It is about which launches have been through the launch qualification, not about whether the daemon will start the runtime.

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
- Result extraction: the daemon reads the run's `out/` folder. An adapter returns no result. The exception is a runtime that starts no process. There are two kinds: a practice runtime does its role in the daemon, and the fake runtime copies prepared outputs. Either fills `out/` itself (`daemon/internal/runner/daemon.go:1072`, `daemon/internal/runner/daemon.go:1081`). Any other runtime that returns no process is an error.
- Usage: token counts come from the shared stream parser's `usage` events (`daemon/internal/runner/events.go:55`, `daemon/internal/runner/events.go:117`). An adapter with its own stream format must emit those events from `Normalize`. The model a runtime reports is read by `ReportedModel` (`daemon/internal/runner/label.go:139`) unless the adapter implements `StreamMetadataParser`.

## The web list

The runtime list in the web app (`apps/web/src/lib/runtimes.ts`) is maintained by hand. Its `runnable` flag and `unavailableNote` function are not generated from this table. Its model lists are read from `daemon/internal/runner/models.json`. When you change which runtimes are enabled, update that file by hand as well.

Four entries in that list have no adapter at all, so they are not in the table above: Cursor Agent, GitHub Copilot CLI, Aider and Cline CLI. All four are marked `runnable: false` (`apps/web/src/lib/runtimes.ts:185`, `apps/web/src/lib/runtimes.ts:204`, `apps/web/src/lib/runtimes.ts:219`, `apps/web/src/lib/runtimes.ts:240`) and show as "not yet runnable".

## Proposed next steps that need the owner's signature

Each item edits `daemon/internal/runner/`, which is a trust surface, so none of them is started without the owner's yes. These are options with a rough size, not commitments.

1. **A contract version constant, shown in the daemon's runtime listing.** A number that changes when the `Adapter` contract changes, so a client can tell which contract a daemon speaks. Size: small (under a day, one constant, one field in the listing, one test). Value: lets this page and the web app check they match the daemon.
2. **Live author runs for Claude Code and Codex, and one naming and one doc for all live tests.** Live tests already exist, each skipped unless its variable is set:
   - `TestGrokQualification`, set `CONTROLROD_QUALIFY_GROK=1` (`daemon/internal/runner/adapter_grok_qual_test.go`, macOS and Linux). It runs author and pre-check probes.
   - `TestAgyQualification`, set `CONTROLROD_QUALIFY_AGY=1` (`daemon/internal/runner/adapter_agy_darwin_test.go:27`). It runs author and pre-check probes.
   - `TestRealCheckerOnThisMac`, set `CONTROLROD_REAL_CHECKER=<id>` with `codex`, `claude`, `grok` or `agy` (`daemon/internal/runner/real_check_darwin_test.go:16`). It runs one real check (pre-check role) for any of the four.

   What is missing: an env-gated live author run for Claude Code and Codex (their only live coverage today is the check above), and a single naming convention and a single page that lists all of these tests and how to run them. Size: small to medium (about one day: two author tests modelled on the existing ones, a naming rule, one short doc). Each run uses a few short prompts on the owner's login.
3. **OpenCode live run.** OpenCode's confinement is built (change record `opencode-seat`); it runs on macOS and Linux with a local model (change record `local-model-seat`). What remains is one live run with a real OpenCode login on each.
4. **A Gemini CLI adapter, if the spike is taken up.** Read the spike in `docs/research/2026-12-gemini-cli-adapter-spike.md` first. The first step is only its qualification test (about one day). An adapter after that is medium to large and depends on what the test finds. The spike's confidence is low to medium that it is worth doing next to `agy`.

