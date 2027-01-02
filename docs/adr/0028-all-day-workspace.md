# ADR 0028: Control Rod is the place the work happens, on any model

- Status: Proposed 2027-01-01. The direction is the owner's choice of 2027-01-01 (`.nuclear/changes/local-model-seat/basis.md`, D1). Accepted when the owner's yes is in the `Signature` table of that record's `ship.md`.
- Date: 2027-01-01
- Supersedes: the emphasis of ADR 0026 (option A over option B). Keeps its gate, its record and its way in for outside work.
- Relates to: ADR 0021 (sandboxes), ADR 0024 (council first).

## Context
ADR 0026 made Control Rod the gate and record over workspaces people already use, and named what would reopen it: "The owner decides Control Rod should be the place people work all day." The owner has decided that.

Running many agents at once has made attention the scarce thing. Each thought needs its own thread, each thread needs to be easy to find again by project, repository, agent and computer, and someone has to say what needs a person now. Open models on people's own computers have also become good enough to write real work, at no usage limit and with nothing leaving the building.

## Decision
Control Rod is where a person works all day, and the independent check and the signature stay its core.

1. **One thread per thought, one sidebar for all of them.** Filters by project, repository, agent, computer and state are kept by the server, so they follow the person.
2. **Any model can do the work.** Hosted and local models take cards in the same way, inside the same fence, and reach only what their run needs.
3. **The gate does not move.** Work counts only after a check by another vendor's model and the sign-off the project asks for, wherever it was written. A local model may write. It is never the check that counts.
4. **Several computers, one place.** A person's own computers join by pairing, each with its own identity, and a run records where it ran.
5. **Outside work stays welcome**, through the same check and signature (ADR 0026, issue #132).

## Conditions
- Every feature for watching and steering agents keeps the check and the signature working as they do now. Tests on the fences and the kernel show it.
- Local work finishes a real issue with the internet off. The first record is `.nuclear/changes/local-model-seat/`.
- A new way to reach a computer or a model server gets its own change record first.

## Alternatives considered
- **Keep ADR 0026 as written.** Less to maintain, and the person still has to follow every agent across several other apps.
- **Workspace without the gate.** Quicker to build, and it gives up the reason to trust the result.

## Consequences
- Threads, filters, session history and live views are now product work, not only support for runs. They need upkeep as agent programs change.
- Computers, model servers and saved views become things the server knows about, which means contract changes in `spec/`.
- People with a capable computer can keep working through a usage limit or an outage.

## Evidence
- The owner's choice: `.nuclear/changes/local-model-seat/basis.md`, D1.
- Local models in the fence: `.nuclear/changes/local-model-seat/verification.md`.
