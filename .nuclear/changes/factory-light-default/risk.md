# Risk: Press-made software projects follow the Light default while passkeys are off

- **More happens without a person.** Routine cards in press-made software projects now release and accept on their own. Bounded exactly like any signed policy: governingPolicy still applies routinePackage (no Nuclear-grade, no safety or material grade, only public and internal lanes), SCRAM still holds, accept-with-findings is never automatic, send-back and reject still need a person, and the cross-vendor pre-check still has to pass before accept.
- **Whose authority.** The signer is the person whose press created the project (its project.created event); requireAuthority checks that person's qualification for each decision, as for a signed policy. A project with no human creator on record gets no default.
- **Records.** Each decision under it carries a policy reference whose subject reads "factory default: Light, adopted by pressing Create project while passkeys are off", with an empty assertion, so the record never pretends a passkey signed it.
- **Turning passkeys on ends it at once** (policySignerValid), and any signed project policy or organization default takes precedence.
- **Practice project excluded**: it walks a person through each press on purpose.
- **Pressed policies (Stop for me).** While passkeys are off, a press can now set a project's steps, which used to need a passkey. Same bounds as above: routinePackage still limits what auto covers, and the policy is recorded with pressed: true and an empty assertion, never as passkey-signed. Turning passkeys on voids it (policySignerValid), so a later passkey setup cannot inherit press-made settings.
- **Trust surface:** signing policy and decisions (AGENTS.md rule 1). Needs the owner's recorded yes.

## Selected mode

- **Mode:** Standard
- Basis: no data written, the default is computed on read; reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

While passkeys are off, a software project with no signed policy and no signed organization default follows the factory Light default, adopted by the person whose press created it: routine cards release and accept on their own, each decision records the factory basis. Nuclear-grade, high-consequence, non-routine lanes and the practice project still wait. Turning passkeys on, or signing a policy, ends it. A press on a column's Stop for me switch makes cards stop there (or pass) from the next decision on, and turning passkeys on voids pressed policies. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
