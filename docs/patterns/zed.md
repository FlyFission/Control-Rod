# Zed and Delta: what users love, and what Control Rod takes

- Sources: Zed (zed.dev, the editor; GPL-3.0, with GPUI under Apache-2.0) and Delta (delta.dev, Zed Industries' agent-centred code forge; not open source). Public pages, docs and blog posts; Zed's public issue tracker; public user comments on Hacker News, blogs and videos.
- Date: 2026-12-13
- Ideas only. No code, configuration or wording from either project. The idea built here (line comments sent back to the agent) comes from a public feature request in Zed's tracker (zed-industries/zed#59157), not from Zed's source. Delta's site shows the wider idea of reviewing with the agent that did the work, with comments on what the agent said.

## Why people love Zed, counted

Three passes over what users say (Hacker News: 9 stories, about 1,100 comments seen, 357 coded; blogs, forums and videos: 24 sources, 397 coded mentions; GitHub: 1,939 issues and the top discussions). Counts are indicative: threads were partly read, and the coding was done with model help.

| Reason | What users say, in short | Count (positive / negative) |
|---|---|---|
| Speed and feel | It responds the instant you type; other editors feel slow after it | HN 39 / 13; other sources 36 / 8 |
| A calm, minimal screen | It gets out of the way; one switch turns all AI off | 12 / 5 |
| Agents beside the code | Code, terminal and agent in one place; the editor can follow the agent as it works | HN 19 / 19 (split) |
| Any agent, one surface | Claude Code, Codex and others in the same panel | HN 13 / 15 |
| Parallel agent threads | All threads grouped by project, each with its own status and worktree | HN 8 / 0 |
| Reviewing agent edits | Keep or reject each change, like any other diff | 5 / 5 and 3 / 7 |

The biggest single demand on GitHub is review, not agents: side-by-side diffs (927 upvotes), reviewing pull requests inside the editor (636), and review comments on a diff that go back to the agent thread (182, still open). Review requests total about 1,680 upvotes, more than any agent request.

What users dislike is just as clear: an agent-first layout that hides the code, small unclear icons, missing usage and context meters, "always allow" that allowed more than the one thing clicked, and an undo that could not be undone.

## What Control Rod takes, and what it already has

| Idea | Status in Control Rod |
|---|---|
| Comment on lines of the agent's change, and send the comments back to the agent as one request | **Adopted** (2026-12-13): a "+" on each line of a card's diff while it can be sent back; comments gather under "Your comments on the change"; one press opens Send back with them as the note. |
| Watch what the agent is changing while it works | Already built: "Changes so far" on a running card. |
| Side-by-side diff | Already built: the diff's Split layout. |
| One place that lists every piece of work with its status, agent and folder | Already built: the board and its cards. |
| Tell the person only when an agent waits for them or finishes | Already built: attention signals and the notify switch. |
| Usage and context visible | Already built: the card terminal's status bar and the control room's gauges. |
| Speed and feel | Not a single change. Worth a measured pass later (time from a press to the screen changing), not guesses. |

## What Control Rod skips

- Shared live threads that replace pull requests (Delta). Control Rod signs decisions on frozen work; a live thread has no fixed thing to sign.
- Approvals that last for a whole thread or forever.
- Edits a reviewer makes inside the agent's diff. A comment asks the agent to change it; the reviewed change itself stays as it was.
- Moving the agents onto one Agent Client Protocol connection now. A read-only review found the plan unsound as written; see `docs/superpowers/specs/2026-12-13-one-acp-client-design.md`.
