# Folders or repos: spec v1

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
| Folder | no `.git` | changes applied in the folder, recorded in Control Rod's history for that folder | "Applied to your folder · Undo" |
| Git repo (local) | `.git`, no GitHub `origin` | one commit on the branch the folder has checked out | "Committed to `main` · Undo" |
| GitHub | `origin` on github.com, cloned or not | draft pull request (unchanged) | unchanged |

The kind is read from the folder each time (no stored flag to drift). A project's `repo` stays the folder name, so the project and its cards follow the folder when its kind changes.

### Plain folders: Control Rod keeps the history beside the folder

- History repo: a bare repo at `<root>/.worktrees/.history/<name>.git` (inside the Repo folder, next to the card worktrees that already live in `<root>/.worktrees`). `.history` cannot clash with a repo name: names starting with `.` are never listed.
- **Snapshot** (before each card, and before each apply): `git add -A` and `commit` with `GIT_DIR=<history>`, `GIT_WORK_TREE=<folder>`, a private index inside the history repo, fixed identity "Control Rod", our scratch-repo config hygiene (no user/system config, no hooks). Never set `core.worktree` in the history repo's config: linked worktrees share that config, so the card copy would resolve to the person's folder.
- Default excludes written to `<history>/info/exclude`: `.DS_Store`, `Thumbs.db`, `desktop.ini`, `~$*`, `*.tmp`, `.~lock.*`, `node_modules/`, any nested `.git`. The folder's own `.gitignore` is honored if present.
- **Size guard**: refuse before the first snapshot above 20,000 files or 2 GB tracked, with a plain line ("This folder is too big for a card copy: 34,000 files. Pick a smaller folder inside it."). Each card gets a full copy, so this protects disk.
- **Card copy**: `git worktree add` from the history repo at the snapshot commit, same place and naming as repos (`<root>/.worktrees/<name>/<slug>`). `bindCheckout` accepts a common dir of either `<root>/<name>/.git` or `<root>/.worktrees/.history/<name>.git`, nothing else. Daemon checks are unchanged and already hold (admin dirs inside root, outside the checkout).
- Tidy: repo path comes from the common dir as given (bare history repo), not `dirname`.

### Landing in place (folders and local git repos)

New `landAccepted` beside `publishAccepted`; same claim, lane gate, digest check and "exactly what was accepted" rule. Chosen by kind: GitHub → existing publisher; otherwise → land.

1. Take a fresh snapshot (folder) or read `HEAD` and branch (git repo). Refuse if the git repo is detached or mid-merge/rebase.
2. In a private index, `git apply --3way --cached` the accepted patch onto that commit. Conflict → nothing changes; card says "Your folder changed in the same places since this card started. Nothing was applied." with **Apply anyway as a copy** (writes the changed files to `<folder>/.controlrod-conflicts/<card>/`) as the only button.
3. `commit-tree` on top (fixed identity, card title as message, "Accepted in Control Rod.").
4. Move the folder to it:
   - git repo: `git merge --ff-only <commit>` in the folder. Git itself refuses if a touched file has local edits; that refusal becomes the conflict line above.
   - folder: `git read-tree -m -u <old> <new>` with the history index and `GIT_WORK_TREE=<folder>`, which writes only touched files and refuses if any of them changed since the snapshot.
5. Record `package.landed` (commit, branch or "folder", files). Card shows the line from the table.
6. **Undo**: same steps with the reverse patch (`git revert --no-commit` equivalent via `diff <new> <old>`), recorded as `package.land-undone`. Offered while no later landing touches the same files; otherwise the line explains.

Autonomy: on routine lanes this runs on accept with no press, exactly like the PR today. Lanes above internal stay held for a press ("Apply to folder"), matching the PR lane rule.

### GitHub without a clone

- Quick add chip gets a third group, **On GitHub**, from `gh repo list` (already in `listGithubRepos`), hiding ones already cloned in a Repo folder. If gh is missing or signed out: one muted line with the existing plain reason and a Setup link.
- Picking one: first task makes the project (same one press) and `ensureBaseClone` clones into the first available Repo folder. Chip line while cloning: "Getting owner/name onto this computer…".

### Switching without losing cards

Project ⋯ menu, under one item **Where work lands**:
- Folder → **Track with Git**: `git init` in the folder, fetch the history repo's branch, set `main` to it, `read-tree` so status is clean. Folder history carries over. Refused while a card is running in it.
- Folder or local git → **Put on GitHub**: (does Track with Git first if needed) `gh repo create <name> --private --source <folder> --remote origin --push`. Private by default; public only behind Advanced.
- The project keeps its id, `repo` name and root, so `boundProjects` still finds it and every card stays. From the next accept on, the kind decides the landing.

### Words (calm, one status line)

- First-run step 2: "Pick where work lands" / "A folder on this computer or a GitHub repository. You can move a folder to GitHub later."
- Chip heading stays "Where new tasks run"; groups: Set up · Folders and repos · On GitHub. Each row shows a small kind word (Folder, Git, GitHub).
- "Add a folder…" row at the bottom: typed or chosen path; if its parent is not a Repo folder, the same one press adds the parent.

## PRs (smallest set, in order)

1. **Words + GitHub without a clone** (no protected code): chip groups, On GitHub list, clone on first task, "Add a folder…" row (git repos only until PR 2), first-run wording. Tests: chip groups, clone path with a fake gh.
2. **Plain folders** (checkout binding: needs Ben's recorded yes): history repo, snapshot, size guard, excludes, card copy from history, `bindCheckout` second allowed common dir, tidy fix, chip lists folders. Tests: snapshot/exclude/size guard, binding refuses any other common dir, daemon `validateCheckout` test with a history-repo worktree (test only, no daemon code change).
3. **Land in place + Undo** for folders and local git repos: `landAccepted`, conflict line and copy, card lines, events, lane hold. Tests: ff path, dirty-file refusal, folder read-tree refusal, undo, lane hold, exact-accepted-digest rule.
4. **Switching**: Track with Git, Put on GitHub, ⋯ menu item. Tests: history carried over, cards still in project, refused while running.

Each PR: self-review, class-level tests, at most two Codex rounds.

## Out of scope

Windows-native paths; syncing a folder from cloud drives; non-GitHub hosts (GitLab etc. land as "Git repo (local)" plus a normal `git push` by the person).
