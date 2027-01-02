# Boundary

Control Rod supplies discipline and records. It does not supply quality status.

- It is not a quality assurance program, a certification, or a regulator-accepted assurance product.
- It does not create NQA-1 records by itself. A customer's QA program decides whether Control Rod's records serve as quality records, and under what controls.
- It does not issue deliverables for construction. A licensed person issues IFC through the customer's document control.
- It does not decide data classification or export control. It enforces handling once a person sets a data lane.
- It is built for unclassified work. The `restricted` lane narrows where unclassified data may go; classified work belongs on systems your security office authorizes.
- Nothing in the product or its documentation claims compliance with a standard until an assessment of a specific deployment says so.

Work done in an outside agent workspace does not count in Control Rod until it has passed Control Rod's check and been accepted the way the project's settings require ([ADR 0026](adr/0026-gate-over-outside-workspaces.md), kept by [ADR 0028](adr/0028-all-day-workspace.md)). Today the supported ways to use Control Rod on such work are limited. [`controlrod check`](quickstart-check.md) runs the blind checker on any branch or diff, but its result carries no passkey acceptance and no inclusion proof ([check action](../packages/check-action/README.md)). The `control-rod/sign-off` pull request status covers only work that went through Control Rod's own board ([getting started](getting-started.md#make-control-rod-a-required-check)). Bringing outside work in for a check and a signature is not built yet (#132).

For where Control Rod's controls sit against the quality standards you may work under, and what is missing, see [qa-standards.md](qa-standards.md).
