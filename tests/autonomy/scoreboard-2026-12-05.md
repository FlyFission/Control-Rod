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
