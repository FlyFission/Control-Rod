# Module boundaries

Who owns what in the two largest source files: the API repository module (`services/api/src/repos.ts`) and the run daemon (`daemon/internal/runner/`, mostly `daemon.go`). This is a map of today's code, checked against it. It changes no behaviour.

Rows name files and exported symbols, not line numbers, so the map does not go stale when code moves. Find a symbol with `git grep -n "<symbol>"`. Where a symbol is private to its file, it is marked "private".

## API repository module

`services/api/src/repos.ts` holds repository discovery, path safety, git and `gh` wrappers, checkout creation and removal, checkpoints, the repository HTTP routes, and publishing. Eight files import it: `app.ts`, `card-terminals.ts`, `outfall.ts`, `pr-watch.ts`, `prompt.ts`, `sign-off-status.ts`, `work.ts`, `workspace-projects.ts`. Its siblings `repo-folders.ts` (the saved repository folders) and `repo-commands.ts` (detecting test and build commands) are already separate.

| Responsibility | Owner today | Depends on |
|---|---|---|
| Path safety: symlink-free resolution, containment, the workspace root | `repos.ts`: `resolveWithoutSymlinks`, `isContainedIn`, `resolveSafeWorkspaceRoot`, `defaultWorkspaceRoot`, `unresolvedWorkspaceRoot`; private `assertContainedIn`, `ensureDirectorySafe` | `node:fs`, `node:path`, `Refusal`, `repo-folders.ts` |
| Host git environment and process wrappers | `repos.ts`: `hostGitEnv`, `gitConfigEnv`, `HOST_GIT_ARGS`; private `git`, `gitWithBytes`, `gh` | `node:child_process`, the `gh` and `git` binaries |
| Git config and working-tree safety checks | `repos.ts`: private `isDangerousLocalGitConfig`, `assertSafeGitConfigFile`, `resolveRepoGitDirs`, `assertSafeWorkingTree`, `validateExistingRepoDir`, `inspectRepoDirtiness` | path safety, `git` |
| Repository discovery | `repos.ts`: `githubListError`; private `scanLocalRepos`, `listGithubRepos` | path safety, `git`, `gh` |
| Checkout bind (for a card's run) | `repos.ts`: `bindCheckout` | path safety, `git` |
| Checkout creation (fresh clone, branch, worktree) | `repos.ts`: `materializeCheckout`, `scaffoldCapitalProjectDirs`; private `ensureBaseClone`, `materializeFreshClone`, `materializeBranch`, `materializeWorktree`, `checkoutOrCreateBranch`, `folderTaken` | path safety, git safety checks, `git`, `gh` |
| Checkout removal | `repos.ts`: `removeWorktreeSafely`, `isDangerousWorktreeRemovalPath`, type `HeldCheckout` | path safety, `git`, a `held` callback |
| Checkpoints (temporary-index staging of the working tree) | `repos.ts`: `createCheckpoint` | `git`, git safety checks |
| Repository HTTP routes | `repos.ts`: `repoRoutes` | everything above, `freezeWorkspace` from `outfall.ts` |
| Pull request facts and publishing | `repos.ts`: `readPullRequestFacts`, `readPullRequestHead`, `findVerifiedPullRequest`, `existingPullRequestListArgs`, `publishCheckout`, types `PublishInput`, `PublishResult` | `git`, `gh`, path safety |
| Which checkouts a run holds | `work.ts`: `checkoutsHeld` (the query), handed to `repoRoutes` and `submitPrompt` as the `held` callback in `app.ts` | the `runs` table |

### Worktree lifecycle

The API owns it. The daemon never creates or removes a worktree.

| Step | Owner |
|---|---|
| Create | `repos.ts` `materializeCheckout`, through private `materializeWorktree`. A branch already checked out elsewhere is refused by private `folderTaken`. |
| Bind to a run | `repos.ts` `bindCheckout` builds the binding a card's run carries. The daemon re-validates it on its side (`validateCheckout`, `validateCheckoutHost` in `checkout.go`) and takes custody (see the lease and process notes below). |
| Remove | `repos.ts` `removeWorktreeSafely`. It refuses a worktree a queued or running run holds (the `held` callback) and refuses dangerous paths. |
| Stale handling | Partial. `removeWorktreeSafely` checks that the registration is gone after removal. Nothing prunes a registered worktree whose directory was deleted by hand; issue #119 tracks it. On the daemon side, `workspace_cleanup.go` (`sweepStaleWorkspaces`) removes stale per-run directories, not worktrees. |

### Process, lease and the API

The API owns no processes. It owns the server side of the lease; see the next section.

## Run daemon

`daemon/internal/runner/` is a trust surface: changes need the maintainer's recorded sign-off (see [collaboration.md](collaboration.md#who-reviews-what)). The package is one Go package, so a file split inside it changes no API.

| Responsibility | Owner today | Depends on |
|---|---|---|
| Config, home, token | `daemon.go`: `Config`, `Home`, `TokenFile`, `Token`, `New`, `Daemon` | the environment, `keystore.go` |
| Claim loop and shutdown | `daemon.go`: `Run`, `Handle`, `Execute`; `client.go`: `ClaimWithUsage` | `Client`, runtime probing |
| Runtime probing and status | `daemon.go`: `probe`, `probeLoop`, `runtimeStatus`, `markNotReady`; `probe.go`, `runtimes_check.go` | adapters, `breaker.go` |
| Signing-key enrollment | `daemon.go`: `enrollSigningKey`, `offerSigningKey` | `keystore.go`, `Client` |
| Outbox and completion delivery | `outbox.go`: `Outbox`, `OutboxEntry` (the durable store); `daemon.go`: `outboxLoop`, `drainOutbox`, `deliver`, `report`, `completionContext` | `Client`, `retry.go` |
| Orphan sweep and the active-run set | `daemon.go`: `sweepOrphans`, `reportUncontained`, `isActive`, `setActive`, `isActiveUnit`, `keepUncontained` | `receipt.go` (`Receipts`), `contain.go`, `StopGracefully` |
| Log and event batching, receipt tracking | `daemon.go`: private `logBuffer` and its methods (`add`, `take`, `sent`, `putBack`, `leftEvents`, `setReceipt`, `receiptSent`, `turnError`); `events.go`: `Normalize`, `Admission` | `Event`, `LogBatch` |
| Author egress filter wiring | `daemon.go`: `authorEgressHosts`, `wireAuthorEgressFilter`, `setProxyEnv`, `egressFilterEnabled`; `egress_proxy.go` | `SandboxPolicy` |
| Flush, heartbeat and lease loops | `daemon.go`: `flushLoop`, `heartbeatWhile`, `heartbeat`; `lease.go`: `leaseClock` | `Client`, `logBuffer` |
| Failure classification | `daemon.go`: `failText`, `turnErrorFor`, `failKind`, `turnFailure` | `turnerror.go` |
| Run lifecycle | `daemon.go`: `execute` (workspace preparation, spawn, containment, completion); `hookTail` | all of the above |
| Workspace and checkout custody | `workspace.go`: `Prepare`, `Workspace`, `checkoutLockPath`; `checkout_unix.go`: `lockCheckout`; `checkout.go`: `validateCheckout`, `validateCheckoutHost`, `checkoutAfterRun`; `workspace_cleanup.go`: `sweepStaleWorkspaces`, `removeWorkspace` | `git_host.go`, `repo_trust.go` |
| Process spawn and containment | `runtime.go`: `Command`, `Execute`; `contain.go`: `Container`, `Unit`; `proc_unix.go`: `setProcessGroup`, `StopGracefully`, `killProcessGroup`; `receipt.go`: `NewReceipt`, `SpawnReceipt`, `Receipts` | `adapter_*.go`, `sandbox.go` |

### Process lifecycle

| Step | Owner |
|---|---|
| Spawn | `daemon.go` `execute` builds the command (`runtime.go` `Command`, or the adapter), wraps it with `Container.Wrap` (`contain.go`), and starts it with `Execute` (`runtime.go`). |
| Containment | `contain.go` `Container` puts the run in a cgroup scope where it can (`Locate` finds the unit); `proc_unix.go` `setProcessGroup` gives it its own session and process group. `NewReceipt` records its identity and `Receipts.Put` stores it. |
| Cancel | The lease and flush loops end the run's context with a cause (`errStopped`, `errLost`, `errOutOfContact`, `ErrTimeout`); `Execute` then calls `StopGracefully` and `killProcessGroup`. |
| Orphan sweep | `daemon.go` `sweepOrphans`, at start and from `outboxLoop`. It reads the stored receipts and stops runs a previous daemon left. A run whose processes cannot be confirmed gone ends in `ErrUncontained`: no completion is sent and checkout custody is kept. |

### Lease lifecycle

The control plane owns the lease. The daemon holds its own conservative view and stops the run when that view ends.

| Step | Control plane (API) | Daemon |
|---|---|---|
| Claim | `work.ts` `claim`, `claimOnce`, `startRun`: sets `claim_token_hash` and `lease_expires_at`, returns the claim token and `heartbeat_seconds` | `client.go` `ClaimWithUsage`, called from `Run` |
| Heartbeat | `work.ts` `runLog`: a log batch is also the heartbeat and renews the lease | `daemon.go` `flushLoop`, and `heartbeatWhile` while a run waits for its runtime's other run |
| Expiry | `work.ts` `sweepLost`: a running run past its lease becomes `lost`. `leaseGrace` and `renewLease` give a bounded grace if the controller itself was absent. | `lease.go` `leaseClock`: the earlier of the advertised end and three heartbeats after the claim request. Past it, `execute` ends the run with `errOutOfContact`. |
| Release | `work.ts` `complete`: accepts the completion only for the holder of the claim token and a run that is still running; a late one for a lost run is refused with its digests kept. `stopRun` asks the daemon to stop | `Handle` and `report` send the completion; `execute`'s deferred cleanup frees checkout custody (`ws.releaseCheckout`) and the run directory |

### Checkout custody

A bound checkout is held by a lock file in the daemon's own home (`checkoutLockPath`, `lockCheckout`), taken in `Prepare` and released when the run's processes are confirmed gone. It is separate from the lease: custody stops a second run from sharing a checkout on this machine, and the lease stops a run the control plane gave up on.

## Planned moves

These are plans, to be confirmed by the final task of issue #122. Each is a pure move: no signature changes, and `repos.ts` re-exports so the eight importers do not change.

API, not a trust surface:

- Task 2 extracts `services/api/src/repo-paths.ts` (`resolveWithoutSymlinks`, `isContainedIn`, `resolveSafeWorkspaceRoot` and their private helpers) and `services/api/src/repo-git.ts` (`hostGitEnv`, `git`, `gitWithBytes`, `gh` and their private helpers).
- Task 3 extracts `services/api/src/repo-publish.ts` (`readPullRequestFacts`, `findVerifiedPullRequest`, `publishCheckout`).

Daemon, not started; needs maintainer sign-off because `daemon/internal/runner/` is a trust surface:

- `logBuffer` and its methods to `logbuffer.go`.
- Outbox and completion delivery (`outboxLoop`, `drainOutbox`, `deliver`, `report`) would move to `outbox.go`, which today holds only the durable store (`Outbox`).
- Orphan sweep (`sweepOrphans` and the active-run set) to `sweep.go`.
- `execute`, about 600 lines, is left as it is.
