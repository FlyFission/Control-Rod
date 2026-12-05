# Risk: Close things out: one way to close, Close card, archive and restore projects

- R-01: Rename strands cards that name the project by its old name. Mitigated: new cards name the project by its ID, and a rename is refused, with the count, while any older card names the project by its name.
- R-02: Restore brings back a project whose cards changed meanwhile. Mitigated: archive is refused while any card awaits a check or sign-off, and cards are untouched by archive.
- R-03: Close card is pressed by mistake. Mitigated: it is the same signed `reject` decision as before, behind Other choices, and the card stays openable under Closed cards.
- Trust surface: `spec/` (additive, no breaking change). Needs the sole maintainer's recorded yes naming this pull request and `spec/`.

## Selected mode

- **Mode:** Standard
- Basis: additive API and UI; no kernel, policy, sign-in or signing change, and a revert undoes it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every drop-down closes on an outside click, Esc, Tab out and page change (`apps/web/src/lib/popover.test.tsx`). A closed card leaves the board and is listed under Closed cards; a project can be renamed, archived, undone and restored from the rail (`apps/web/src/components/rail-projects.test.tsx`, `services/api/test/admin.test.ts`, live `close-out.spec.ts` and `projects-close-out.spec.ts`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
