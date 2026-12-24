# Risk: See the change before accepting it

- Accepting from the board takes one more press than before. That is the point: the press on the card used to sign without the change being on screen. Work accepted by policy is untouched.
- An open Outputs row makes the calm drawer (`calm-drawer`) longer for work that is ready to accept. Mitigation: it sits below the sign-off, every other row stays folded, and cards in any other state open as before.
- Someone could look for the columns on the first screen. Mitigation: they return with the first card, or at once with "Hide guide".
- The server still decides every signature over the digest the page read. No route, rule or signing path changes.
- No trust surface is touched.

## Selected mode

- **Mode:** Standard
- Basis: a web change to where a person accepts work, reversible by revert, no trust surface.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On the board, a card that is ready to accept says "Review and accept" and pressing it opens the card on its outputs, with Accept in the same drawer; nothing is signed by that press. The first screen, before any card exists, shows the task line, agent state and guide only, and the C key still opens a new card there. The full board returns with the first card or when the guide is hidden, and a hidden guide stays hidden after a reload. Web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
