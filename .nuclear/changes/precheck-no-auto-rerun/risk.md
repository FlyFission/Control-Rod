# Risk: an inconclusive pre-check waits for the person

- **Mode:** Standard
- Execution owner: Claude Code under the coordinator's brief of 2026-12-08.
- Decision owner: Ben Huffer. This touches how a check leads to a decision, and what an agent may run on its own.
- Scope: `services/api/src/work.ts`, `change-files.ts`, `repo-publish.ts`; `apps/web/src/lib/board.ts`, `next.ts`, `features/board/useBoardData.ts`; `packs/general/roles`; `packs/software`; tests; this record. No signed path.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | A card whose checker keeps coming back inconclusive stops without a way forward. | The card reads "Needs your decision"; accept with findings, return, reject and a new check stay open. Tests cover each. | An inconclusive card with no allowed action. |
| R-02 | The wider command list lets an agent do something it could not before. | The command sandbox still confines reads, writes and network; the same agent can already run `node`, `python3` and `cargo`. No shell, env, network tool or app opener is added. A test pins that none of them is on the list. | Any of those on the list. |
| R-03 | A later inconclusive check hides an earlier pass in the inbox. | The inbox query orders a decisive verdict of the round before an inconclusive one. | A passed card with no accept item. |
| R-04 | The checker is told to report "not checkable here" and passes work it should have failed. | The note is lowest severity and must say what was missing; the owner still reads it before accepting. Not tested against a live checker. | A pass that names a not-checkable note on a criterion the deliverables could have shown. |

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert; no migration; no spec or kernel change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-07 are met: an inconclusive check queues no author run and the card says it waits on the person; a fail still goes back to the author; an empty patch is nothing to publish; intake, the checker and the author are told what each can do; a run that is not handed out says why in the log.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
