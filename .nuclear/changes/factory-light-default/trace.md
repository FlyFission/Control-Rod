# Trace: Press-made software projects follow the Light default while passkeys are off

| Need | Code | Test |
| --- | --- | --- |
| Press-made software project follows Light | services/api/src/signing-policy.ts factoryPolicy, policyForProject, effectiveSigning | factory-light "a software project made with one press follows Light" |
| Routine card released on its own, factory basis recorded | work.ts autoDecide, decideTx (policySignerValid) | factory-light "releases a routine card on its own" |
| Nuclear-grade still waits | signing-policy.ts governingPolicy/routinePackage | factory-light "leaves Nuclear-grade work for a person" |
| Passkeys on ends it | policySignerValid, factoryPolicy | factory-light "ends the moment passkeys are turned on" |
| Practice loop unchanged | factoryPolicy | practice-no-passkey.test.ts |
| Stop for me holds a card | admin.ts project.set-signing-policy (pressed), policyOf | factory-light "a press stops new cards before the author starts, and another press lets them run again" |
| Stop for me off releases | same | same test |
| Passkeys on voids pressed | policySignerValid | factory-light "a pressed choice stops counting once passkeys are on" |
| Board switch saves one step | apps/web StopForMe.tsx, BoardView.tsx | stop-for-me.test.tsx |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

While passkeys are off, a software project with no signed policy and no signed organization default follows the factory Light default, adopted by the person whose press created it: routine cards release and accept on their own, each decision records the factory basis. Nuclear-grade, high-consequence, non-routine lanes and the practice project still wait. Turning passkeys on, or signing a policy, ends it. A press on a column's Stop for me switch makes cards stop there (or pass) from the next decision on, and turning passkeys on voids pressed policies. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
