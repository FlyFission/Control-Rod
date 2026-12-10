# Reading comfort

How the web app sets type, contrast and live output so people can read it for hours. The rules come from one research report (see `.nuclear/changes/reading-comfort/basis.md` for what it found, how strong each finding is, and what we do not claim). Values live in `apps/web/src/design/tokens.css`; tests keep them there.

## Rules

| Area | Rule | Where it is kept |
|---|---|---|
| Text size | Readable text steps from `--fs-chip` (11px) up through `--fs-label`, `--fs-small` and `--fs-ui`, then 14px and larger as literals. Nothing readable is set below 14px except through a token. | `type-scale.test.ts` |
| Scene art | Labels inside a scaled scene (stations, figures, room and plate labels) size themselves with the scene. Anything exempt is listed in `type-scale.test.ts`; add to that list only when a list or card view already offers the same text full size. | `type-scale.test.ts` |
| Letter spacing | Each font's designed default. Tracking only on short all-caps labels. | `tokens.css` |
| Monospace blocks | `--lh-mono` line height for logs, previews and markdown code blocks. Not cramped, not open. | `tokens.css` |
| Prose width | `--measure` for agent prose and page intros. Code blocks and tables may run wider. | `styles.css` |
| Contrast | Every plain text colour at WCAG AA (4.5:1) or better; `--text`, `--text-2` and `--muted` at AAA (7:1) on every page ground. More contrast than that is not a goal. Fills the scan cannot read (translucent, `rgb()`, theme variables) are listed as recorded exceptions in the test, so a new one cannot slip in unseen. | `contrast.test.ts` |
| Motion | Pulses rest when the tab is hidden, under `prefers-reduced-motion`, and under the Floor's `quiet` and `still` settings. | `styles.css`, `useFloorMotion.ts` |
| Live output | A reader can pause a running log, see how many lines arrived meanwhile, and resume. Bursts of events are batched into one refresh. | `RunLog.tsx`, `live.ts` |

## Focus writing

What agents write for a person to read follows the same aim: something they can act on at a glance. Under the Focus writing preference (Setup, "How should agents write to you?", on by default), every intake, author and pre-check brief carries the section `FOCUS_WRITING` in `services/api/src/brief.ts`:

1. Open with the outcome or the next action.
2. Number steps; one action each, as few as work.
3. End with one next step the person can take in two minutes.
4. Stay on what was asked; a second issue goes last, after "Separately:".
5. Say where things stand.
6. Show what now works, concretely.
7. State errors plainly: where, what, the fix. When the evidence does not show the cause, say so and name the check that would.
8. Keep a visible list to five, most important first, the rest grouped; grouping never drops an item.
9. Give time only in real units, from something measured.
10. No preamble, recap or sign-off.
11. Anything to copy goes in its own code block, which the screen gives a Copy button.
12. A choice leads with the recommendation, then 2 to 4 options with one line of trade-off each.

Before finishing, the agent cuts announcing openers, recaps, asides, empty hedges and figures of speech, then checks that the first and last line alone say what happened and what to do next.

It shapes prose only. Nothing the work needs is dropped, and each role's required files and sections stay as they are. Standard leaves each agent's own style. The rules are adapted from [i-have-adhd](https://github.com/ayghri/i-have-adhd) by Ayoub Ghriss (MIT; see `THIRD_PARTY_NOTICES.md`). People working on this repository, and the agents they run, write replies, PR descriptions and run summaries the same way.

## The board card

A full card shows the title, what happens next, the one action, then a quiet facts row: the branch, the worktree folder and the check result ("Checks passed", "Checks failed, 2 findings"). When the board is not live the row reads "Last known:" so old facts are not taken for current ones. The row does not show a diff summary or a cost, because the board's reads do not carry either (token counts exist per run elsewhere, but not in what the board loads). `seven-jobs.test.tsx` loads seven jobs in seven states and checks that each can be triaged from the board alone. `board-keyboard.test.tsx` runs the same board from the keyboard: Tab order, names on every control, the drawer's focus trap and return, and the `?` list. It also runs axe on the board, the drawer and the list, and finds nothing.

## Not decided here

- **Light mode.** The brand palette is charcoal with Cherenkov blue, and `floor.css` carries many fixed colours. A light theme that follows the room rather than the clock is a design decision, not a token swap.
- **User text-size setting.** Sizes are in px. Moving to rem, so browser text size applies, touches every rule and every scene.
- **Scene label size.** Station and figure codes in the scenes are still small. The list view is the full-size reading surface for the same data.
