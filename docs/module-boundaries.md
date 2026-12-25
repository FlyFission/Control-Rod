# Module boundaries

Who owns what in the two largest source files: the API repository module (`services/api/src/repos.ts`) and the run daemon (`daemon/internal/runner/`, mostly `daemon.go`). This is a map of today's code, checked against it. It changes no behaviour.

Rows name files and exported symbols, not line numbers, so the map does not go stale when code moves. Find a symbol with `git grep -n "<symbol>"`. Where a symbol is private to its file, it is marked "private".

## API repository module

`services/api/src/repos.ts` holds repository discovery, git safety checks, checkout creation and removal, checkpoints, and the repository HTTP routes. Path safety, repository name checks, the git and `gh` wrappers, and publishing now live in three sibling modules: `repo-paths.ts`, `repo-git.ts` and `repo-publish.ts`. The older siblings `repo-folders.ts` (the saved repository folders) and `repo-commands.ts` (detecting test and build commands) were already separate.

Importers import each symbol from the module that owns it. `repos.ts` does not re-export the moved symbols. Five files import `repos.ts`: `app.ts`, `outfall.ts`, `prompt.ts`, `work.ts`, `workspace-projects.ts`. Seven files import one or more of the new modules: `card-terminals.ts`, `outfall.ts`, `pr-watch.ts`, `prompt.ts`, `sign-off-status.ts`, `work.ts`, `workspace-projects.ts`.

| Responsibility | Owner today | Depends on |
|---|---|---|
| Path safety: symlink-free resolution, containment, the workspace root | `repo-paths.ts`: `resolveWithoutSymlinks`, `isContainedIn`, `resolveSafeWorkspaceRoot`, `defaultWorkspaceRoot`, `unresolvedWorkspaceRoot`, `canonicalPathOrResolve`, `isWithinOrEqual`, `expandHomePath`; private `resolveInNamedFolder`. `repos.ts` keeps private `assertContainedIn`, `ensureDirectorySafe` | `node:fs`, `node:path`, `Refusal`, `repo-folders.ts` |
| Repository identifier, branch name and GitHub URL validation | `repo-paths.ts`: `SAFE_OWNER_REPO`, `isSafeRepoIdentifier`, `assertValidBranch`, `parseGithubOwnerRepoFromUrl`; private `SAFE_LOCAL_NAME`, `SAFE_BRANCH`, `normalizeGithubOwnerRepoPath`. `repo-paths.ts` owns both path security and these name checks | `Refusal` |
| Host git environment and process wrappers | `repo-git.ts`: `hostGitEnv`, `pairsToGitConfigEnv`, `HOST_GIT_ARGS`, `git`, `gitWithBytes`, `gh`, `getOriginRemoteUrl`; private `gitConfigEnv` | `node:child_process`, the `gh` and `git` binaries, `repo-paths.ts` |
| Git config and working-tree safety checks | `repos.ts`: private `isDangerousLocalGitConfig`, `assertSafeGitConfigFile`, `resolveRepoGitDirs`, `assertSafeWorkingTree`, `validateExistingRepoDir`, `inspectRepoDirtiness` | path safety, `git`, `gitProblem`, `pathExistsAny`, `splitNullRecords` |
| Repository discovery | `repos.ts`: `githubListError`; private `scanLocalRepos`, `listGithubRepos` | path safety, `git`, `gh` |
| Checkout bind (for a card's run) | `repos.ts`: `bindCheckout` | path safety, `git` |
| Checkout creation (fresh clone, branch, worktree) | `repos.ts`: `materializeCheckout`, `scaffoldCapitalProjectDirs`; private `ensureBaseClone`, `materializeFreshClone`, `materializeBranch`, `materializeWorktree`, `checkoutOrCreateBranch`, `folderTaken` | path safety, git safety checks, `git`, `gh` |
| Checkout removal | `repos.ts`: `removeWorktreeSafely`, `isDangerousWorktreeRemovalPath`, type `HeldCheckout` | path safety, `git`, the git safety checks, `pathExistsAny`, `splitNullRecords`, `filterDisableEnv`, a `held` callback |
| Checkpoints (temporary-index staging of the working tree) | `repos.ts`: `createCheckpoint` | `git`, the git safety checks, `pathExistsAny`, `splitNullRecords`, `filterDisableEnv` |
| Repository HTTP routes | `repos.ts`: `repoRoutes` | the rows above except publishing (`repos.ts` does not import `repo-publish.ts`), `freezeWorkspace` from `outfall.ts` |
| Pull request facts and publishing | `repo-publish.ts`: `readPullRequestFacts`, `readPullRequestHead`, `existingPullRequestListArgs`, `findVerifiedPullRequest`, `publishCheckout`, type `PublishResult`; private type `PublishInput` | `repo-git.ts` (`git`, `gh`, `getOriginRemoteUrl`), `repo-paths.ts` |
| Which checkouts a run holds | `work.ts`: `checkoutsHeld` (the query), handed to `repoRoutes` and `submitPrompt` as the `held` callback in `app.ts` | the `runs` table |

### Worktree lifecycle

The API owns it. The daemon never creates or removes a worktree.

| Step | Owner |
|---|---|
| Create | `repos.ts` `materializeCheckout`, through private `materializeWorktree`. A branch already checked out elsewhere is refused by private `folderTaken`. |
| Bind to a run | `repos.ts` `bindCheckout` builds the binding a card's run carries. The daemon re-validates it on its side (`validateCheckout`, `validateCheckoutHost` in `checkout.go`) and takes custody (see the lease and process notes below). |
| Remove | `repos.ts` `removeWorktreeSafely`. It refuses a worktree a queued or running run holds (the `held` callback) and refuses dangerous paths. |
| Stale handling | `clearStaleWorktreeRegistration` (from #317, issue #119) repairs the git registration of a worktree whose folder was deleted by hand. It removes only that one prunable, unlocked entry on the requested branch, checks the folder is still missing right before removing, never uses `--force`, and refuses when a queued or running run holds the checkout. Worktree creation for one repository runs one at a time through an in-process queue keyed on the canonical clone path (`serializedPerBaseClone`). `removeWorktreeSafely` only checks that the registration is gone after its own removal. On the daemon side, `workspace_cleanup.go` (`sweepStaleWorkspaces`) removes stale per-run directories, not worktrees. |

### Process, lease and the API

The API owns no processes. It owns the server side of the lease; see the next section.

## Run daemon

`daemon/internal/runner/` is a trust surface: changes need the maintainer's recorded sign-off (see [collaboration.md](collaboration.md#who-reviews-what)). The package is one Go package, so a file split inside it changes no API.

| Responsibility | Owner today | Depends on |
|---|---|---|
| Config, home, token | `daemon.go`: `Config`, `Home`, `TokenFile`, `Token`, `New`, `Daemon` | the environment, `keystore.go` |
| Claim loop and shutdown | `daemon.go`: `Run`, `Handle`; `client.go`: `ClaimWithUsage` | `Client`, runtime probing |
| Runtime probing and status | `daemon.go`: `probe`, `probeLoop`, `runtimeStatus`, `markNotReady`; `probe.go`, `runtimes_check.go` | adapters, `breaker.go` |
| Signing-key enrollment | `daemon.go`: `enrollSigningKey`, `offerSigningKey` | `keystore.go`, `Client` |
| Outbox and completion delivery | `outbox.go`: `Outbox`, `OutboxEntry` (the durable store); `daemon.go`: `outboxLoop`, `drainOutbox`, `deliver`, `report`, `completionContext` | `Client`, `retry.go` |
| Orphan sweep and the active-run set | `daemon.go`: `sweepOrphans`, `reportUncontained`, `isActive`, `setActive`, `isActiveUnit`, `keepUncontained` | `receipt.go` (`Receipts`), `contain.go`, `StopGracefully` |
| Log and event batching, receipt tracking | `daemon.go`: private `logBuffer` and its methods (`add`, `take`, `sent`, `putBack`, `leftEvents`, `setReceipt`, `receiptSent`, `turnError`); `events.go`: `Normalize`, `Admission` | `Event`, `LogBatch` |
| Egress filter wiring | `daemon.go`: `runEgressHosts`, `wireEgressFilter`, `setProxyEnv`, `egressFilterEnabled`; `egress_proxy.go` (`bridgeProxy` for Grok and OpenCode) | `SandboxPolicy` |
| Flush, heartbeat and lease loops | `daemon.go`: `flushLoop`, `heartbeatWhile`, `heartbeat`; `lease.go`: `leaseClock` | `Client`, `logBuffer` |
| Failure classification | `daemon.go`: `failText`, `turnErrorFor`, `failKind`, `turnFailure` | `turnerror.go` |
| Run lifecycle | `daemon.go`: private `execute` (workspace preparation, spawn, containment, completion), which `Handle` calls; the method `Daemon.Execute` wraps it and returns the completion without sending it; `hookTail` | all of the above |
| Workspace and checkout custody | `workspace.go`: `Prepare`, `Workspace`, `checkoutLockPath`; `checkout_unix.go`: `lockCheckout`; `checkout.go`: `validateCheckout`, `validateCheckoutHost`, `checkoutAfterRun`; `workspace_cleanup.go`: `sweepStaleWorkspaces`, `removeWorkspace` | `git_host.go`, `repo_trust.go` |
| Process spawn and containment | `runtime.go`: `Command` and the function `Execute`; `contain.go`: `Container`, `Unit`; `proc_unix.go`: `setProcessGroup`, `StopGracefully`, `killProcessGroup`; `receipt.go`: `NewReceipt`, `SpawnReceipt`, `Receipts` | `adapter_*.go`, `sandbox.go` |

### Process lifecycle

| Step | Owner |
|---|---|
| Spawn | `daemon.go` `execute` builds the command (`runtime.go` `Command`, or the adapter), wraps it with `Container.Wrap` (`contain.go`), and starts it with the function `Execute` in `runtime.go` (not the `Daemon.Execute` method). |
| Containment | `contain.go` `Container` puts the run in a cgroup scope where it can (`Locate` finds the unit); `proc_unix.go` `setProcessGroup` gives it its own session and process group. `NewReceipt` records its identity and `Receipts.Put` stores it. |
| Cancel | The lease and flush loops end the run's context with a cause (`errStopped`, `errLost`, `errOutOfContact`, `ErrTimeout`); the function `Execute` in `runtime.go` then calls `StopGracefully` and `killProcessGroup`. |
| Orphan sweep | `daemon.go` `sweepOrphans`, at start and from `outboxLoop`. It reads the stored receipts and stops runs a previous daemon left. A run whose processes cannot be confirmed gone ends in `ErrUncontained`: no completion is sent and checkout custody is kept. |

### Lease lifecycle

The control plane owns the lease. The daemon holds its own conservative view and stops the run when that view ends.

| Step | Control plane (API) | Daemon |
|---|---|---|
| Claim | `work.ts` `claim`, `claimOnce`, `startRun`: sets `claim_token_hash` and `lease_expires_at`, returns the claim token and `heartbeat_seconds` | `client.go` `ClaimWithUsage`, called from `Run` |
| Heartbeat | `work.ts` `runLog`: a log batch is also the heartbeat and renews the lease | `daemon.go` `flushLoop`, and `heartbeatWhile` while a run waits for its runtime's other run |
| Expiry | `work.ts` `sweepLost`: a running run past its lease becomes `lost`. `leaseGrace` and `renewLease` give a bounded grace if the controller itself was absent. | `lease.go` `leaseClock`: the earlier of the advertised end and three heartbeats after the claim request. Past it, `execute` ends the run with `errOutOfContact`. |
| Release | The control plane clears the lease. Every path that does, in `work.ts`: `applyCompletion` (called by `complete`) when it accepts a completion from the holder of the claim token for a run still `running`; `recordRefused` when a completion is refused: the run ends `failed` or `stopped` and keeps the refusal as its error; `sweepLost` on expiry (see the Expiry row); `retainLate` when a completion beats the sweep to an expired run and marks it `lost`; `runEvidence` when the daemon, after a restart, reports that the run's processes remain or are gone: the run is marked `lost`. A late completion for a run already `lost` is kept with its digests and never applied. `stopRun` does not clear the lease: it records a stop request, which the daemon reads in the reply to its next log batch | The daemon never clears the lease. `Handle` and `report` send the completion, or after a restart `sweepOrphans` sends the evidence. After the run's processes are confirmed gone, `execute`'s deferred cleanup frees checkout custody (`ws.releaseCheckout`) and the run directory. That is separate from the lease |

### Checkout custody

A bound checkout is held by a lock file in the daemon's own home (`checkoutLockPath`, `lockCheckout`), taken in `Prepare` and released when the run's processes are confirmed gone. It is separate from the lease: custody stops a second run from sharing a checkout on this machine, and the lease stops a run the control plane gave up on.

## What moved in issue #122

Each move below is a pure move: no signature changes and no change in behaviour. Importers were pointed at the new modules; `repos.ts` does not re-export.

API, not a trust surface:

| Module | What it owns now | Moved from `repos.ts` |
|---|---|---|
| `services/api/src/repo-paths.ts` | Path security, and repository identifier, branch name and GitHub URL validation | `resolveWithoutSymlinks`, `isContainedIn`, `resolveSafeWorkspaceRoot`, `defaultWorkspaceRoot`, `unresolvedWorkspaceRoot`, `canonicalPathOrResolve`, `isWithinOrEqual`, `expandHomePath`, `SAFE_OWNER_REPO`, `isSafeRepoIdentifier`, `assertValidBranch`, `parseGithubOwnerRepoFromUrl` |
| `services/api/src/repo-git.ts` | The host git environment and the `git` and `gh` process wrappers | `hostGitEnv`, `pairsToGitConfigEnv`, `HOST_GIT_ARGS`, `git`, `gitWithBytes`, `gh`, `getOriginRemoteUrl` |
| `services/api/src/repo-publish.ts` | Pull request facts, finding a verified pull request, and publishing a checkout | `readPullRequestFacts`, `readPullRequestHead`, `existingPullRequestListArgs`, `findVerifiedPullRequest`, `publishCheckout`, type `PublishResult` |

### Size of `repos.ts`

Measured with these commands. The base is `f0e238ba`, the branch base; "after" is the branch head when this was written.

```
git show f0e238ba:services/api/src/repos.ts | wc -l      # 2183
git show f0e238ba:services/api/src/repos.ts | wc -c      # 91190
wc -l services/api/src/repos.ts services/api/src/repo-paths.ts services/api/src/repo-git.ts services/api/src/repo-publish.ts
wc -c services/api/src/repos.ts services/api/src/repo-paths.ts services/api/src/repo-git.ts services/api/src/repo-publish.ts
```

| File | Lines | Bytes |
|---|---|---|
| `repos.ts` before | 2183 | 91190 |
| `repos.ts` after | 1559 | 58747 |
| `repo-paths.ts` | 244 | 9430 |
| `repo-git.ts` | 181 | 6264 |
| `repo-publish.ts` | 237 | 17987 |

After merging `main` with #317, which added the stale-registration repair: `repos.ts` on `main` before this change was 2264 lines (95253 bytes), and with this change it is 1640 lines (62810 bytes). The moved modules are unchanged.

### What remains in `repos.ts`

Every export that remains, from `grep -n -E '^export ' services/api/src/repos.ts`:

| Responsibility | Exports and private helpers |
|---|---|
| Types and constants | `MaterializeStrategy`, `WorkspaceMode`, `CAPITAL_PROJECT_DIRS`, `LocalRepoInfo`, `GithubRepoInfo` |
| Shared small helpers | `localRepoName`, `pathExistsAny`, `gitProblem`; private `splitNullRecords`, `filterDisableEnv` (with `CRLF_DISABLE_PAIRS`, `STANDARD_LFS_FILTERS`), `withGitRefusal` |
| Git config and working-tree safety checks, including dirtiness and Git LFS pointer handling | private `isDangerousLocalGitConfig`, `assertSafeGitConfigFile`, `resolveRepoGitDirs`, `assertSafeWorkingTree`, `validateExistingRepoDir`, `inspectRepoDirtiness` and their helpers |
| Repository discovery | `githubListError`; private `scanLocalRepos`, `listGithubRepos` |
| Checkout removal | `removeWorktreeSafely`, `isDangerousWorktreeRemovalPath`, `HeldCheckout`; private helpers |
| Checkpoints | `createCheckpoint`; private staging helpers (`prepareTempIndexFlags`, `stageRawWorkingTreeBlobs`, `readSubmoduleHead`) |
| Checkout bind | `bindCheckout` |
| Checkout creation | `materializeCheckout`, `scaffoldCapitalProjectDirs`; private `materializeFreshClone`, `materializeBranch`, `materializeWorktree` and the helpers they use. Worktree materialization stays in `repos.ts`. |
| Repository HTTP routes | `repoRoutes` |

Order a later move would have to follow, as the code shows it. Nothing here is scheduled or promised.

1. The shared helpers (`gitProblem`, `pathExistsAny`, `splitNullRecords`, `filterDisableEnv` with its constants) would move to a leaf module first. The safety checks, removal, checkpoints, discovery and creation all call them, so none of those can leave `repos.ts` before them.
2. Then the git safety checks, which need `gitProblem`, `pathExistsAny` and `splitNullRecords`.
3. Then checkout removal and checkpoints, which use the safety checks and the shared helpers.

Discovery, bind, creation and the routes have no planned move.

## Planned moves

Daemon, not started; needs maintainer sign-off because `daemon/internal/runner/` is a trust surface:

- `logBuffer` and its methods to `logbuffer.go`.
- Outbox and completion delivery (`outboxLoop`, `drainOutbox`, `deliver`, `report`) would move to `outbox.go`, which today holds only the durable store (`Outbox`).
- Orphan sweep (`sweepOrphans` and the active-run set) to `sweep.go`.
- `execute` is left as it is.
