# Risk: coherent flight-recorder verification (#567)

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | A reader mistakes a live partial write for stable log damage. | Shared/exclusive OS lock on the same regular log file through reading the anchor or committing a new anchor. | Healthy live chain reported as truncated. |
| R-02 | An actual truncated or altered record is accepted. | Preserve every existing byte, hash, sequence, anchor and newline check; fail closed if lock/open fails. | Stable damage verifies. |
| R-03 | A recorder opened before a later append uses a stale cached head. | Detect stale file identity/size/anchor under exclusive lock; refuse without writing. | Stale writer appends to the changed log. |
| R-04 | Locking stalls or platform support differs. | Release on every path; native platform qualification before release. | Deadlock, leaked lock or unsupported native target. |

| R-05 | Purge can remove a path needed for the active log and head. | Check the verified head against the recorder cache and exclude the log, head and their containing directories from purge targets. | Purge proceeds with a stale head or overlapping target. |

## Selected mode

- **Mode:** Standard
- Basis: audit-integrity path `daemon/internal/governance/`; reversible, no spec/wire or approval-authority change.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Concurrent verification sees a complete chain while appends are active; stable malformed/truncated/altered logs remain rejected; stale writers fail without writing. Native platform qualification and independent review are outstanding until evidenced.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
