# Repo-first prompt Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pick a repo, type a task, press Enter, and the author agent starts on this Mac, with repos on owner-named folders (including an external drive) allowed.

**Architecture:** The API gains an owner-set list of repo folders (stored in `settings`, cached in memory, resolved to real paths at save), which widens `resolveSafeWorkspaceRoot` only to those folders. A new `POST /prompt` route finds or makes the repo's project (Balanced signing) and adds and starts a card in its own worktree. The web board gets an always-visible `PromptBar` with a repo chip; the CLI gets `controlrod "<task>"`.

**Tech Stack:** TypeScript (Fastify API, React web, Vitest), TypeSpec in `spec/` (regenerate with `pnpm spec`), Node CLI in `scripts/`, Go daemon (read-only check).

**Spec:** `docs/superpowers/specs/2026-12-01-repo-first-prompt-design.md`

## Global Constraints

- Everything runs on this Mac. No hosted runs, no fresh GitHub clones, one repo per project.
- No change to what needs a passkey at accept, release, return, reject or SCRAM.
- Changing Repo folders is passkey-signed (`signature: "direct"`, `need: "administrator"`).
- Refused as Repo folder entries: hidden folders (any segment starting with `.` below `/`), `/`, `$HOME` itself, `/System`, `/usr`, `/bin`, `/sbin`, `/etc`, `/private/etc`, `/Library`, and anything inside those.
- Default Repo folders when none saved: `CONTROLROD_WORKSPACE_ROOT` if set, else `~/projects` (today's behaviour).
- Auto-made project: name = repo folder name, lane Internal, signing preset `balanced`, author/checker from the owner's saved work defaults (fallback Claude Code author, Codex checker).
- The first prompt in a repo with no project makes it with one passkey tap (signed `project.workspace-create`, preset `balanced`); no signing rule is loosened. The CLI token can never make projects.
- Plain-language copy, no jargon; every refusal says what to change (house style in `services/api/src/refusals.ts`).
- `spec/` changes are additive only; regenerate, never hand-edit generated code.
- Every change ships with tests; change record at `.nuclear/changes/repo-first-prompt/` validating with `ng.py validate --strict-custody`.

## Review Focus

1. A Repo folder that is itself a symlink (`~/dev/repos` → `/Volumes/P7/dev/repos`): saved as its real path, and worktrees under it are allowed. Test in Task 1.
2. A path that escapes an allowed folder through a symlink inside it (`/Volumes/P7/dev/repos/x` → `/etc`): refused. Test in Task 1.
3. The external drive is not mounted at startup: the API starts, lists no repos for that folder, and the prompt says the folder is unavailable instead of crashing. Test in Task 1 and Task 3.
4. Two projects bound to the same repo: the prompt uses the most recently used one, never makes a third. Test in Task 3.
5. Enter pressed twice quickly / double submit: one card, not two. Test in Task 4.

---

### Task 1: Repo folders in the API

**Files:**
- Create: `services/api/src/repo-folders.ts`
- Modify: `services/api/src/repos.ts` (`defaultWorkspaceRoot`, `resolveSafeWorkspaceRoot`), `services/api/src/admin.ts` (new command), `services/api/src/app.ts` (load cache at startup; expose in `GET /admin` view or a `GET /repo-folders`), `spec/*.tsp` additive models, generated code via `pnpm spec`
- Test: `services/api/test/repo-folders.test.ts`

**Interfaces:**
- Produces: `type RepoFolder = { typed: string; real: string; available: boolean }`; `loadRepoFolders(db): Promise<void>` (fills cache); `repoFolders(): RepoFolder[]` (sync, cached); `checkRepoFolderEntry(typed: string): string` (returns real path or throws `Refusal(400, "invalid-repo-folder", …)`); admin command `"settings.repo-folders"` payload `{ folders: string[] }`; `GET /repo-folders` → `RepoFolder[]`; `defaultWorkspaceRoot()` returns the first available folder's real path.
- `resolveSafeWorkspaceRoot(requested)` keeps today's in-home rule AND accepts any path whose real path is inside an available folder's real path.

- [ ] Step 1: Failing tests: `accepts ~/dev/repos when it links to an outside folder the owner named` (tmp dir outside home + symlink; expect real path stored and `resolveSafeWorkspaceRoot` of a child to return the real child path); `refuses a symlink inside a named folder that escapes it`; `refuses /, $HOME, hidden and system folders as entries` (one assertion per listed path); `an unmounted folder is listed unavailable and does not throw at startup`; `changing repo folders needs a passkey` (command metadata `signature === "direct"`); `with nothing saved, defaults to CONTROLROD_WORKSPACE_ROOT then ~/projects`.
- [ ] Step 2: Run `pnpm --filter @control-rod/api exec vitest run test/repo-folders.test.ts` with `CONTROLROD_TEST_PG_DIR=/opt/homebrew/opt/postgresql@17/bin`; expect FAIL.
- [ ] Step 3: Implement. Store under settings key `repo_folders` (JSON `RepoFolder[]` minus `available`, recomputed on load). Re-check availability lazily (an `existsSync` on each `repoFolders()` call is fine). Audit the other `resolveWithoutSymlinks(…, rawHome)` callers in `repos.ts` (lines ~146, 1067, 1394, 1479, 1582, 1778, 1795, 2023) so a path under a named folder isn't refused by a home ceiling; use the matched folder's real path as the ceiling.
- [ ] Step 4: Read `daemon/internal/runner` for any home-only check on worktree paths (sandbox profiles, `GIT_CEILING_DIRECTORIES`); report findings, do not edit `daemon/internal/runner/` (trust surface).
- [ ] Step 5: Tests pass; `pnpm -r run typecheck`; `pnpm spec` shows no drift. Commit.

### Task 1b: The daemon reads the owner's repo folders (trust surface: `daemon/internal/runner/`)

Owner decision 2026-12-01: the daemon learns repo folders from a local file it reads itself, never from the job.

**Files:**
- Create: `daemon/internal/runner/repofolders.go`, `repofolders_test.go`
- Modify: `daemon/internal/runner/checkout.go` (`validateCheckoutHost`), its caller in `daemon.go` if it needs the daemon home; `docs/daemon.md` (containment rule)

**Interfaces:**
- Consumes: `<Control Rod home>/repo-folders.json` written by Task 1: `{"version":1,"folders":[{"typed":string,"real":string}]}`. Control Rod home = `CONTROLROD_HOME` or `~/.controlrod` (match how the daemon already finds it).
- Produces: `loadRepoFolders(controlrodHome string) ([]string, error)` returning verified real paths; `validateCheckoutHost` accepts `b.Root`/`b.Path` inside home (today) OR inside a verified folder.

- [ ] Step 1: Failing tests in `repofolders_test.go` / `checkout_hardening_test.go`: `a checkout under a listed folder outside home is accepted`; `a listed folder whose real path is now a symlink grants nothing`; `entries that are /, home, a folder holding home, hidden, or a system folder (/System /usr /bin /sbin /etc /private/etc /Library, case-insensitive on darwin) grant nothing`; `a missing or unreadable or malformed file grants nothing and does not error the run beyond today's refusal`; `a file not owned by the daemon's user or writable by group/other grants nothing`; `a checkout under a listed folder that overlaps a login location, the daemon home or a policy-denied path is still refused`; `prefix sibling repos-evil is not inside repos`.
- [ ] Step 2: `cd daemon && go test ./internal/runner/ -run 'RepoFolder|CheckoutHost'` → FAIL.
- [ ] Step 3: Implement. Read the file on every check (no cache). A folder counts only when `filepath.EvalSymlinks(real) == real` and it is an existing directory. Keep every existing keep-out check unchanged.
- [ ] Step 4: Pass; `gofmt -l .` empty; `go vet ./...`; `go test ./internal/... ./cmd/...` (one egress-proxy test fails on main on this Mac; report it). Commit.

### Task 2: Repo folders in the web app, and repointing broken projects

**Files:**
- Create: `apps/web/src/features/admin/RepoFolders.tsx` (+ test)
- Modify: the Setup/admin page that hosts signing settings (find where `SigningSettings` renders) to include it; `apps/web/src/api/client.ts` (`repoFolders()`, uses `adminCommand` with passkey flow already used by `SigningSettings`)
- API: `GET /workspace/projects/repairs` → `{ project_id, name, repo, missing_path, suggested_path? }[]` (a project whose local repo path is missing, with a same-named repo found under a named folder); admin command `"project.repoint"` payload `{ project_id, workspace_root }` (`signature: "direct"`).

**Interfaces:**
- Consumes: Task 1 `GET /repo-folders`, `"settings.repo-folders"`.
- Produces: `RepoFolders` component; `api.projectRepairs()`.

- [ ] Step 1: Failing tests: web `shows each folder with its real path and marks an unavailable one`; `saving asks for the passkey`; `offers the found repo for a project whose folder is missing`. API `lists a project whose repo path is missing with the same-named repo under a named folder`.
- [ ] Step 2: Run, expect FAIL.
- [ ] Step 3: Implement. Copy: "Repo folders: where your git repositories live. Agents only ever work inside these." Unavailable: "Not found right now (is the drive connected?)".
- [ ] Step 4: Tests pass (`pnpm --filter @control-rod/web exec vitest run <files>`, API test as Task 1). Commit.

### Task 3: `POST /prompt` and the local repo list

Ruling 2026-12-01 (replaces the spec's "no extra passkey" call): a project's signing preset is signed by the passkey assertion over `project.workspace-create`, and only a signed policy releases cards on its own (`services/api/src/work.ts:~2971`, `admin.ts:~528`). So the first prompt in a repo with no project needs ONE passkey tap, which makes the project via the existing signed `project.workspace-create` with preset `balanced`; later prompts in that repo need none. No signing rule is loosened.

**Files:**
- Create: `services/api/src/prompt.ts`; `services/api/test/prompt.test.ts`
- Modify: `services/api/src/app.ts` (routes), `spec/` additive models (regenerate with `pnpm spec`).

**Interfaces:**
- Consumes: Task 1 `repoFolders()`, `resolveSafeWorkspaceRoot`; Task 2 `localRepoName` (repos.ts); the capture + worktree logic that `apps/web/src/features/board/QuickAdd.tsx` `quickCapture` runs client-side today (materialize a worktree with `cardBranchName`, capture with `checkout`, remove the worktree on a clear 4xx refusal) — port it server-side, reusing the server functions those API calls hit.
- Produces:
  - `GET /repos/local` → `{ name: string; path: string; folder: string; available: boolean; last_used_at?: string; project_id?: string; project_name?: string; author?: string; checker?: string }[]` — git repos one level under each Repo folder, most recently used first (last card capture in a project bound to that repo); unavailable folders contribute nothing and don't fail the call.
  - `POST /prompt` body `{ repo_path: string; text: string }` → 201 `{ card_id: string; project_id: string; expected_to_start: boolean }`. Project = most recently used project bound to that repo (match by `localRepoName(project.repo)` + resolved workspace root, so a project with repo "FlyFission/Control-Rod" matches folder `Control-Rod`). No project → 409 `project-needs-passkey` with `{ repo_name, workspace_root, suggested: { name, preset: "balanced", author, checker } }` so the client can run the signed `project.workspace-create` and retry. `started` reflects whether the project's signed policy released the card on its own.
  - Auth: person session and the CLI token may both call `POST /prompt` (CLI token: only for a repo that already has a project); `GET /repos/local` person session and CLI token.

- [ ] Step 1: Failing tests: `lists git repos under each named folder, most recently used first`; `skips an unavailable folder without failing`; `a prompt in a repo with no project answers 409 project-needs-passkey with the suggested balanced project`; `after the project is made, a prompt adds the card in its own worktree and it starts under the balanced policy`; `a repo bound as owner/name is matched by its folder name`; `with two projects on one repo, uses the most recently used`; `refuses a repo_path outside the named folders`; `refuses empty text and text over the capture limit, removing the worktree it made`; `the CLI token can prompt into a repo with a project and gets 409 without one`.
- [ ] Step 2: Run, expect FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: Tests pass; typecheck; `pnpm spec` no drift. Commit.

### Task 4: `PromptBar` on the board

**Files:**
- Create: `apps/web/src/features/board/PromptBar.tsx`, `RepoChip.tsx`, `prompt-bar.test.tsx`
- Modify: `apps/web/src/features/board/BoardView.tsx` (render at top, above columns; keep `QuickAdd` reachable from its key for multi-line batch add), `apps/web/src/lib/singleKeys.ts` (`/` focuses the prompt), `apps/web/src/components/NewWorkModal.tsx` (accept a pre-filled `repo` + `objective` when opened from ⚙), `apps/web/src/api/client.ts` (`localRepos()`, `prompt()`).

**Interfaces:**
- Consumes: Task 3 `GET /repos/local` (each repo carries `project_id`, `project_name`, `author`, `checker` when bound), `POST /prompt` → 201 `{ card_id, project_id, expected_to_start }` or 409 `project-needs-passkey` with `{ repo_name, workspace_root, suggested: { name, preset: "balanced", author, checker } }`.
- On 409: show one line "First task in <repo>: make its project (Balanced: starts on its own, you sign each accept)" with a "Make project and start" button; it runs the existing passkey-signed `project.workspace-create` exactly as `apps/web/src/components/ProjectModal.tsx` does, using `suggested` but substituting the owner's saved author/checker defaults (`loadWorkDefaults` in `apps/web/src/lib/workDefaults.ts`), then re-sends the same prompt once. The typed text is kept throughout.
- After 201: if `expected_to_start` is false, say plainly "Added. It waits for you to start it" (the card's own state on the board is the truth).

- [ ] Step 1: Failing tests: `focuses on load and on /`; `Enter sends {repo_path, text} once and clears`; `a 409 offers Make project and start, signs the create with the saved author and checker, and re-sends the same text once`; `a refused passkey keeps the text and says why`; `Shift+Enter adds a new line`; `a double Enter while sending makes one request`; `the chip remembers the last repo` (localStorage key `cr.prompt.repo`); `shows "Claude Code → checked by Codex" from the repo's project or the saved defaults`; `⚙ opens New Work with the text and repo filled in`; `pasting several lines offers Add N cards` (reuse QuickAdd's splitter); `an unavailable folder's repos are greyed with the reason`.
- [ ] Step 2: Run, expect FAIL.
- [ ] Step 3: Implement. Follow `design/references/` visual bar (read before styling). Cards running / checking / needs-you stay where the board shows them; the bar does not duplicate them.
- [ ] Step 4: Tests pass; `pnpm --filter @control-rod/web build`. Commit.

### Task 5: Terminal command and doctor check (trust surface: `scripts/`)

**Files:**
- Modify: `scripts/cr.mjs` (new `folders` command: `controlrod folders` lists, `folders add <path>` / `folders remove <path>` write `<Control Rod home>/repo-folders.json` directly with the same entry rules as Task 1 and then, if Control Rod is running, ask the API to reload (the API side: `services/api/src/repo-folders.ts` treats the file as the source of truth when it exists — at startup and on reload it loads the file, re-checks every entry, and updates the stored setting to match, so a CLI edit is never overwritten by the stored copy); default action: a single quoted argument that isn't a command → prompt), `scripts/lib/cards.mjs` (call `POST /prompt` with the cwd's git top-level as `repo_path`), `scripts/lib/doctor.mjs` (warn row per project whose repo path is missing, naming Repo folders in Setup).
- Test: `scripts/test/prompt-cli.test.mjs`, `scripts/test/doctor.test.mjs`

- [ ] Step 1: Failing tests: `controlrod "fix x" inside a repo with a project adds and starts the card`; `outside a git repo, says so`; `in a repo with no project, says to type it once in the browser prompt`; `an existing command name is never treated as a task`; doctor `warns about a project whose repo folder is missing, naming Repo folders`.
- [ ] Step 2: Run `node --test scripts/test/prompt-cli.test.mjs scripts/test/doctor.test.mjs`; expect FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: Pass. Commit. Owner sign-off needed before merge (scripts/ is a trust surface).

### Task 6: Change record, docs, live check

- [ ] Write `.nuclear/changes/repo-first-prompt/` (basis, risk, plan, trace, verification, ship) modelled on a recent record; validate with `uv run --python 3.13 python -I <ng>/tools/ng.py validate --strict-custody`.
- [ ] Update `docs/getting-started.md` (Repo folders, the prompt, `controlrod "<task>"`) and the `CONTROLROD_WORKSPACE_ROOT` line.
- [ ] Live check on the owner's Mac: `controlrod update`, save Repo folders `~/dev/repos` (owner passkey), type a small task into a scratch repo, watch it reach "needs you".
