# Chat

**Scope** · Chat opens by default, including when assistants need setup. Ask ChatGPT, Claude, Gemini or a model on this computer, alone or together. A question never starts a job. Chat has no authority to approve or sign work. You can take selected text into a separate Code draft for review.

## Your assistants

Chat finds the assistants already signed in on the computer that runs Control Rod. There is nothing to configure and no API key to paste.

| Assistant | Uses | Sign in once, on that computer |
|---|---|---|
| ChatGPT | OpenAI's Codex program, on your ChatGPT plan | `codex login` |
| Claude | Anthropic's Claude Code program, on your Claude plan | Run `claude` and sign in with your plan |
| Gemini | Google's Antigravity program, on your Google plan | Run `agy` and follow the sign-in |
| On this computer | Ollama, or another local model server | None |

An assistant that is not ready is listed with the one thing it needs. The line under the message box always says which companies the next question goes to.

## Voice

Open **Voice** and choose an installed English voice and reading speed. Use **Preview** to hear it. Select **Read new replies aloud in this chat** before sending, or tap **Listen** on an answer. **Stop audio** interrupts playback. Keep the written answer open for code, links and citations. A link alone does not establish that the assistant visited it.

**Dictate** listens for one question. Your browser may send audio to its speech service even when the text goes to a local assistant. Use typing for sensitive material. Review the transcript and press **Send**. If recognition is unavailable or denied, use your keyboard's dictation feature or type. If automatic playback is blocked, tap **Listen**. Playback requires a voice the browser identifies as local.

For a device check, try an ordinary question, interrupt playback, reopen the chat and confirm old answers stay silent. Repeat on the phone from the Home Screen icon and test microphone denial.

## Three ways to ask

| Choice | What happens | Typical time |
|---|---|---|
| **Chat** | One assistant answers. Switch between cloud assistants to continue with recent cloud history. Local answers and table lookups stay private and are left out. | Seconds |
| **Council** | Two to four assistants answer on their own, side by side. With **Second round** on, each then tests the others' answers with the names hidden. One of them sets out what they agree on, where they differ and what the evidence supports. | One to two minutes |
| **Deep research** | The lead plans a cited report. Assistants research its parts and look for gaps. Before you send, the composer shows the planned check. The report tells you who checked the claims or why the check was incomplete. | About five to ten minutes |

Deep research prefers a reader from another company. With fewer readers, the lead may check its own report or another assistant from the same company may check it. The preview assumes Gemini can only search. The report uses the assistants’ actual capabilities and names any replacement for the planned reviewer. A search-only check relies on search results. These checks apply to the report and do not count as a Code pre-check.

Every answer stays under the name that wrote it. If an assistant fails or reaches its plan limit, its place says so and the others carry on. A council or deep research uses more of your plans than one question does.

**Web** lets the assistants search. The pages behind an answer are listed under it. ChatGPT and Claude open pages. Gemini searches, so links that only it found are marked as not opened. Turn Web off for an answer from the conversation and your attached text alone.

## Attach files and screenshots

Paste a screenshot, drop files anywhere in Chat, or press **＋**. A question can carry six files and six pictures.

| File | What the assistants get |
|---|---|
| Screenshot, photo (PNG, JPEG, WebP, and HEIC where the browser opens it) | The picture, at most 2,000 pixels on its long side. Location and camera details are removed. |
| PDF | The text, page by page. Pages with a scan, a picture or a drawing also go along as pictures, up to six. |
| Word (`.docx`) | The text with headings, lists and tables. |
| Excel (`.xlsx`) | Every sheet, each cell with its address, saved value and formula. |
| Text, code, logs, CSV | The text. A long paste is attached by itself. |

Files are read in your browser. They go only to the assistants named beside Send, and stay with the conversation so that you can keep asking about them. Up to 400,000 characters of text go whole to a cloud assistant, about 200 pages. A model on this computer gets the passages that match your question. Gemini takes about 60 pages. When a PDF has more drawings than fit, Chat names the pages that go as text only.

ChatGPT and Claude can see pictures. Gemini gets text only for now. When an assistant you chose cannot take what you attached, Chat says so and offers the ones that can. A follow-up stays with them until you choose otherwise. A local model can see them once `"pictures": true` is in `chat.json`. Deep research reads text only.

To keep a question on this computer, choose **On this computer**.

## Look into your work

**Status** shows what needs you, what is running, the open pull requests of up to eight repositories you used last, and what finished in the last day. It comes straight from the records, with no assistant involved.

**Look into** lets the assistants you ask read one thing you pick:

| Pick | What they can look up |
|---|---|
| **My work** | Status, and the end of an agent run's log |
| **A repository** from your Repo folders | Files, search, history, commits, branches and uncommitted changes. On GitHub also pull requests, issues and the logs of failed checks. |

Then ask in plain words: *why did the checks on 12 fail*, *where is the retry limit set*, *what changed since Monday*. A place in the answer such as `src/app.ts:42` opens those lines. Every look-up is listed under the answer. With **Council**, every assistant reads the same commit.

- Look-ups only read. Control Rod makes each one itself and sends the text to the assistants named beside Send.
- Only the owner of the computer can use this, and only what is picked can be read. The pick stays for follow-up questions until you change it.
- Files come out of git, so files git does not follow are never read. Files that usually hold passwords or keys are left out by name, and passwords and keys found inside other files are hidden. A secret in an unusual form can still get through, so keep secrets out of git.
- Web search is off while an assistant looks into something, so nothing it reads can end up in a search. It stays off for the rest of that chat until you press **Web**.
- The code is read as it is on this computer. Fetch first to read the newest version.

## What stays private

- Each assistant runs as its maker's own program, under your own sign-in. Control Rod never reads, copies or stores the sign-in.
- Assistants answer only the owner of the computer. Teammates use the model on this computer.
- Each question runs in an empty temporary folder with file, command and connector tools switched off. What you pick under **Look into** is read by Control Rod, never by the program. If a program reports using anything beyond web search, Chat stops it and shows no answer from that point.
- API keys are removed from each program's surroundings, and an assistant set to a metered key is refused. Chat stops when Claude reports paid extra usage. This can occur after usage begins. Check spending and extra-credit settings with each provider before using Council or research. Gemini readiness checks the installed program, not the billing status of your Google account.
- The named companies receive the question, its attachments and recent cloud conversation. Local-only, table and older unclassified turns are left out of that history, and the line beside Send says so. A mixed Council counts as cloud. Editing and resending a question explicitly shares its text with the new selection. Antigravity also keeps its own history on this computer.

## Adjust the assistants

Save `chat.json` in the Control Rod data folder (`~/.controlrod`) and restart Control Rod. Every line is optional:

```json
{
  "seats": {
    "claude": { "model": "opus" },
    "gemini": false
  },
  "pictures": true,
  "server": "http://127.0.0.1:8000",
  "model": "exact name from the local server's list"
}
```

`pictures` says that the models on this computer can see pictures. `seats` picks a model for an assistant, or `false` leaves it out. Add `"challenger"` with another model name to seat a second local model. `server` and `model` choose the model on this computer: leave them out to use the newest one in [Ollama](https://ollama.com), or point at oMLX, LM Studio, llama.cpp or vLLM. The server address must be on this computer. `{"enabled": false}` switches Chat off, and Control Rod then opens on the Board. `CONTROLROD_CHAT_LOCAL_URL`, `CONTROLROD_CHAT_MODEL` and `CONTROLROD_CHAT=0` do the same and win over the file. The terminal still opens Chat only with `CONTROLROD_CHAT=1`.

If the settings file cannot be read or parsed, or a seat switch has the wrong type, Chat stays off. Correct the file and restart. The rest of Control Rod can still start. If a saved assistant is unavailable, choose a replacement beside Send. The terminal sends Council questions to the two names displayed in its preview. Use the browser for a larger Council. Update older clients before using cloud assistants.

**Terminal command change** · Even with Chat off, `/code` selects Code and `/c` no longer starts a coding agent. Use the exact `/agent` command in Code to launch one. Select a view with the Chat and Code controls or type `/chat` and `/code`. Switching views does not move private conversation text into a task.

## Try a development build

Use a fresh development checkout and the repository's pinned prerequisites. Reserve port 7300 for this instance and use a separate browser profile. Never point this checkout at an existing data directory or database. A previous reader may refuse that database. Use the same home in both terminals.

After the normal workspace install, build the API, browser and Go CLI. These sample commands use a POSIX shell. Assistants signed in on the machine appear by themselves. To test on a local model alone, save a `chat.json` that sets the other seats to `false` in the temporary folder, and block external access when testing offline.

```sh
export CONTROLROD_HOME="$(mktemp -d)"
unset CONTROLROD_DATABASE_URL CONTROLROD_EXTERNAL_DATABASE CONTROLROD_PORT
export CONTROLROD_CHAT=1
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

1. Ask a simple question. The words appear as they are written. Try Stop and check that a partial answer remains marked incomplete.
2. Switch between two cloud assistants and ask a follow-up. Then ask a local-only question and verify that a cloud follow-up knows the cloud part and nothing of the private one.
3. Try Council, then open **After reading the others** on a card to see what the second round changed.
4. Use `/threads` to resume a conversation in the terminal. Use `/code` to see work and `/chat` to return. Never paste a grant in a normal composer.
5. For a deterministic table lookup in the browser, attach a single pasted source named `sample.tsv`. Use literal tabs, a header with units such as `Length [m]`, and unique keys in column one. Ask for the exact key and column label. The response copies cells directly with row and column references. No assistant is called. Quoted fields and ambiguous row selection are refused.
6. Use **Write a brief** (`/brief`) to edit a session note and `/export` to review a local text copy. Check it for secrets before saving. Private holds can be withdrawn. Withdrawing a brief does not recall text already copied elsewhere.

## From an idea to a task in the browser

1. Open the assistant menu beside Send and choose **Model defaults**. Drag a configured assistant to Chat, Council or Deep research. You can also select the assistant and activate the role by touch or keyboard. The first available member leads. Research requires web access. **Save defaults** keeps your choices on this device. **Workflow roles** opens the stage editor.
2. On a completed answer, choose **Open in Code**. The draft starts with that question. Add the answer or a saved brief for that version if useful. Edit out sensitive details, especially when moving from a local assistant. Other turns and attachments stay behind. Table lookups have no transfer button.
3. Review the project, repository, data lane and approval steps. For a pull request, choose a repository. In **More settings**, choose a model and drag it onto a role or use **Assign**. Expand the runtime status for the version, login check and executable reported by the runner. This does not verify a billing plan. Saving Code defaults saves the other settings for this mode too.
4. Cancel to discard the draft, or submit it as new work. The board opens after capture succeeds. The new task has its own lifecycle. Deleting the chat does not delete that task.
5. **Open task** links an existing task beside the conversation on this device. **Change task** shows the revision, next step and observation time. A notice compares the task to the last time you opened it from Chat during this session. A changed digest means the evidence differs. Only a reviewer can determine what changed and whether it matters. If status is unavailable, wait for fresh information before deciding.

### Repeatable workspace check

In an isolated checkout with the repository's Node and pnpm versions, installed dependencies, generated contracts and Playwright Chromium, run from the repository root on an idle worker.

```sh
cd apps/web
WORKSPACE_BENCH=1 pnpm exec playwright test --project=chromium --workers=1 \
  e2e/chat-workspace.spec.ts e2e/chat-handoff.spec.ts \
  e2e/chat-council.spec.ts e2e/workflow-agent-drop.spec.ts
```

The normal Playwright configuration builds the web client, starts a preview on loopback port 4173, refuses an occupied port and stops the preview on exit. Reserve the port for one run per host. The fixtures simulate the API. No provider login, private repository or signing key is needed. The test operator owns the disposable checkout and its test-results directory. Retain the timing lines, browser version and 1440 and 390 pixel captures with the commit under review. Review cancellation, clipboard-free transfer, offline behavior, keyboard assignment and changed evidence before release.

## Operating limits and recovery

Use one server process. State is stored as private thread, turn, file and hold rows. The database contains plaintext prompts, excerpts and attachments. Deleting a conversation deletes its attachments. The pilot retains a bounded replay journal per turn. No purge guarantee extends to backups or exported files. Limits include 200 turns per thread, three active turns per member, six per organization, one per thread, twelve minutes for one assistant's answer and 45 minutes for a whole council or research run. Plan use is not metered here; each company shows it in your account.

Set `CONTROLROD_CHAT=0` and restart the same reader to disable Chat. For rollback use the original installation with its untouched data. Never run a down migration against user data. Reopen the pilot with its matching reader to mark orphaned runs interrupted. No automatic resubmission occurs.

See [synthetic evidence checks](../tests/chat/README.md). Trusted classification, durable device identity and formal import of a signed artifact remain open. A manually edited Code draft carries no approval or evidence from Chat.

## In the terminal

The terminal shows council and research answers in full and can start a question, a council or a second opinion with the first two ready assistants. Tab reaches each control. Press Enter to open it, use the arrow keys, then Enter to choose or Escape to dismiss. Choose other assistants or start Deep research in the browser.

Treat every answer as a draft, including one the whole council agrees on. Assistants can share the same mistake. No selection changes the engineering mode, the signing policy, the official checker or the release gates.

For explicit interactive launch, use `controlrod tui --view chat` with the local feature enabled, or `controlrod tui --view code`. Specifying a legacy level still opens Code. The noninteractive Chat view shows a status frame only. The API's served HTML advertises the feature only when enabled. An unmarked production shell does not request Chat capabilities.
