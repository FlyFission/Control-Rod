# Codex blind review, round 1 (PR 429 at d49ee34)

Codex (gpt-6.2-sol, read-only, `codex exec` in WSL Ubuntu) reviewed `git diff origin/main...HEAD`. Verdict: NO-MERGE, 12 findings. Each was checked against the code; disposition below.

| # | Sev | Finding | Disposition |
|---|---|---|---|
| 1 | High | A timeout kills only the updater, not its children; version reads have no output wait bound. | Fixed. The updater runs in its own session and process group; a stopped one has its whole group killed and confirmed gone (`updater_unix.go`, test `TestAStoppedUpdaterLeavesNoChildRunning`). Version and `npm root` reads get a 2 s `WaitDelay`. |
| 2 | High | No slot held does not prove a run's processes are gone (`ErrUncontained` keeps the receipt). | Fixed. The update is taken only when no spawn receipt is alive, or receipts cannot be read (`runProcessesLeft`, test `TestAnUpdateWaitsForRunProcessesLeftBehind`). |
| 3 | High | brew comes from a path that looks like Homebrew. | Kept as is. The daemon already runs the agent binary found at that same path for every probe and run; whoever can plant a Cellar layout there can replace the agent itself. brew must sit at that prefix's `bin/brew` and the name comes from the catalog (R-02). |
| 4 | Medium | A lost take or result leaves the request running; a late result can overwrite the give-up the app showed. | Partly fixed. A result is checked against the settled request, so a late one is refused (test "a result that arrives after the update was given up changes nothing"). A lost take is bounded by the 12-minute give-up (R-04). |
| 5 | Medium | Two daemons on one API can race claim and take. | Kept as is. One daemon per home is enforced; one install runs one daemon, and an update changes only the CLIs of the host that took it. |
| 6 | Medium | A request no runner can take waits forever. | Fixed. A request is refused (`no-updater`) unless the last report offers `can_update` for every agent named; only a daemon with the updater sends it. A waiting request can still be cancelled. |
| 7 | Medium | `can_update` in rows sent to an older API drops the rows. | Kept as is. The daemon and API ship in one install and are updated together (`controlrod update`). |
| 8 | Medium | Administrator check is outside the write transaction. | Kept as is. The window is one request on a local, single-organization install; the next request is checked again. |
| 9 | Medium | "Ready for work" can show from the probe of the old build. | Fixed. The app says it only from a runtime report sent after the update finished. |
| 10 | Medium | The result is measured against the batch snapshot, and an unreadable version keeps the old one. | Fixed. Measured against the version read just before the updater runs; an unreadable version after it is said plainly with no version claimed (test `TestUpdateMeasuresAgainstTheVersionReadJustBefore`). |
| 11 | Low | A completed result can hide a later notice after a rollback. | Kept as is. The suppression lasts only until the next request; a rolled-back CLI is rare and still shown by `controlrod agents`. |
| 12 | Low | The board calls the daemon silent while it updates. | Fixed. A running update is not silence (`daemonPresence`, test in `daemon.test.ts`). |

The empty owner signature in ship.md is expected: it is filled when the owner's yes is recorded.
