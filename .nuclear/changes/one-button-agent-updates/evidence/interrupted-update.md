# An update that is interrupted or does not start: measured 2026-12-23

The owner reported that after pressing Update, Codex no longer worked. Neither of his computers held a log of that press, so the failure was reproduced rather than read from a log.

Setup: Linux x64, the real run daemon against a stand-in control plane, npm 10.9.9, `@openai/codex` 0.177.0 updated to 0.180.0 from the npm registry. "Stopped" is SIGTERM to the daemon the given time after it took the update, which is what `controlrod stop` and `controlrod update` send.

| Case | Before this fix (7257e05) | With this fix |
| --- | --- | --- |
| Stopped after 1.4 s | codex 0.177.0, no result reported | codex 0.180.0, reported updated |
| Stopped after 2.0 s | `codex: command not found`, no result reported | codex 0.180.0, reported updated |
| Stopped after 2.6 s | `codex: command not found`, no result reported | codex 0.180.0, reported updated |
| Daemon killed outright after 2.0 s | not run | codex 0.180.0 (npm finishes by itself) |
| npm exits 0 but the platform package is missing | `Missing optional dependency @openai/codex-linux-x64`, left that way | 0.177.0 put back, and the app says so |

Cause: the updater ran under the daemon's own context, so stopping Control Rod killed npm between removing the old copy and putting the new one in place. Nothing checked for, or repaired, an agent that no longer started.

Codex 0.180.0 itself passes the feature preflight on Linux and macOS, so it was not refused for work.
