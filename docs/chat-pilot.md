# Chat pilot for local development

**Scope** · Opt-in development build for disposable synthetic data. The API contract and CLI were reviewed for this draft. Installer and release decisions remain separate. This build does not start a job from a question or import a proposal. Keep normal Control Rod installations on their existing version.

**Terminal command change** · In this build, even with Chat off, `/code` selects Code and `/c` no longer starts a coding agent. Use the exact `/agent` command in Code to launch one. In the pilot, select a view with the Chat and Code controls or type `/chat` and `/code`. Switching views does not move private conversation text into a task.

## Try the two clients

Use a fresh development checkout and the repository's pinned prerequisites. Reserve port 7300 for this instance and use a separate browser profile. Never point this checkout at an existing data directory or database. Startup registers migration 033 even with Chat disabled. A previous reader may refuse that database. Use the same home in both terminals.

After the normal workspace install, build the API, browser and Go CLI. These sample commands use a POSIX shell. Set the model name to an installed, local Ollama tag. For a second seat, set CONTROLROD_CHAT_CHALLENGER to a different local tag before starting. The adapter uses 127.0.0.1 on port 11434. It does not install weights. Use a trusted local service and block external access when testing offline.

```sh
export CONTROLROD_HOME="$(mktemp -d)"
unset CONTROLROD_DATABASE_URL CONTROLROD_EXTERNAL_DATABASE CONTROLROD_PORT
export CONTROLROD_CHAT=1
export CONTROLROD_CHAT_MODEL='REPLACE_WITH_INSTALLED_MODEL_TAG'
pnpm --filter @control-rod/api build
pnpm --filter @control-rod/web build
(cd daemon && go build -o "$CONTROLROD_HOME/controlrod-pilot" ./cmd/controlrod)
node services/api/dist/server.js
```

Open http://localhost:7300 in the isolated browser and complete the normal first sign-in. Use **History → Connect a terminal**. In another shell set CONTROLROD_HOME to the exact temporary directory above, then run the following.

```sh
CONTROLROD_CHAT=1 "$CONTROLROD_HOME/controlrod-pilot" tui --api http://127.0.0.1:7300
```

Type `/pair` and press Enter first. Enter the one-time code only at the masked prompt. It expires after two minutes and the app exchanges it once for a separate terminal grant. Generating another code invalidates the previous code and terminal grant. A grant is a bearer secret, valid for up to ten minutes within the issuing process and session. Use a private terminal. Normal Code authentication is separate. The development commands above do not start a coding worker.

## Walkthrough

1. Ask a simple question. Auto normally chooses Quick. The first available words appear as the model generates. Try Stop and check that a partial answer remains marked incomplete.
2. Use `/threads` to resume that question in the terminal. Use `/code` to see work and `/chat` to return. Never paste a grant in a normal composer. An explicit task outside Chat retains existing Code semantics.
3. Select Sources or `/sources` and supply text. Grounded retrieves up to six passages. Research is also limited to selected text. Check the passages against each claim yourself. A matching excerpt alone cannot prove a generated interpretation.
4. For a deterministic table lookup in the browser, name a single pasted source `sample.tsv`. Use literal tabs, a header with units such as `Length [m]`, and unique keys in column one. Ask for the exact key and column label. The response copies cells directly with row and column references. Quoted fields and ambiguous row selection are refused.
5. With two configured models, try Council. The passes use fresh contexts, in sequence on one local service. A requested challenge can reuse pinned passages. A second model on the same runtime carries correlated risk.
6. Use `/brief` to edit a session note and `/export` to review a local text copy. Check it for secrets before saving. Private holds can be withdrawn. No approval, signature or Code import is available through Chat.

## Operating limits and recovery

Use one server process. State is stored as private thread, turn and hold rows. The database contains plaintext prompts and excerpts. The pilot retains a bounded replay journal per turn. No purge guarantee extends to backups or exported files. Limits include 200 turns per thread, two active turns per member, four per organization, one per thread, 120 seconds per turn and 4096 generated tokens per model request. These limits do not meter cost.

Stop turns, revoke access and shut down the server before changing configuration. Unset CONTROLROD_CHAT and restart the same reader to disable the pilot. For rollback use the original installation with its untouched data. Never run a down migration against user data. Reopen the pilot with its matching reader to mark orphaned runs interrupted. No automatic resubmission occurs.

See [synthetic evidence checks](../tests/chat/README.md). A single local provider, human inspection, isolated tests and synthetic inputs are the intended evaluation boundary. Connected providers, trusted classification, complete evidence checks, durable device identity and an approved Code import remain open.

## Choose how to answer

The browser places Sources, Depth and Model beside the message. In the terminal, Tab reaches each control. Press Enter to open it, use the arrow keys, then Enter to choose or Escape to dismiss. Slash commands remain available. A depth or model change applies to one question. New questions return to Auto and the default model.

| Selection | What the server does | Local model calls |
|---|---|---|
| Auto | Choose Quick for conversation, Grounded for attached evidence, or Research for a comparison of multiple attachments. Requests needing missing evidence ask for it. | At most one |
| Quick | Include up to six recent completed Quick exchanges on this branch with the same model. | One |
| Grounded | Retrieve up to six passages from explicitly attached text. Show the locations alongside the answer. | Zero or one |
| Research | Give multiple selected sources a chance to contribute before filling the remaining passage slots. Ask for differences, uncertainty and missing evidence. | Zero or one |
| Council | Give two separately configured models the same question and selected passages in fresh contexts. Show each response separately, in sequence. | Two if both succeed |
| Second opinion | Send a completed question and its frozen passages to the other configured model without answer history. | At most one more |

If the selected text has no matching passage, Grounded and Research show a source check. No model ran, so there is no second opinion to request. Council requires actual answer text from both models to finish successfully.

The server accepts only primary and challenger as solo choices. It resolves the names locally. An attachment named with the .tsv suffix uses direct lookup instead. Put a key containing spaces in double quotes. Model labels identify configured tags only. A shared process, related weights or equivalent tags can correlate the answers. Treat all answers as drafts. No selection changes the engineering mode, the signing policy, the official checker or the release gates.

For explicit interactive launch, use `controlrod tui --view chat` with the local feature enabled, or `controlrod tui --view code`. Specifying a legacy level still opens Code. The noninteractive Chat view shows a status frame only. The API's served HTML advertises the feature only when enabled. An unmarked production shell does not request Chat capabilities.
