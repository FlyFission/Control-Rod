# Subscription Chat and Council

This development profile serves one local owner at http://localhost:7300. Use public sample questions only. Turn off extra usage, credit purchases and balance fallback in the relevant accounts before testing. Each selected provider can consume quota. Control Rod does not check account balances, change billing settings, or guarantee zero cost.

## Start an isolated profile

On macOS or Linux, run the following from the root of this branch with Git, Node 22.24+, pnpm 10.28 and Go 1.24.7+. Use a separate browser profile. A new private directory keeps this test separate from existing conversations and projects. Repeat with the same directory to restore a session.

```bash
umask 077
export CONTROLROD_HOME="$HOME/.controlrod-subscription-pilot"
mkdir -p "$CONTROLROD_HOME"
pnpm --filter @control-rod/api... --filter @control-rod/web... install --frozen-lockfile
pnpm --filter @control-rod/api build
pnpm --filter @control-rod/web build
(cd daemon && go build -buildvcs=false -o "$CONTROLROD_HOME/chat-provider" ./cmd/chat-provider &&
 go build -buildvcs=false -o "$CONTROLROD_HOME/controlrod" ./cmd/controlrod)
export CONTROLROD_CHAT=1 CONTROLROD_UPDATE_CHECK=off
export CONTROLROD_CHAT_OWNER='Pilot'
export CONTROLROD_CHAT_PROVIDERS='codex,claude'
node services/api/dist/server.js
```

Choose the providers before starting. The first is the default. A single ID enables solo Chat. Two or three enable Council. Keep names comma-separated with no spaces. Unset legacy Chat model variables, custom origin and external database settings. Only the active first owner in the local organization with disclosure authority and the configured exact name can use this profile.

| ID | How to connect | Limits |
| --- | --- | --- |
| codex | Follow the private ChatGPT sign-in link in the terminal. Choose a listed model by number. | Uses the [ChatGPT plan](https://developers.openai.com/siwc/). No Codex token import or platform key. One account per profile. Registration identifiers persist locally. Tokens stay in memory. Sign in again after restart. |
| claude | Sign in to the native [Claude Code CLI](https://code.claude.com/docs/en/cli-reference) before startup. Use the standard login directory and a current release supporting restricted mode. | The existing runner verifies the native binary. Requires a first-party Pro, Max or Team login. A managed configuration or unexpected stream can cause refusal. Check Team policy before testing. |
| opencode-go/kimi-k3 | For your own interactive coding questions, turn off **Use balance** in [OpenCode Go](https://opencode.ai/docs/console/go/). Enter your Go key at the hidden terminal prompt. | Key is held in memory. One approved Go model at a time. The first request tests plan access. No other OpenCode endpoints. See the model list in services/api/src/chat/go-plan.ts. |

Gemini stays disabled for subscription Chat, second opinions and Council. The existing macOS Antigravity runner is for Code tasks and requires tools. It cannot be used as a text-only seat.

## Gemini eligibility

The first candidate is an owner-operated [official Antigravity CLI subagent](https://antigravity.google/docs/faq/) for a single, explicitly requested second opinion. Keep authentication in Google's unmodified runtime. Do not copy tokens, proxy inference, share accounts, or fall back to API keys. Require all of the following before enabling any external send.

- **Account and cost.** Confirm the personal Google AI Pro plan and disabled credit overages in the same session that would receive the question. Reject Cloud, business, unknown and pay-as-you-go routes. [CLI usage](https://antigravity.google/docs/cli/commands/usage/) reports quota. The [status line](https://antigravity.google/docs/cli/statusline/) can include an optional plan tier. Neither proves how a separate headless turn will be billed. The [credit setting](https://antigravity.google/docs/plans/) alone cannot establish the account type.
- **No tools.** Use a separate [custom agent](https://antigravity.google/docs/subagents/?tab=cli) with `excludeDefaultComponents: true` and `tools: []` in a fresh isolated directory. Require the [headless initialization event](https://antigravity.google/docs/cli/headless/) to confirm the selected agent, Gemini model, directory and empty tool list before writing any conversation bytes. If initialization needs input first, stop. Configuration alone is insufficient.
- **No implicit consent.** Preview the named destination, original public sample question and frozen excerpts. Exclude the original answer and history. Refuse the entire panel before calling any provider if any requested seat is unavailable. Stop on cancellation, quota exhaustion, or identity drift. Never reroute.

These are admission requirements, not a connection procedure. No documented same-session billing proof has been established. Keep the route disabled until a signed-in owner can confirm both isolation and plan-only use in a controlled sample.

## Try a small question

1. Open the address after the server reports readiness. Enter the printed setup code and the exact owner name, here **Pilot**. Keep codes, login links and credentials private.
2. Ask “Which two tests would catch a duplicate job after a network timeout?” Review recipients and context. Cancel once, then confirm a public sample send. Expect incremental output where supported.
3. Choose a second opinion. A different provider gets the original question and frozen passages without the first answer. Compare both answers. Then select Council, choose the order and ask a new question. Expect one separate answer per provider, in sequence. There is no hidden judge, automatic rerouting, consensus score or approval.
4. For the terminal, select **History → Connect a terminal** in the browser. In another window run the command below, then enter `/pair` and paste the one-time code at the masked prompt. Try `/model`, `/council`, `/challenge`, `/compare`, `/code` and `/chat`. Use the menu keys shown in the terminal.
5. Try Stop during a response. An already submitted request can still count toward provider usage. Refresh before continuing a disconnected conversation. A failed seat ends that panel. Earlier text can remain visible on a failed turn.

```bash
CONTROLROD_HOME="$HOME/.controlrod-subscription-pilot" CONTROLROD_CHAT=1 "$HOME/.controlrod-subscription-pilot/controlrod" tui --view chat --api http://127.0.0.1:7300
```

## Disclosure and rollback

Quick can send up to six completed question/answer pairs from the selected branch for that provider, with each answer limited to 4096 UTF-16 units. The same ID can use a different model or account after reconfiguration. Use a new private profile when changing accounts. Evidence turns send selected excerpts. Direct TSV lookup stays local. Public classification is a human decision. The app does not redact confidential information. The browser and terminal preview the data scope, and the server validates named recipients on each request.

Claude receives JSON through stdin in a temporary directory. Authentication and executable checks run first. Tool restrictions apply at launch. Stream initialization checks happen **after** handing the prompt to the CLI. Synthetic fixtures cannot prove the behavior of a specific installation, account or managed policy.

Use Ctrl+C to stop the process. Restart without the Chat variables for normal operation. The private database retains conversation history. Ending the process drops in-memory credentials. To withdraw provider authorization, use the provider's connected-app settings or revoke the Go key. No account calls, quota measurements or live provider acceptance are part of automated tests.
