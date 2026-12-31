# Verification for D-10 merge controls

All times are UTC on 2026-12-31. These observations and simulations support review only.

| Evidence ID | Status | Claim and limit | Artifact |
|---|---|---|---|
| E-01 | pass | The twelve proposed contexts match observed jobs and app identity. The sample includes a failure. | [Head observations](#head-observations) |
| E-02 | pass | Reviewed configuration fields matched across both reads. No required checks in the observed main rules. | [Sanitized baseline](evidence/baseline.json) |
| E-03 | pass | Local comparisons rejected unsafe transitions and restored saved values. | [Offline rehearsal](#offline-rehearsal) |

## Head observations

**Historical capture, 01:40:28 to 01:41:10.** The [workflow at main](https://github.com/FlyFission/Control-Rod/blob/4f3cb0d953510555c339bac0a7b38158eeb1429d/.github/workflows/ci.yml) runs on unfiltered pull requests, pushes to main and manual dispatch. Its twelve unconditional job IDs matched the [proposed contexts](plan.md#expected-stages) exactly in Actions jobs and check runs from `github-actions` (app ID 15368). [Main](https://github.com/FlyFission/Control-Rod/actions/runs/52785127700), [docs only](https://github.com/FlyFission/Control-Rod/actions/runs/50970618209) and 23 of 24 open heads passed all twelve, including [Dependabot](https://github.com/FlyFission/Control-Rod/actions/runs/52371034357). No legacy statuses on these heads. All 24 test merge SHAs returned zero check runs. Of 17 targeting main, 16 were drafts. Seven more drafts targeted other branches.

**Refresh, 02:33:28 to 02:33:37.** The list of 26 open heads matched at both ends of the read. All twelve app-bound contexts appeared once per head. Eighteen of 19 targeting main and all seven stacked drafts passed the set. The [record draft run](https://github.com/FlyFission/Control-Rod/actions/runs/52880681733) covered only the earlier revision `bac3a239`. This refresh checked head check runs only, without repeating the historical merge SHA and legacy status survey.

In both samples the sole failure in the set was [go](https://github.com/FlyFission/Control-Rod/actions/runs/52871374451/job/163677388863) on [draft #637](https://github.com/FlyFission/Control-Rod/pull/637) at `c0f1810604a162a9abe0195c339fd1d1da7fc281`.

**Projection.** That failure would miss the proposed CI requirement. Draft status already prevents merge. The main rule would first apply to stacked drafts on retargeting to main. Repository merge flags would affect every base immediately. Exclude path-filtered autonomy, platforms, desktop installers, readme shots and Pages. No observation here proves live enforcement.

## Repeat the comparison

The [baseline](evidence/baseline.json) is a field projection from the historical reads checked against the refresh. Its SHA-256 is `96e06e3b6ac41c317b441fecea55521770c451db9cc4ae7c7326f6a39c86cdc7`. Use authenticated GETs relative to `/repos/FlyFission/Control-Rod`, following every page. Compare parsed values including empty arrays, false values and nested parameters. Object key order is immaterial. Require complete visibility. Stop on missing data, unexpected controls or discrepancies.

1. Compare the repository root fields listed in the baseline and `/branches/main` commit SHA. Read `/rulesets?includes_parents=true` and each rule detail at `/rulesets/{id}`. The listing contained only [repository rule 25645703](https://github.com/FlyFission/Control-Rod/rules/25645703), no parent entries. Compare its six writable fields exactly. Track update times separately to detect competing changes.
2. Compare `/rules/branches/main` source type, repository and ID on each entry. Removing only those three source fields yielded exactly the stored rules array. Compare `/branches/main/protection` separately. Its observed 404 and message refer only to classic protection. Never treat an access error as proof of absence. Repeat effective and classic checks for every affected branch from `/branches` before implementation. Other branches were not exhaustively checked here.
3. Compare `/actions/permissions`, `/actions/workflows/ci.yml` and the SHA-256 of workflow bytes at the observed main commit. Review triggers, job dependencies, conditions, names and other workflows for collisions. Compare `/actions/runs/{run_id}/jobs` with `/commits/{sha}/check-runs` by name, app, source run, revision and conclusion. Inspect `/commits/{sha}/status` for legacy collisions. Check the latest head and available test merge SHA, including bots, docs and stacks.
4. Compare open bases, revisions and draft state from `/pulls?state=open` before and after collection. For a compact fingerprint, sort rows `[number,head.sha,base.ref,draft]` by numeric number and hash the UTF-8 JSON array with compact separators, ASCII escapes and no trailing newline. SHA-256 for 24 heads was `99e029c87f1528b26dae798d4a05d9662aaeea3301cf1f9c11f94c92f064b8a0`. For 26 it was `1a72116bd9e9f71f3bceef109f8dff9adbff183d3afc0cccf0c1d15c43863eff`. Reassess changed heads. A digest detects drift without retaining branch names here.

## Offline rehearsal

In memory, copy A from the baseline, expand the effective rules and construct B and C from the [two deltas](plan.md#expected-stages). Require equality of fresh, saved and expected state plus squash eligibility. Compare nested values after each mutation. Results below are local self-checks, with no server calls or simulation of GitHub propagation.

| Input | Observed result |
|---|---|
| Remove a state field, disable squash or remove it from effective allowed methods at A, B or C | Guard refused the operation. |
| Change Code Owner review concurrently in either direction | Comparison failed and recovery held. |
| Timeout with unsettled outcome or unattributed change | Held even with matching values. Settled unchanged state needed no undo. An attributable exact after state required verification. |
| Only one repository flag changes, or stored and effective rules disagree | Held on partial state in both directions. |
| Only B succeeds, or both steps succeed | Restoring B to A and C to B to A recovered exact saved controls. A separate fixture with a different prior flag restored that value too. |

## Evidence custody and coupling

| Evidence ID | Claim ID | Decisive? | Artifact / raw result | Change actor | Generated by | Selected by | Transformed / summarized by | Executed / captured by | Retained by | Presented by | Verified / witnessed by |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E-01 | T-01 | yes | Linked GitHub jobs and head observations above | Codex | GitHub Actions and REST | Codex | Codex | Codex via gh | GitHub runs and tracked summary | Codex | Self-check |
| E-02 | T-02 | yes | evidence/baseline.json | Codex | GitHub REST | Codex | Codex field projection | Codex via gh | Git record | Codex | Self-check |
| E-03 | T-03 | yes | Offline rehearsal table above | Codex | Local Python comparisons | Codex | Codex | Codex | Git record | Codex | Self-check |

| Evidence ID | Actor | Context | Mechanism | Authority | Resource | Classification | Admissibility / residual-risk disposition |
|---|---|---|---|---|---|---|---|
| E-01 | coupled: same author | coupled: same task | coupled: author compared results | separated: owner decides | coupled: same workspace | self-check | Sample only. [Hold](ship.md). |
| E-02 | coupled: same author | coupled: same task | coupled: author projected fields | separated: owner decides | coupled: same workspace | self-check | Snapshot only. [Hold](ship.md). |
| E-03 | coupled: same author | coupled: same task | coupled: author modeled transitions | separated: owner decides | coupled: same workspace | self-check | Offline only. [Hold](ship.md). |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Apply the separate review, implementation and release gates in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
