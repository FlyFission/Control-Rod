# Repo-first prompt: pick a repo, type, it runs

Date: 2026-12-01. Owner: Ben. Status: draft for owner approval.

## Why

The owner has not been able to use Control Rod day to day. Two reasons, both found on his Mac Studio:

1. **Repos on an external drive are refused.** The workspace root must sit inside `$HOME` and must not pass through a symlink (`services/api/src/repos.ts`, `resolveSafeWorkspaceRoot`). His repos live at `~/dev/repos`, a symlink to `/Volumes/P7/dev/repos`, so every path is refused, and all his projects still point at the empty default `~/projects`. Adding a card fails before any agent starts.
2. **Starting work feels like filling in a form.** New Work is a modal behind a + button. The owner thinks and works in repos and wants what dev tools do: pick where, type, go.

## Goals

- Pick a repo, type a task, press Enter: the author agent starts on this Mac in its own worktree and branch, the checker follows, and the owner signs the accept as today.
- Repos on any folder the owner names are usable, including an external drive, without weakening the rule that agents stay in owner-approved folders.
- A repo used for the first time just works: its project is made behind the scenes.

## Non-goals (this round)

- Hosted (cloud) agent runs. Everything runs on this Mac.
- Fresh clones from GitHub. The picker lists repos already cloned on disk; GitHub-only repos come later (`bindCheckout` cannot bind a fresh clone yet).
- Projects that span several repos. One repo per project for now; the data model keeps `project.repo` singular. Multi-repo projects are the next step if the owner wants them.
- Any change to what needs a passkey at accept, release or SCRAM.

## Anti-goals

- A prompt that starts work silently somewhere the owner did not choose.
- Loosening the folder fence for agents beyond the folders the owner names.

## Design

### 1. Repo folders the owner names

- New setting **Repo folders**: a list of folders (default: `~/projects`). Each entry is resolved once, at save, to its real path (symlinks followed), and that real path is stored and shown next to what was typed.
- A workspace path is allowed when its real path is inside one of the stored real paths. Hidden folders, `/`, `$HOME` itself and system folders (`/System`, `/usr`, `/bin`, `/sbin`, `/etc`, `/private/etc`, `/Library`) are refused as entries.
- `CONTROLROD_WORKSPACE_ROOT` still works and seeds the list.
- Changing the list is a settings change, so it keeps its passkey (once).
- `controlrod doctor` warns when a project's repo path does not exist and names the setting to fix. Existing projects on the missing `~/projects` are repointed when the owner saves Repo folders: a repo found by name under a new folder is offered as the fix.

### 2. The prompt

- A prompt box always visible at the top of the board, focused when the board opens, and on `/` from anywhere.
- To its left, a **repo chip**: a searchable list of git repos under the Repo folders (most recently used first). It remembers the last repo.
- Under the box, one quiet line: `Claude Code → checked by Codex · ⚙`. ⚙ opens today's New Work settings (agents, reasoning, lane, workflow) pre-filled, for when the owner wants them. Nothing else is required.
- Enter adds the card and, under the project's signing preset, starts it (Balanced already releases on its own). Shift+Enter is a new line. Paste of several lines keeps quick-add's "add N cards" behaviour.
- Running, checking and needs-you cards show right under the prompt, newest first.

### 3. Repo to project, behind the scenes

- On Enter, the repo's project is the most recently used project bound to that repo.
- If none exists, one is made: named after the repo, lane Internal, signing preset **Balanced** (cards start on their own; every accept needs the passkey), author and checker from the owner's saved defaults (Claude Code author, Codex checker).
- Today `project.create` needs a passkey. Change: a project made by the prompt from a signed-in browser session, with Balanced or a stricter preset, needs no extra passkey. Anything looser (Light) still needs one. The CLI token still cannot make projects.

### 4. Terminal

- `controlrod "fix the login bug"` inside any repo under the Repo folders adds and starts the card in that repo's project.
- If the repo has no project yet, it says so in one line and points to the browser prompt, since the CLI token cannot make projects.

## Approaches considered

- **Project-first** (pick a project, then type): smallest change, but the owner thinks in repos and would be managing projects by hand. Not chosen.
- **Repo-first with projects made behind the scenes**: chosen. Matches how the owner works; the project stays as the label and settings holder.
- **Repo-first plus multi-repo projects now**: deferred; needs a data model change and is not what blocks daily use.

## Calls made by the agent (owner to check)

- Default signing preset for auto-made projects is Balanced.
- The prompt-made project skips the extra passkey only at Balanced or stricter.
- System folders listed above are refused as Repo folders.
- GitHub-only repos are not listed in the picker this round.

## Left to the builder

Component structure, where the repo list is cached, exact copy, keyboard details beyond Enter / Shift+Enter / `/`, and test layout. Change record under `.nuclear/changes/repo-first-prompt/`.
