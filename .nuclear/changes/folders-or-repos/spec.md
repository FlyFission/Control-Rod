# Folders or repos: spec v3

v3 folds in Codex round 1 on PR #428: no autostash on landing; Put on GitHub checks the whole history it pushes.

v2 folds in the first blind review (independent Claude, 6/10): bare-repo binding, tidy, upgrade replay, kind switches with open cards, history leak on push, nested repos, symlinks, locks, merge-tree, PR order.

Goal: a person can point a project at a plain folder on their computer or at a GitHub repository, and every card (plan, build, blind check, accept) works for both. Moving later from folder to GitHub is one press and keeps the project and its cards.

Read against main 6a06e51.

## What exists today (facts from code)

- **Where a project lives.** A project stores `repo` (a local folder name, or `owner/name`) and `workspaceRoot` (a Repo folder: `~/projects` by default, more added in Setup with one press, `settings.repo-folders`, `press-or-sign`). Daemon re-reads the list from `repo-folders.json` and never takes it from a job (`daemon/internal/runner/repofolders.go`).
- **Quick add (the main path).** `RepoChip` lists git repos one level under the Repo folders (`prompt.ts listLocalRepos`, `gitRepoKind`). `submitPrompt` → `locate()` refuses a non-git folder ("is not a git repository. Run git init there") and anything outside a Repo folder. First task in a repo with no project asks one press to make it.
- **Each card's copy.** `materializeCheckout` → `materializeWorktree`: a linked worktree at `<root>/.worktrees/<name>/<slug>` from the base clone's HEAD. `bindCheckout` only binds that linked worktree, and requires its common Git dir to be `<root>/<name>/.git`. The daemon (`checkout.go validateCheckout`, trust surface) requires root, path, git dir and common dir inside root, and the Git admin dirs outside the checkout.
- **GitHub repo with no clone.** `ensureBaseClone` already runs `gh repo clone` when the folder is missing and `repo` is `owner/name`. Only the advanced New Work modal and the project modal reach it; quick add never lists a GitHub repo that is not cloned.
- **Accept.** `publishAccepted` → `publishCheckout`: draft PR built from the bound commit plus the accepted patch, from a scratch repo. A repo with no GitHub `origin` gets `not-github`: "the work stays on its local branch". Nothing lands in the person's own folder.
- **Tidy (#372).** `removeCardWorktree` checkpoints and removes the card's worktree; it takes the repo path as `dirname(common_dir)`.

## Gaps

1. A plain folder (no git) cannot be used at all.
2. A local git repo with no GitHub remote: accepted work never reaches the folder; the person must find and merge a hidden branch by hand.
3. A GitHub repo the person has not cloned is not offered in quick add.
4. No path from folder to git to GitHub that keeps the project.
5. First-run and chip words say "repository" only ("Connect a repository").

## How others do it (patterns only)

- Vibe Kanban: each task in its own worktree; finishing offers **Merge** (into the base branch locally) or **Create PR**. We copy the two landings.
- Cline / Roo checkpoints: a **shadow git repository** kept outside the workspace tracks a non-git folder, so the folder itself gets no `.git`. We copy the idea for plain folders.
- Aider / Codex CLI: warn or offer `git init` for a non-git folder. We do not put `.git` into a person's plain folder by default (Dropbox/OneDrive folders corrupt `.git`, and non-coders do not expect it); "Track with Git" is an explicit later step.

## Design

### Three kinds, detected, never asked

| Kind | Detected when | Accept lands as | Card line after accept |
|---|---|---|---|
| Folder | no `.git` | changed files written into the folder, recorded in Control Rod's history for that folder | "Applied to your folder · Undo" |
| Git repo (local) | `.git`, no GitHub `origin` | one commit on the branch the folder has checked out | "Committed to `main` · Undo" |
| GitHub | `origin` on github.com, cloned or not | draft pull request (unchanged) | unchanged |

The kind is read from the folder when a card starts and stored on the card's checkout (`checkout.kind`), so an open card always lands the way it started. The project keeps its id, `repo` name and root whatever the kind, so it and its cards follow the folder.

### Landing in place (local git repos first, folders reuse it)

New `landAccepted` beside `publishAccepted`, chosen by the card's `checkout.kind`. Same claim, lane barrier and digest check.

1. **Build the reviewed commit exactly as the PR path does**: bound commit plus accepted patch in a scratch index, fixed identity, accept time (shared helper pulled out of `publishCheckout`). Call it C. C is exactly what the checker saw.
2. Read where the target is now: H = the folder's branch head (git) or a fresh snapshot S (folder). Refuse with a plain line if the repo is detached or mid-merge/rebase.
3. If H is the bound commit, the result is C itself. Otherwise `git merge-tree --write-tree H C` (git 2.38+, checked at start with a plain line if older). Clean → a merge commit M (parents H, C, message "Land <card title>"); the card line says "Merged with changes made since the card started". Conflict → nothing changes; line: "The same lines changed in your folder since this card started. Nothing was applied." The one button, **Save as a copy**, writes the card's changed files to `<folder>/.controlrod-conflicts/<card>/` (excluded from snapshots).
4. Move the target:
   - git repo: `git merge --ff-only --no-autostash <C or M>` in the person's repo (a person's `merge.autostash=true` would otherwise stash, move and pop with conflict markers and still succeed), with their own config and filters (it is their merge, like Vibe Kanban's local merge). Git refuses when a touched file has unsaved edits; that refusal becomes the conflict line.
   - folder: temp index from S, `update-index --refresh` against the folder, then `read-tree -m -u S <new>` with that temp index, so only touched files are written and any touched file edited since S is refused. Then `update-ref <branch> <new> S` (compare-and-swap).
5. Every landing and snapshot for one folder holds a per-folder lock file under the history repo (or `.git/controlrod-land.lock`), created with O_EXCL, so two API processes cannot interleave. No shared index anywhere: each operation uses its own temp index.
6. Record `package.landed` (final outcome, with commit, branch or "folder", files, and whether it merged). `PR_FINAL` gains `landed`. `resumePublishing` only lands cards whose checkout has `kind` set, so cards accepted before this ships are never landed after an upgrade.
7. **Undo**: `git merge-tree --write-tree --merge-base <landed> <current> <landed^1>` (a revert), same move step, recorded as `package.land-undone`. Conflict → same plain line, nothing changes.
8. Lanes above internal: not landed on their own (as today for PRs); the card offers **Apply to folder** as the owner's press.
9. Tidy: `finishedWith` treats landed (and undone) as finished, so the card's copy can be removed.

### Plain folders: Control Rod keeps the history beside the folder

- History repo: bare repo at `<root>/.worktrees/.history/<name>.git`, next to the card copies that already live in `<root>/.worktrees`. `.history` cannot clash with a project name (names starting with `.` are never listed). Never set `core.worktree` in it (linked worktrees share the config).
- `isDangerousLocalGitConfig` keeps refusing `core.bare=true` everywhere except a common dir that is exactly the history path for that root and name. `removeWorktreeSafely` and `bindCheckout` take that same exact path as the only other allowed common dir; `materializeCheckout` returns `repo_path` = history path for folders so cleanup works.
- **Snapshot** (card start, and each landing): temp index, `GIT_DIR=<history>`, `GIT_WORK_TREE=<folder>`, scratch-repo config hygiene (no user/system config, no hooks), `add -A`, commit with fixed identity, compare-and-swap ref update, 120 s timeout.
- **Refused, with the first offending path in plain words** (checked every snapshot, not only the first): a symbolic link anywhere in the folder; a nested git repo (`.git` below the top); more than 10,000 files or 1 GB tracked ("Each card gets its own copy of the folder, so pick a smaller folder inside it."). Default excludes in `<history>/info/exclude`: `.DS_Store`, `Thumbs.db`, `desktop.ini`, `~$*`, `*.tmp`, `.~lock.*#`, `node_modules/`, `.controlrod-conflicts/`. The folder's own `.gitignore` is honored.
- Landing into a folder refuses a patch that adds a symbolic link or a nested `.git`.
- `git gc --auto` on the history repo after each landing.
- **Card copy**: `git worktree add` from the history repo at the snapshot commit, same place and naming as repos. Daemon checks are unchanged and hold (verified: a worktree from a bare repo has `is-bare-repository=false`, the right toplevel, commondir inside root). A daemon test for this lives under `daemon/internal/runner/` and so needs Ben's signature.

### GitHub without a clone

- Quick add chip gets a group **On GitHub** from `listGithubRepos`, minus ones already cloned in a Repo folder. If gh is missing or signed out: one muted line with the existing plain reason and a Setup link.
- New submit path: `POST /prompt` accepts `github: "owner/name"` instead of `repo_path`. The first task makes the project (same one press), then the server starts the clone into the first available Repo folder in the background and returns the card at once; the card's line reads "Getting owner/name onto this computer" until the clone lands, then the card starts as usual. A failed clone puts the plain reason on the card with **Try again**.

### Switching without losing cards

Project ⋯ menu, one item **Where work lands**, offered only while no card in the project is open (every card accepted and landed, or closed); otherwise the item says which card to finish first. That removes every open-card mismatch.
- Folder or local git → **Put on GitHub**: secret gate over everything that will be pushed: for a local git repo every commit on the branch (`git log -p` added lines and file names, the same rules as `secretInChange`), for a folder the current files; a hit refuses and names the file and commit, with **Start GitHub from today's files** (one fresh commit, old history stays local) as the way through; then if needed `git init` with **one** commit of the current files (folder history is never pushed; it stays in the history repo for Undo of older cards), then `gh repo create <name> --private --source <folder> --remote origin --push`. Private by default; public behind Advanced.
- "Track with Git" alone is left out of v1 (a person who wants git without GitHub runs `git init`; the next card starts as a local git repo).

### Words (calm, one status line)

- First-run step 2: "Pick where work lands" / "A folder on this computer or a GitHub repository. A folder can move to GitHub later."
- Chip heading "Where new tasks run"; groups Set up · On this computer · On GitHub; each row has a small kind word (Folder, Git, GitHub).
- "Add a folder…" row: typed path; if its parent is not a Repo folder, the press is the existing Repo-folder press and says so plainly: "This lets Control Rod set up any folder inside Documents."

## As built (landing and plain folders)

Three choices differ from the design above, each simpler and checked by tests:

- **No `checkout.kind` field.** The checkout binding is a strict schema shared with the daemon, so the kind is read at accept time instead: a card whose copy came from a folder's history repo lands into the folder, any other card with no GitHub origin lands as a commit. Cards whose last outcome was "not on GitHub" before this change are never landed, so an upgrade replays nothing.
- **History repo is non-bare** at `<root>/.worktrees/.history/<name>` (common dir `.../.git`). Its own working tree is never used: every command sets `GIT_DIR` and `GIT_WORK_TREE`, and `core.worktree` is never set. Non-bare keeps the daemon's existing refusal of `core.bare` repos intact.
- **Per-folder lock is in-process.** One API process serves a machine, so landings and snapshots for one folder are serialized by an in-process lock and every write ends in a compare-and-swap `update-ref`; a second process loses the swap and holds the work instead of overwriting.

Built: `services/api/src/repo-land.ts`, `folder-history.ts`, `folder-land.ts`, `work.ts` (`publishClaimed`, `undoLanded`), `repos.ts` (`bindCheckout`, `materializeFolder`), `prompt.ts` (folders listed with kind `folder`), web `PullRequestLine.tsx` (Committed / Applied / Undo / held words).

Put on GitHub as built: the ⋯ menu item is "Put on GitHub…" (shown for projects not already named `owner/name`); open cards are the card copies under `.worktrees/<name>`; the push goes from a scratch repository that borrows the folder's objects, as pull requests do, so `gh repo create` never touches the folder; `origin` and the branch's upstream are set after the push succeeds.

## Guarantee, stated plainly

A pull request still holds exactly the checked commit. A landing holds the checked commit too; when the folder moved on since the card started it is merged on top, the card says so, and a conflict changes nothing.

## PRs (smallest set, in order)

1. **Words**: first-run step, chip groups and kind words. No behavior change.
2. **GitHub without a clone**: On GitHub group, `github` submit path, background clone with card line and Try again.
3. **Land local git repos + Undo** (changes what happens on its own after accept: needs Ben's recorded yes): shared commit builder, `landAccepted`, merge-tree, ff-only, lock, `landed` final, upgrade cutoff via `checkout.kind`, Save as a copy, Apply to folder press for higher lanes, tidy finished case.
4. **Plain folders** (checkout binding: needs Ben's recorded yes): history repo, snapshot rules, exact bare exception, bind/remove/materialize, daemon test, folder landing via read-tree, chip lists folders, Add a folder row.
5. **Put on GitHub**: ⋯ menu item, secret gate, one-commit init, gh repo create.

Each PR: self-review, class-level tests, at most two Codex rounds.

## Out of scope for now

Windows-native paths; warning when a Repo folder sits in a cloud-synced folder (later, small); non-GitHub hosts (they land as local git; the person pushes); "Track with Git" as its own step.

## Required links

[Spec](spec.md), [risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A GitHub repository that is not on this computer can be picked on the board and is copied into the first Repo folder (`services/api/test/github-clone.test.ts`, `apps/web/src/features/board/prompt-bar.test.tsx`). Later PRs in the spec add their own criteria here. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. Patterns only (no code copied): Vibe Kanban local merge, Cline/Roo shadow-git checkpoints.
