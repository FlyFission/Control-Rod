# ADR 0024: Council first, simple by default

- Status: Accepted on 2026-11-23. The owner chose these decisions in his project thread on 2026-11-22 and 2026-11-23 (owner decisions table in `.nuclear/changes/council-first-direction/basis.md`), and his recorded yes on pull request #150 is in that record's `Signature` table, as ADR 0001 and the sole-maintainer sign-off in `docs/collaboration.md` require. The kernel and policy parts of decisions 6 and 7 need their own signed changes.
- Date: 2026-11-23
- Relates to: ADR 0019 (own workbench), ADR 0023 (role casting). Decision 6 amends ADR 0023 decision 2 for author roles only.

## Context

The owner's goal, in his words (2026-11-22): "the easiest way to have a council of agents (AGY, Codex, Claude, Grok, opencode, mistral, etc.) at the table and at various instances with super flexible and dynamic workflows." He also said the product feels too complicated and should feel minimal, with complexity hidden.

Two scripted studies, both under `docs/research/user-demand-2026-11/`, test that goal against what users ask for. Every number below comes from those scripts and their recorded inputs (AGENTS rule 5).

- **Persona model.** 20 archetypes weighted to 100 people, mapped to 14 needs (`personas/`). The top need by score is knowing a result is right before merging: 46 of 100 put it in their top three. The widest need is using the subscriptions people already pay for, with visible limits: 71 of 100 name it at all. Plain language for people who do not live in git is a top-three need for 30. The weights are judgment and are recorded so they can be changed and re-run.
- **Issue demand across 15 related repositories.** 29,938 issues and 64,750 pull requests captured on 2026-11-23 (`repos/`). Of the 60 most-reacted issues, the largest group asks to bring any model or agent to the table, with fallback: 9 issues, 348 reactions, about twice the next group. The next groups are reaching the same agents from anywhere (6 issues, 174 reactions) and making the tool simpler, with an off switch (6 issues, 173 reactions). Each of the 60 got one code, and none was coded as review, diff or verification. In the keyword pass, config and control is a top-three feature-request theme in 8 of 15 repositories, the most of any theme.

We assume, without having measured it, that issue writers lean toward power users; the persona model is modeled, not interviewed. Read both as direction, not as a precise ranking.

## Decision

1. **The table is the product.** Control Rod leads with seating the agents people already use, each in a role, at one table. The README pitch ("Put your coding agents at one table") already says this. Adding a seat stays a file and tests: an adapter kit for any CLI, a local endpoint or a hosted router, named by the user.
2. **The blind checker is a seat, on by default.** It stays the default and stays blind, as today. It is the strongest need in the persona model, but none of the 60 most-reacted captured issue titles was coded as review or verification, so it is not the whole pitch. **Amended 2026-12-23 (change record checker-sees-earlier-findings):** from the second round on, the checker is also given the findings of the last failed check, to look at after its own reading of the whole work. It is still never told how the work was written, and the first check of a revision is unchanged.
3. **Simple by default.** The first screen is a Planner box, the board in three groups (Needs you, Working, Done), and one window per task, with a short checklist and an abridged history that opens to the full transcript. Everything else moves behind Advanced and keeps being recorded. Labels are plain by default; the plant vocabulary becomes a theme.
4. **One usage gauge across subscriptions.** Each seat shows its remaining limit where its CLI reports one and "not reported" where it does not. It never guesses and never suggests buying more. A short spike first finds which CLIs report remaining quota.
5. **Reach the table from anywhere, sooner.** Remote daemons over SSH stay in the plan and move earlier. Phone approvals are no longer "later"; they follow release 1.

6. **Author seats fail over, logged and flagged.** When an author candidate is out of quota, signed out or not installed, the run moves to the next candidate on the casting sheet. Every fall-back is recorded on the run (from, to, and why) and flagged on the card in plain words. By default a card that fell back stops for its person before merge; the person can move that stop (decision 7). Check and refute roles never fail over, so ADR 0023's guard against shopping for a pass is unchanged. This amends ADR 0023 decision 2 ("budget and quota hold the run on that candidate and never move it down the list") for author roles only. **Amended 2026-12-10 (owner's choice, change record checker-switch-on-usage-limit):** a pre-check whose chosen checker's usage limit is used up goes to another ready agent that is not the author's runtime, recorded as a run event and shown on the card. Only that cause switches, and only before a verdict: a check that already failed still needs its signed override.
7. **You choose where you come in.** Each project has check-in points along a card's path, and the person picks which ones stop for them: approving the plan, release, after the author, after the check, before merge, and after a fall-back. A few presets cover most people, from "the plan only" to "every step", and a card can override its project's setting when it is created. Some stops cannot be turned off: SCRAM, a tripped interlock or spend limit, and a checker that disagrees with the author. Today's behaviour (a passkey to release and to accept) is the default preset. A preset that skips acceptance needs a standing acceptance signed at planning, which is a kernel change and needs the owner's signature. **It must stay light for the person:** one question when a project is created ("When should we check with you?") with three answers (at the start, at the start and before merge, at every step), the middle one preselected; the individual check-in points sit behind Advanced; a card's override is one control on the card, not a form; and the setting is shown in plain words on every card it affects. Owner's framing: "allowing the end user to decide where they want to come into the picture... very little, like right at the beginning, or across various parts."

## Consequences

- The plan's release order should put the adapter kit, more runnable seats and the usage-gauge spike ahead of features that none of the 60 most-reacted captured issues was coded as. Review UI and notifications stay table stakes, adopted from proven patterns, not differentiators.
- A spike checks whether live terminals can run on an existing Apache-2.0 terminal runtime (herdr, `docs/patterns/herdr.md`) instead of a terminal layer of our own. ADR 0019 stays in force; the spike reports, and a separate decision follows.
- This ADR is under `docs/adr/`, a CODEOWNERS path, so it needs the owner's recorded yes. It changes no code. Building decisions 6 and 7 will touch kernel decision functions and policies, so those changes carry the owner's signature.
- Decision 7 replaces the earlier tier proposals (Guided, Delegated, Autonomous, and the plan's Reactivity dial) with check-in points the person chooses. The dial can remain as the presets' name in the plant theme.

## Alternatives considered

- **Lead with the blind checker alone.** Rejected as the whole pitch: it is the top persona need, but none of the 60 most-reacted captured issues was coded as review or verification.
- **Match competitors feature for feature.** Rejected: among the same 60 coded issues, "simpler, out of the way, an off switch" is one of the largest groups (6 issues, 173 reactions).
- **Fail over every role.** Rejected: a checker that moves down the list on failure invites shopping for a pass (ADR 0023).
- **Fixed autonomy tiers.** Rejected for decision 7: a few named tiers decide for the person where they come in; check-in points let them choose.
