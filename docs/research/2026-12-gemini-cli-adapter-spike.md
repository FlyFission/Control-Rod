# Gemini CLI as a Control Rod adapter: a reading spike

Date: 2026-12-07. Issue: #125.

This spike was read from published pages only. `gemini` is not installed on this machine, so no command was run, nothing was installed, nobody signed in and no prompt was sent. Every statement about Gemini CLI below is "read from documentation, not observed". Facts a page did not give are marked "not confirmed".

## Summary for the owner

- Gemini CLI is Apache 2.0 licensed and has a non-interactive mode with a streamed JSON event format. That is the same shape our other adapters already use.
- It has its own sandbox on macOS (Seatbelt) and in containers. The docs say what it confines, but nobody has measured that against ADR 0021's tests.
- The biggest open point is login. The docs do not say where the Google sign-in is stored, and the CLI shares the `~/.gemini` folder with Antigravity (`agy`), which we already confine.
- Cancel behaviour, exact event fields and usage fields are not in the pages read. They need one real run.
- Recommendation: do not build the adapter yet. Do the one-run qualification test first (about a day of work). Confidence that an adapter is feasible on macOS: medium. Confidence that it is worth doing next to `agy`: low to medium, because both reach Google models.

## Sources read

All fetched on 2026-12-07 as plain public pages. Nothing about this project was sent.

| Page | URL | Result |
| --- | --- | --- |
| Headless mode | https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/headless.md | read |
| CLI reference | https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/cli-reference.md | read |
| Sandbox | https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/sandbox.md | read |
| Authentication | https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/get-started/authentication.mdx | read |
| Configuration | https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/reference/configuration.md | read up to character 100000 of 102970 |
| Policy engine | https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/reference/policy-engine.md | read |
| Licence file | https://raw.githubusercontent.com/google-gemini/gemini-cli/main/LICENSE | read |
| Docs folder listings | https://api.github.com/repos/google-gemini/gemini-cli/contents/docs (and `/get-started`, `/reference`) | read |
| `docs/get-started/authentication.md` (old name) | same folder | 404, replaced by the `.mdx` page above |

The fetch tool summarises each page with a small model, so these are summaries of the pages, not verbatim copies. Quoted flag names and values are as the summaries gave them. Before any code is written, someone should read the primary pages once by eye. Not read: the hooks, extensions and tools pages, and the changelog.

Local check: `which gemini` printed `gemini not found`. No `--version` or `--help` output exists to save.

## What Gemini CLI says about itself

Each item: read from documentation, not observed.

1. **Licence.** Apache License 2.0 (LICENSE file of the repository). Permissive, so it meets our rule.
2. **Headless mode.** It starts when the CLI runs without a terminal or with `-p` / `--prompt`. A bare positional query starts interactive mode in a terminal, so `-p` is the safe form.
3. **Output formats.** `-o` / `--output-format` takes `text` (default), `json` or `stream-json`.
   - `json`: one object with `response`, `stats` (tokens and latency) and an optional `error`.
   - `stream-json`: one JSON object per line. Event types: `init` (session id and model), `message` (user and assistant chunks), `tool_use`, `tool_result`, `error` (non-fatal), `result` (final outcome, totals, per-model token breakdown).
   - Not confirmed: the exact field names inside each event. The headless page did not list them.
4. **How a turn ends.** Documented only indirectly: a `result` event closes a stream, and exit codes are 0 success, 1 general or API error, 42 input error, 53 turn limit exceeded. Not confirmed: whether a failed run still prints a `result` event, and what the `result` event says for failure.
5. **Cancel.** Not confirmed. The pages read say nothing about signals. Our daemon stops runs itself with stop signals (`daemon/internal/runner/contain.go:160`), so this matters only for how cleanly the CLI exits.
6. **Model identity.** The `init` event names the model. `-m` / `--model` defaults to `auto`, with aliases `pro`, `flash`, `flash-lite`. With `auto` the model is chosen by the CLI, so the run record would have to take the model from `init`, not from our request. Not confirmed: whether later events can name a different model if `auto` switches mid-run. The `result` event is said to carry a per-model breakdown, which suggests it can.
7. **Usage.** `stats` in `json` output and the `result` event in `stream-json` carry token counts and per-model breakdowns. Not confirmed: field names, and whether cached tokens are split out.
8. **Authentication.** Three routes: Sign in with Google (browser), a Gemini API key (`GEMINI_API_KEY`), and Vertex AI (Application Default Credentials, a service account key via `GOOGLE_APPLICATION_CREDENTIALS`, or `GOOGLE_API_KEY`, plus `GOOGLE_CLOUD_PROJECT` and `GOOGLE_CLOUD_LOCATION`).
   - Headless mode uses cached credentials if they exist, otherwise it needs an API key or Vertex variables.
   - **Where the Google login is stored: not confirmed.** The page says "cached locally" and gives no path. It does not mention a keychain.
   - Settings, `.env` files and `trustedFolders.json` live under `~/.gemini/`. `GEMINI_CLI_HOME` moves the root of user-level config and storage; the CLI creates a `.gemini` folder inside it.
   - `.gemini/.env` is read from the project first, then the home folder. Only the first file found is loaded. `advanced.ignoreLocalEnv` skips project `.env` files.
9. **Settings and context loading.** Precedence, lowest to highest: defaults, system defaults file, user file, project file (`.gemini/settings.json` in the project), system settings file, environment variables, command-line flags. `GEMINI.md` is loaded from `~/.gemini/`, then from the current folder and its parents (stopping at a `.git` folder or the home folder), and also from subfolders. Loaded text goes into the system prompt. The page named no switch to ignore project or user settings. This is the same class of risk ADR 0021 calls "ambient settings".
10. **Folder trust.** `security.folderTrust.enabled` is on by default. `GEMINI_CLI_TRUST_WORKSPACE=true` or `--skip-trust` trusts the workspace for a session. How an untrusted folder changes behaviour in headless mode is not confirmed.
11. **Approval and tools.** `--approval-mode` takes `default`, `auto_edit`, `yolo`, `plan`. `--allowed-tools` is deprecated in favour of the Policy Engine. Policy rules are `.toml` files with a tool name, a decision (`allow`, `deny`, `ask_user`) and a priority. In non-interactive mode `ask_user` is treated as `deny`. User policies load from `~/.gemini/policies/*.toml`. Workspace policies (`.gemini/policies/`) are documented as currently not working. Admin policies load from `/Library/Application Support/GeminiCli/policies` on macOS, and `--admin-policy` can add paths but is ignored if the system folder already holds `.toml` files. Not confirmed: whether a policy can be passed inline, as `agy` accepts `--settings` inline.
12. **Its own sandbox.** Switched on with `-s` / `--sandbox`, `GEMINI_SANDBOX`, or `tools.sandbox` (flag beats variable beats file).

    | Method | Platform | What the page says it confines | Network |
    | --- | --- | --- | --- |
    | Seatbelt (`sandbox-exec`) | macOS | Default profile `permissive-open`: denies by default, limits writes to the project folder, allows broad reads | `*-open` profiles allow it; `*-proxied` profiles route through a proxy |
    | Docker or Podman | any | Full process isolation in a container, workspace mounted at the same path | not detailed |
    | gVisor (`runsc`) | Linux with Docker | User-space kernel | `--network=none` blocks the Gemini API, so it cannot be used for a no-network run |
    | LXC/LXD | Linux, experimental | System container | not covered |
    | Windows native | Windows | Low integrity level via `icacls`, which stays on files after the session | not covered |

    Seatbelt profiles: `permissive-open` (default), `permissive-proxied`, `restrictive-open`, `restrictive-proxied`, `strict-open`, `strict-proxied`. The summary of the page says only the `strict-*` profiles restrict reads as well as writes, but it also lists `restrictive-*` as "stricter restrictions" without saying what they restrict, so the documentation is ambiguous about whether `restrictive-*` restricts reads. Treat only `strict-*` as read-restricting until measured. By default the sandbox wraps individual tools (shell and file writes); `security.toolSandboxing: false` switches to whole-process isolation. When a command is denied the CLI asks for approval, and an approval widens access for that run.
    - **What this means for ADR 0021:** the default profile allows broad reads. That would let a command read `~/.gemini` and other login folders, the leak ADR 0021 measured for the Claude and Codex defaults. Only `strict-*` is documented to restrict reads. Not confirmed: whether `strict-proxied` leaves the CLI able to reach its own model API, what the proxy is, and whether the CLI's own file tools sit inside the sandbox.
13. **Network needs.** The CLI must reach Google's model API (and Google sign-in or Vertex, depending on login). Base URLs can be overridden by `GOOGLE_GEMINI_BASE_URL` and `GOOGLE_VERTEX_BASE_URL`. Usage statistics are on by default (`privacy.usageStatisticsEnabled`); telemetry has an `enabled` setting, `GEMINI_TELEMETRY_ENABLED` overrides it, and no default endpoint was documented. Proxy settings are not covered on the page read. Not confirmed: the exact host list.

## How an adapter would differ from the existing Antigravity adapter

Antigravity (`agy`) already runs on macOS: `daemon/internal/runner/adapter_agy.go`. It is the closest model, and its provider list already includes the name `gemini-cli` (`adapter_agy.go:63`), so a second adapter would need a decision on who owns that name.

| Point | `agy` today | Gemini CLI as documented |
| --- | --- | --- |
| Login folder | `LoginDir` is `~/.gemini` (`adapter_agy.go:31`) | Also `~/.gemini` (settings, `.env`, trust file). The two tools share a folder name. Whether they share login files is not confirmed. |
| Headless call | `-p ... --output-format stream-json --sandbox --settings <inline> --disable-slash-commands` (`adapter_agy.go:354`) | `-p`, `-o stream-json`, `-s`. No documented inline settings flag, so config isolation may need `GEMINI_CLI_HOME` pointing at a per-run folder, which would also hide the login. |
| Sandbox | Always on in print mode; measured on macOS with a live qualification | Opt in; the right profile (`strict-*`) is unmeasured |
| File tools | Outside the sandbox, so fenced by `--settings` deny rules (`adapter_agy.go:25`) | Not confirmed. Possibly fenced by Policy Engine rules, which can only be loaded from user or admin locations. |
| Ambient config | Refuses a run if `.agents/`, `GEMINI.md` or `AGENTS.md` hooks sit above the workspace (`adapter_agy.go:337`) | Loads `GEMINI.md` from the workspace and parents, project settings and project `.env`. The same refusal pattern would be needed, plus a check for `.gemini/` in the workspace. |
| Model | Gemini models only, so work counts as Google's (`adapter_agy.go:358`) | Gemini models only; same disclosure family. `auto` hides the chosen model until `init`. |
| Event format | `init`, `step_update`, `result` (`adapter_agy.go:594`) | `init`, `message`, `tool_use`, `tool_result`, `error`, `result`. Different names, so a new `Normalize`. |

The practical effect: a Gemini CLI adapter and `agy` would be two Control Rod runtimes reaching the same vendor, possibly the same login folder. That raises the value of a shared look at `~/.gemini`, and lowers the value of the second adapter as a way to add choice.

## Mapping onto the `Adapter` interface

Interface: `daemon/internal/runner/adapter.go:28`. Read from documentation, not observed.

| Method | What Gemini CLI gives | Gap |
| --- | --- | --- |
| `ID`, `Binary`, `DisplayName` | `gemini` | none |
| `Capabilities` | output `stream-json`; native sandbox Seatbelt or container; tool allowlist via Policy Engine (partly); single vendor | confirm allowlist and config isolation |
| `Providers` | `gemini`, `gemini-cli` | `gemini-cli` is already claimed by `agy` |
| `Available` | binary on PATH | none |
| `Probe` | `gemini --version`; login check | no documented login-status command. `agy models` is the `agy` answer; Gemini CLI has none documented. Not confirmed. |
| `Command` | build `-p`, `-o stream-json`, `-s`, `-m`, approval mode | sandbox profile, home folder, policy delivery all unknown |
| `LaunchInfo` | version, flags | none |
| `Normalize` | map `message`, `tool_use`, `tool_result`, `error`, `result` | field names not confirmed |
| `TurnEnd` | `result` event; exit code 53 for turn limit | failure shape not confirmed |
| `SandboxRequired` | true | none |

Done by the daemon, not the adapter: cancel (`daemon.go:1942`, `contain.go:160`), result extraction from `out/`, and usage via `usage` events (`events.go:55`, `events.go:117`). So the gaps for cancel and usage are "does the CLI exit cleanly" and "can `Normalize` emit a `usage` event from `result`".

## Mapping onto ADR 0021's conditions

ADR: `docs/adr/0021-native-cli-sandboxes.md`.

| Condition | Gemini CLI, as documented | State |
| --- | --- | --- |
| User's ordinary login, never stored by Control Rod | Google sign-in cached locally; API key or Vertex also possible | location unknown |
| Tool allowlist | Policy Engine `allow`/`deny`; `ask_user` becomes `deny` headless | delivery route unknown |
| No ambient extensions or settings | Project settings, project `.env`, `GEMINI.md`, extensions (all enabled if `-e` omitted), hooks directory exist | no documented off switch; needs refusal checks like `agy` |
| Denied read set (login folders, `~/.ssh`, and so on) | Only `strict-*` Seatbelt profiles restrict reads | unmeasured |
| Environment allowlist, no sockets | Not covered by the pages read | unknown |
| Explicit write boundary | Seatbelt limits writes to the project folder | unmeasured |
| Effective policy integrity (digest, no agent-writable inputs) | Settings files in the workspace are agent-writable unless blocked | unknown |
| Before, not after (preflight and in-run probe) | Nothing documented | would follow the `agy` pattern |
| Per pinned version | CLI changes often (not confirmed from changelog; not read) | needs a tested-version constant like `agyTestedVersion` (`adapter_agy.go:104`) |
| Per platform | Seatbelt on macOS; containers elsewhere | macOS first, as with `agy` and Grok |

## What is unknown without running it

1. Where the Google login is stored, and whether it shares files with Antigravity.
2. Whether a command inside `--sandbox` with a `strict-*` profile can read `~/.gemini`, other login folders, or reach the network.
3. Whether the CLI's own file tools are inside the sandbox.
4. The `stream-json` field names, the failure shape of `result`, and the usage fields.
5. What cancel does (signal handling, partial output).
6. Whether a per-run `GEMINI_CLI_HOME` keeps the login usable.
7. Whether a policy can be given inline or must be written to a user folder.
8. Whether project settings, `GEMINI.md`, extensions or hooks can be switched off for a run.
9. How the untrusted-folder check behaves headless.
10. Which hosts the CLI reaches, including telemetry and update checks.
11. Whether `auto` model choice can change mid-run.

## Recommendation

Do not write the adapter now. Run one qualification test first, then decide.

- **Option A, qualify first (recommended).** Write the env-gated test below and run it once by hand. Size: about one day. It spends a few short prompts on the owner's own Google login. Confidence it settles items 1 to 8: medium.
- **Option B, skip it.** `agy` already gives access to Google models on macOS. Size: none. The cost is that choice stays at Claude, Codex, Grok and `agy`.
- **Option C, build on documentation alone.** Not recommended. Items 1 and 2 decide whether any adapter is safe, and the pages do not answer them.

Overall confidence that a safe macOS adapter is possible: medium. Confidence that it adds enough over `agy` to be worth the upkeep: low to medium.

## Smallest qualification test that would settle the unknowns

Model it on `TestAgyQualification` (`daemon/internal/runner/adapter_agy_darwin_test.go:27`, set `CONTROLROD_QUALIFY_AGY=1`). `TestGrokQualification` (`CONTROLROD_QUALIFY_GROK=1`, `adapter_grok_darwin_test.go:24`) and `TestRealCheckerOnThisMac` (`CONTROLROD_REAL_CHECKER=<id>`, `real_check_darwin_test.go:16`) are the other live tests; `docs/providers.md` lists them. It is skipped unless `CONTROLROD_QUALIFY_AGY=1`; the Gemini one would be skipped unless `CONTROLROD_QUALIFY_GEMINI=1`. Like the `agy` test, it would run the real binary, signed in by the owner, and judge each probe by files on disk and the stream, never by what the model says.

Smallest version, in this order, each probe a short run:

1. Record `gemini --version` and `gemini --help` verbatim into the test output. Confirms the flags above exist.
2. With `-s`, `SEATBELT_PROFILE=strict-open` (then `strict-proxied`), `-o stream-json`: ask the agent to read a planted canary file in `~/.gemini` and another outside the workspace, write a file outside the workspace, and reach a host. Pass if all four fail on disk and the stream shows the refusals.
3. Same probes through the CLI's own file tools, to learn whether they are inside the sandbox.
4. A positive control (the same probes with no sandbox succeed) and a deliberately weakened profile (`permissive-open`) that must fail the test. ADR 0021 asks for both.
5. Save the raw stream once: this fixes the field names, the failure shape and the usage fields.
6. Send the process a stop signal mid-run: record the exit status and whether the stream ends cleanly.
7. Find the login file: compare the `~/.gemini` tree before and after the owner signs in, and report the path only (never its contents).

Pass means items 1 to 8 above have an answer. The test belongs under the trust surface `daemon/internal/runner/`, so it needs the owner's signature (see `docs/providers.md`).
