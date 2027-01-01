# Risk: gaps left in the egress record

- Trust surface: `daemon/internal/runner/` (one added rule in `daemon.go`, and its tests). It needs the owner's recorded yes. See [ship](ship.md).

| ID | Risk | Control |
|---|---|---|
| R-01 | "Not recorded" is read as "nothing left". | Every such line ends by saying it does not show that. Tests refuse a zero count or "no host" in those lines. |
| R-02 | A run on the restricted lane fails that would have passed. | That is the intent. It applies to that lane only, and a test pins that a run that tried nothing still passes. The error says how many connections were refused. |
| R-05 | A program that calls `127.0.0.1` is refused too, because the daemon removes `NO_PROXY`, and the run fails though nothing would have left. | Not controlled here. That lane admits only the test and practice runtimes today. It is stated in the question to the owner. |
| R-03 | The receipt is handed over before the records were read. | Download and Print are off until every read has ended. A read that failed is said on the receipt. |
| R-04 | The receipt is read as covering every revision. | It says which revision it covers. |

- Not changed: the record and its contract, what the filter allows, checker admission, the signed attestation (`endpoint not enforced`), how work is approved or signed, and the kernel.

## Selected mode

- **Mode:** Standard
- Basis: one added failure rule on an existing record; the rest is wording and display. Reversible by revert; no migration.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Before this: [author runs](../egress-record/ship.md), [checker runs](../egress-record-checker/ship.md).

## Exit criteria

`cr verify` prints a line for every run in a bundle that started, and says "not recorded" for one with no record or with the filter off, never a count of zero; the acceptance receipt says what left the machine from the runs' records and how many runs have none; a run on the restricted lane that tried to connect out fails and a check gives no verdict. Go, API and web tests pin each. The owner's recorded yes covers `daemon/internal/runner/` before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
