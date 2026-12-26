# Codex `daemon_updates`: measured 2026-12-11

Binaries: `@openai/codex@0.175.0-linux-x64` and `@openai/codex@0.177.0-linux-x64` from npm, run with a fresh `CODEX_HOME`.

- `codex features list` lists `daemon_updates  stable  true` in both.
- With `--disable daemon_updates` (and with `-c features.daemon_updates=false`) it still lists `true` in both. Updating to 0.177.0 does not change this.
- The binary says why: "features.daemon_updates may only be configured in local managed requirements", and "Daemon updates are disabled by managed policy (features.daemon_updates = false)". It belongs to the `app-server daemon` commands (`bootstrap`, `start`, `update`, `pid-update-loop`).
- `--disable daemon_auto_start` lists `daemon_auto_start  stable  false`: the switch Control Rod already passes on every run takes effect, so a run starts no app-server daemon for `daemon_updates` to update.

Conclusion: `daemon_updates` reaches nothing from a run; it is added to `CodexSafeFeatures`. Without this, the preflight refused every Codex from 0.175.0 ("did not report it off when asked to switch it off"), against the owner's trust-agent-updates rule.
