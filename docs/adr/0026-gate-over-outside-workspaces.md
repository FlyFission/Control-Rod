# ADR 0026: Control Rod is the gate and record layer over outside agent workspaces

- Status: Accepted 2026-12-08 by the owner's recorded yes in the `Signature` table of `.nuclear/changes/adr-gate-over-outside-workspaces/ship.md` (`0025-sole-maintainer-sign-off`, `docs/collaboration.md`).
- Date: 2026-12-07
- Direction changed by: ADR 0028 (proposed 2027-01-01), which makes Control Rod the place people work all day and keeps this gate and record.
- Relates to: ADR 0019 (own workbench, clean room), ADR 0023 (role casting), ADR 0024 (council first). Issue #128.

## Context

Tools that run several coding agents side by side are many, and the field is folding into the agent vendors' own apps. The program gap analysis lists them in its section 2 (`docs/superpowers/specs/2026-11-08-program-gap-analysis.md`): issue boards where agents are teammates, desktop "offices", worktree-per-card workspaces such as Claude Squad and Paradev, and the trackers' own agent features. It says what the field has settled on: local use, the CLI logins people already have, a worktree per card, a diff reviewed in the browser and a human gate before work lands. It also names the owner's attention as the single point of failure.

What those tools leave open are three questions: who checked this, who signed it, and what left the machine. Control Rod is meant to answer them: a checker that never sees the author's transcript, a passkey signature over the exact revision, and a sealed record. Checking the record offline shows it is whole, and a key you already trust shows whose seal it is. The first two questions are answered for work Control Rod runs; the third waits on #129. Launching and watching agents is the commodity layer. It is where the others compete and where maintainer time would go.

## Options

**A. Gate and record layer over outside workspaces (recommended).** People launch and watch agents in whatever workspace they like. Work from any of them enters Control Rod for the independent check and the owner's signature, and does not count until it has both. Control Rod keeps its own board for intake, review and records.
- Costs: Control Rod sees less of how outside work was made. What it records about that work is what the person declares plus what it can check itself: the diff, the criteria and the checker's verdict. For outside work Control Rod cannot answer "what left the machine", because it did not run or confine that work. It needs a way in for outside work (#132).
- Gives up: being the place people live all day, and head-to-head feature parity with the workspaces.

**B. Full workspace.** Control Rod also owns worktrees, terminals and live sessions for every task and competes head to head.
- Costs: a large commodity surface (live terminals, steering, session recovery, many agent CLIs) kept current against vendors who ship weekly, by one maintainer.
- Gives: Control Rod can vouch only for runs it launched and confined, so all three questions can be answered for every task.
- Gives up: the maintainer time that the checker, the signature and the records need.

**C. Hybrid.** Option A for general work, plus a tightly confined lane inside Control Rod for client and restricted data, where Control Rod launches and confines the runs itself.
- Costs: both paths to build and explain, and the confined lane has to hold up to its name.
- Gives up: simplicity of the story. It gives the lane where Control Rod can say what left the machine, because it ran the work.

## Decision

Recommended: **A.** Control Rod is the gate and the record. It does not try to replace the workspaces people already use.

**C is recorded as a possible later addition** for client and restricted-data lanes. This ADR does not decide it. Much of what C needs already exists (see "What this does not change today"), and #129 is the work that would show whether a confined lane can say truthfully what left the machine.

**Fit with ADR 0024.** This ADR was compared with decisions 1 to 7 and the Alternatives of ADR 0024. ADR 0024 decision 1 calls the table the product, and its Alternatives reject leading with the blind checker alone as the whole pitch. Option A moves the emphasis: launching and watching agents becomes one of two ways in, and the gate and the record become the identity. Seating agents at a table inside Control Rod and accepting work from an outside workspace both end in the same board, the same check and the same signature. No decision of 0024 is contradicted. Two points are for the owner. The first is the emphasis above. The second is narrower: 0024's consequences call for a spike on live terminals over an existing terminal runtime, and decision 3 gives each task a window. Under A a live-terminal layer is not something Control Rod competes on. The spike can still report, and whether it leads to a terminal layer is a separate decision that A makes less likely.

**Which sign-off outside work needs.** The owner settles this with this decision. Issue #132 says outside work goes through "the same independent check and passkey sign-off as a package Control Rod ran itself", which does not say whether the project's check-in settings apply (ADR 0024 decision 7; the Light preset accepts a checker pass without the passkey, `README.md`). Two readings: (1) outside work always needs the owner's passkey; (2) outside work follows the project's check-in settings like any other work. This ADR recommends (2). It keeps one rule for all work, and a person who chose Light for their own runs has already said how much they want to be asked; stops that cannot be turned off (such as a checker that disagrees with the author) still apply. `docs/boundary.md` is worded to be true under either.

## Consequences

**Control Rod keeps building:** intake of work (its own and, with #132, outside work), the independent blind check, the sign-off the project's settings require, the sealed records and offline verification, and its own board for those.

**It stops competing on:** live terminals, steering a running agent, session management and worktree tooling as products in themselves. Those stay as far as Control Rod's own runs need them.

**Follow-on work, each tracked by number:**
- #132: bring work from outside workspaces in for independent check and sign-off. Not built at HEAD.
- #131: built (PR #271) for work published through the board, as the `control-rod/sign-off` status; outside work needs #132.
- #129: record what left the machine for every run, by data lane.
- #130: a client-ready acceptance receipt.
- #133: no third-party network requests from the web app by default.

**What this does not change today.** Control Rod still launches and confines its own runs through its daemon. The daemon starts each agent CLI only after checking the run's sandbox policy, and refuses to start one unsandboxed (`docs/daemon.md`, "Sandbox"; ADR 0021; `daemon/internal/runner/daemon.go`, `execute`). Author runs get an outbound-host filter by default (`docs/daemon.md`, "Egress filter"). It is not yet recorded per run, and programs that ignore the proxy are not seen (#129). `controlrod check` runs the blind checker on any branch or diff (`docs/quickstart-check.md`), but its result carries no passkey acceptance and no inclusion proof (`packages/check-action/README.md`). The `control-rod/sign-off` status covers work that went through Control Rod's board and was published after acceptance (`docs/getting-started.md`, "Make Control Rod a required check"; `services/api/src/sign-off-status.ts`). Nothing in this ADR is built by being accepted.

## Relation to ADR 0019

ADR 0019 is Proposed. It decides that Control Rod builds its own workbench from clean-room pattern notes and does not fork, embed or link Kandev. Option A narrows what that workbench must be: the gate and record layer plus the board, not a competing workspace. ADR 0019 rejected a separate program over Kandev's API partly because "Our gates would sit outside the place agents actually run, custody of runs and traces would live in Kandev". For outside work, option A accepts that trade. Work from an AGPL workspace comes in only as a git diff, which fits 0019's Decision: "Control Rod does not call it, read its data, share its folders, or depend on it in any build or runtime path." ADR 0019 still governs how pattern notes are written (readers and builders kept apart, the wording check, provenance headers). This ADR does not edit it.

## Relation to issue #126

Issue #126 asks whether Control Rod is a visual session manager or an autonomous delegating coordinator. That is decided one layer down. Whichever it becomes, it sits on top of outside workspaces under A, and keeps independent checking and human sign-off. If #126 chooses a visual multi-session manager, that is itself close to a workspace and would need weighing against this ADR.

## Licence note

Tools under the Elastic License 2.0, AGPL or GPL are idea donors only. Nothing is copied from them, as AGENTS rule 4 says. `docs/patterns/workbench-donors.md` lists the donors and their licences, and ADR 0019 sets the clean-room rule. This ADR adds no donor and no dependency.

## What would change this decision

- The outside workspaces add their own independent check and a record people accept in place of ours. Option A would then have little left to offer.
- Work from outside workspaces cannot be brought in with a check that means something, for example because the diff alone is not enough to check it. Then #132 fails and C, or B, gets another look.
- Clients or restricted-data work need Control Rod to run the work itself. Then C moves from "possible later" to a decision.
- The owner decides Control Rod should be the place people work all day. Then B comes back, and ADR 0024's terminal spike carries more weight.
