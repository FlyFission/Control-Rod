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
