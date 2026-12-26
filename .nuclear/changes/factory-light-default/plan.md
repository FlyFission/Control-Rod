# Plan: Press-made software projects follow the Light default while passkeys are off

1. signing-policy.ts: factoryPolicy (passkeys off, software mode, not practice, creator on record); policyForProject falls back to it after the project's own and the organization's default; policySignerValid replaces the credential check for it in policyReleasesNow, effectiveSigning and decideTx.
2. EffectiveSigning gains source "factory" (spec, generated types); the signing settings card says routine cards here start and finish on their own.
3. Tests: test/factory-light.test.ts; the whole API suite.
4. "Stop for me" (issue 394): while passkeys are off, project.set-signing-policy accepts a press and stores the policy marked pressed (empty assertion). policyOf accepts it; policySignerValid treats pressed like factory, valid only while passkeys are off. The board shows a "Stop for me" switch atop Ready (release) and Needs signature (accept); each press saves the project's steps with that one step set to click or auto. Nuclear-grade boards show no switch.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

While passkeys are off, a software project with no signed policy and no signed organization default follows the factory Light default, adopted by the person whose press created it: routine cards release and accept on their own, each decision records the factory basis. Nuclear-grade, high-consequence, non-routine lanes and the practice project still wait. Turning passkeys on, or signing a policy, ends it. A press on a column's Stop for me switch makes cards stop there (or pass) from the next decision on, and turning passkeys on voids pressed policies. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
