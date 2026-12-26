# Risk: egress record for checker runs

- Trust surfaces: `daemon/internal/runner/` (checker runs get the egress filter and send a record; the Grok and OpenCode bridges use the run's filter), `spec/` (the record's `role` also takes `pre-check`), `tests/redteam/` (one case added, one title widened). Each needs the owner's recorded yes. See [ship](ship.md).

| ID | Risk | Control |
|---|---|---|
| R-01 | The filter weakens a checker's admission, which refuses every proxy variable. | The filter is wired after admission and after the mount. Admission is unchanged, and a test pins that it still refuses a proxy variable. |
| R-02 | The record is read as proof of where a check connected. | The attestation label stays `endpoint not enforced`. The docs, the screen and the verifier keep the coverage sentence. |
| R-03 | A check fails that would have passed. | It fails with the reason in its error, and gives no verdict: when the record cannot be delivered, or when a host the CLI needs is not on the list. The list is the one author runs already use. |
| R-04 | A restricted check reaches a host. | Empty list, and no start when the filter is off or cannot start. A program that ignores the proxy is still not seen (RT-037). |
| R-05 | The bridge hand-over widens what Grok or OpenCode reaches. | The bridge accepts only a `127.0.0.1` port and stops on anything else. The variable is set by the daemon only and is not passed to the bridge's program or its commands. |

- Superseded: R-01 of [daemon-egress-filter-wiring](../daemon-egress-filter-wiring/risk.md) kept checker runs away from the filter. Issue #129 asks for the opposite. The test that pinned the old rule is replaced.
- Not changed: checker admission, the checker mount, the attestation statement, how work is approved or signed, and the kernel.

## Selected mode

- **Mode:** Standard
- Basis: one more run role on an existing record and event kind, reversible by revert; no migration.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). The author half: [egress-record](../egress-record/ship.md).

## Exit criteria

A checker run that started a process goes through the daemon's egress filter and sends one record before its completion; a check whose record is not delivered gives no verdict; on the restricted lane every connection through the filter is refused, and the check does not start without the filter; Grok and OpenCode runs use the run's filter through their bridge; the API chains a checker's record and refuses one from any other role; the export carries it and the offline verifier checks it; the drawer and case page show it; the docs and the red-team catalogue say only what the tests pin. The owner's recorded yes covers each trust surface before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
