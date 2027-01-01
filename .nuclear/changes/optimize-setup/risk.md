# Risk assessment

## Selected mode

- **Mode:** Standard
- Basis: a new user-directed destination for private questions, with no agent dispatch or approval authority.

| Failure | Control |
|---|---|
| A peer changes or goes away | Bind device identity and TLS, refuse substitution and never retry elsewhere. |
| A guest changes the installation | Require a signed-in owner before discovery, configuration and use. |
| An estimate is mistaken for speed | Separate sizing from measured results and report unavailable metrics. |
| An old conversation travels to a new device | Keep private requests explicit, exclude unrelated history and never forward tools or files. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An owner can complete setup without a terminal. A different user, an unselected or changed peer, or a failed check cannot silently redirect the question. Confirm the protected diff before release.

## Source-lineage note

Control Rod #659 and the repository collaboration rules. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
