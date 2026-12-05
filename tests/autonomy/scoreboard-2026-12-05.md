# Scoreboard: Prove cards finish without Ben (2026-12-05)

Run on Ben's Mac Studio by Claude Code (Opus 5.5). No merges, no fixes; observations only.

## 1. Setup

- `controlrod update` in ~/Code/Control-Rod: updated d50e36c -> 66057ad. HEAD = origin/main = `66057ad7`, which is
  "Council: agents ask you mid-run, and a lane per agent (#308)". PR #308 is included.
- `controlrod version`: Control Rod 66057ad7 (2026-12-05)
- `claude --version`: 2.1.337 (Claude Code)
- `codex --version`: codex-cli 0.172.0
- `claude -p --model claude-haiku-5-5 "say ok"` -> `ok` (1.4 s). Works.
- Update's built-in doctor: sandbox ok, claude/codex/agy/grok ok, bundled PostgreSQL ok. Server running at http://localhost:7300.

## 2. Desktop .dmg (v0.2.0, arm64)

- Downloaded `Control-Rod-0.2.0-arm64.dmg` (251.8 MB) and `SHA256SUMS` with `gh release download`.
- SHA256 `449d22216c8f6ccfba116accf9527527e930d35467f947a1306b932ae65b4e85`: **OK** (`shasum -a 256 -c`).
- Mounted at `/Volumes/Control Rod` (contains `Control Rod.app` + `Applications` link). Copied to `/tmp/cr-dmg/app/Control Rod.app` (623 MB).
- Signing: `Signature=adhoc`, `TeamIdentifier=not set`, so it isn't signed with a Developer ID. `spctl -a -vv` -> **rejected**.
- Gatekeeper: **no prompt in this test**, because `gh` downloads carry no `com.apple.quarantine` flag, so `open` launched it directly.
  A copy downloaded in a browser would get the quarantine flag. Since spctl rejects the app, expect the
  "cannot be opened / Open Anyway" path in System Settings on first launch. That path wasn't exercised here.
- Launch: **yes**. The main process, GPU, network and renderer helpers all started. Within about 12 s the window "(2) Control Rod"
  reached the **first screen: the Board** (project NG Context Engineering, signed in as Ben, no sign-in step),
  backed by the CLI server on localhost:7300. A "1 agent update" panel showed (Codex CLI 0.172.0 -> 0.174.0).
- Screenshot: `screencapture -x` saved to /tmp/cr-dmg/launch-full.png and was cropped to /tmp/cr-dmg/launch-window.png. Both stay local
  and aren't committed, because this repo is public and the full screen shows Ben's other apps.
- Quit with an AppleScript `quit`: the app quit cleanly with no prompt (no runs were active). The .dmg was detached.

## 3. Card terminal

How I drove it: I couldn't click the Electron window myself (`osascript` has no assistive access on this Mac and the Chrome
extension wasn't connected). Instead I launched **the same v0.2.0 app binary** (`/tmp/cr-dmg/app/Control Rod.app`) with
Playwright's Electron launcher and drove its real window: project Control ROd -> card "Desktop docs: Troubleshooting
section" (card 9 below, opened only after its author run had already failed, so nothing was racing it) -> Terminal.
None of the older cards had a terminal: their folders were removed after acceptance, or they had no folder.

| Check | Result |
|---|---|
| Terminal opens in the card's worktree | **Works.** Prompt is `cr-docs-desktop-md-add-a-short-troubles-268c1c %` |
| `git status` | **Works.** `On branch cr/docs-desktop-md-add-a-short-troubles-268c1c` / `nothing to commit, working tree clean` |
| `pnpm -v` | **Works.** `10.28.0` |
| Status bar | **Works, two nits.** Shows `Live`, branch, `Claude Code · claude-sonnet-4-6 · author failed`, usage `1w 89% · resets 2:00 AM`, `112×37`. (1) No folder segment appeared. (2) In a 1600 px window the right end is clipped (`resets 2:00 A`, and the size segment is cut off). |
| Pinned last line | **Works.** It shows `↳ pnpm -v  now` above the screen, with Run ▾ / Resume ▾ / ⋯ |
| Search (Cmd+F) | **Works, one nit.** The search box opens; `branch` is highlighted in the output, with prev/next/close. The box sits over the top-right of the first output line and hides the end of the prompt. |

The drawer header for this project reads "Claude Code -> checked by Claude Code", so author and checker are the same vendor.
Screenshots are local only: /private/tmp/claude-501/-Users-benhuffer/4fd0bd41-a4df-4169-b12b-941bfe902413/scratchpad/t-*.png.

## 4. Ten cards: how they were added and started

How to add and start cards without a passkey:
- `controlrod card add` and `controlrod cards` use `~/.controlrod/cli.token`. That token only opens the routes in `CLI_ROUTES`
  (services/api/src/auth.ts): list/add captures, list packages, materialize a repo, `POST /prompt` and the sign-in link.
  `card add` has no author or checker option and there's no `start` command.
- `controlrod "<task>"` run from inside the repo calls `POST /prompt`. It adds the card in its own worktree, and the card
  **starts on its own** when the project's signed policy releases it (`release: auto`).
- For a full session, the CLI token mints a one-time sign-in link (`POST /auth/cli/sign-in-link`), which is traded for a cookie
  at `POST /auth/sign-in-link` (with `Origin: http://localhost:7300`; without it the answer is 403). This is the desktop window's own path.
  With passkeys off (`/auth/session` -> `"passkeys":"off"`), that session can press.

Project: **Control ROd** `prj_62ed56d8004a`, repo FlyFission/Control-Rod, mode software. Signing preset "light":
release **auto**, accept **auto**, reject/return click. Defaults: author `claude / claude-sonnet-4-6` (a Sonnet author),
checker `claude / claude-haiku-4-5`, column agents drafting=claude, agent-check=claude. I left these unchanged, so each card runs
with the column's default checker. `claude -p --model claude-sonnet-4-6` and `claude-haiku-4-5` both still answer `ok`.

**One setup change was needed (not a code fix):** the project's workspace root was `/Users/benhuffer/projects`, which doesn't
exist (the open "repoint" item from PR #278). `/prompt` matches projects by (root, repo name), so a prompt from
`/Volumes/P7/dev/repos/Control-Rod` wouldn't find it. `GET /workspace/projects/repairs` itself suggested
`/Volumes/P7/dev/repos/Control-Rod`, so I applied that suggestion with one press:
`POST /admin/commands/project.repoint {project_id: prj_62ed56d8004a, workspace_root: /Volumes/P7/dev/repos}`.
The other projects (CR, Control Rod Sandbox) still point at the missing ~/projects; I left them alone.

Cards added 2026-12-05 12:40 EST with `cd /Volumes/P7/dev/repos/Control-Rod && controlrod "<task>"`.
Each answered "Added to Control ROd; it starts on its own." Nothing was pressed after that.

| # | capture | task |
|---|---|---|
| 1 | C-fa760576 | CSS undefined custom property checker script |
| 2 | C-c63f9773 | "Waiting on: <card title>" on dependent cards |
| 3 | C-41438951 | Desktop: ask before quitting while a run works |
| 4 | C-cb8bb7d4 | Markdown viewer: GitHub alerts as callouts |
| 5 | C-4fd656c4 | Replace "disputes" with plain words |
| 6 | C-21f51b16 | Today: count queued runs as "Queued" |
| 7 | C-57ddb355 | Run log: clickable file:line |
| 8 | C-e66dc426 | Markdown viewer: collapsible heading outline |
| 9 | C-0fdcd884 | docs/desktop.md Troubleshooting |
| 10 | C-16e0cccb | repo-commands: Python + Makefile detection, with tests |
