# Verification for D-10 merge controls

Capture times below are UTC on 2026-12-31. These observations and simulations support review only.

| Evidence ID | Status | Claim and limit | Artifact |
|---|---|---|---|
| E-01 | pass | The twelve proposed contexts match observed jobs and app identity. The sample includes a failure. | [Head observations](#head-observations) |
| E-02 | pass | Reviewed configuration fields matched in the historical capture and first refresh. No required checks in the observed main rules. | [Sanitized baseline](evidence/baseline.json) |
| E-03 | pass | Local comparisons rejected unsafe transitions and restored saved values. | [Offline rehearsal](#offline-rehearsal) |
| E-04 | pass | All observed bases retained squash in the model. Request fields matched the pinned contract. | [Branch and schema comparison](#branch-and-schema-comparison) |

## Head observations

**Historical capture, 01:40:28 to 01:41:10.** The [workflow at main](https://github.com/FlyFission/Control-Rod/blob/4f3cb0d953510555c339bac0a7b38158eeb1429d/.github/workflows/ci.yml) runs on unfiltered pull requests, pushes to main and manual dispatch. Its twelve unconditional job IDs matched the [proposed contexts](plan.md#expected-stages) exactly in Actions jobs and check runs from `github-actions` (app ID 15368). [Main](https://github.com/FlyFission/Control-Rod/actions/runs/52785127700), [docs only](https://github.com/FlyFission/Control-Rod/actions/runs/50970618209) and 23 of 24 open heads passed all twelve, including [Dependabot](https://github.com/FlyFission/Control-Rod/actions/runs/52371034357). No legacy statuses on these heads. All 24 test merge SHAs returned zero check runs. Of 17 targeting main, 16 were drafts. Seven more drafts targeted other branches.

**Refresh, 02:33:28 to 02:33:37.** The list of 26 open heads matched at both ends of the read. All twelve app-bound contexts appeared once per head. Eighteen of 19 targeting main and all seven stacked drafts passed the set. The [record draft run](https://github.com/FlyFission/Control-Rod/actions/runs/52880681733) covered only the earlier revision `bac3a239`. This refresh checked head check runs only, without repeating the historical merge SHA and legacy status survey.

In those two samples the sole failure in the set was [go](https://github.com/FlyFission/Control-Rod/actions/runs/52871374451/job/163677388863) on [draft #637](https://github.com/FlyFission/Control-Rod/pull/637) at `c0f1810604a162a9abe0195c339fd1d1da7fc281`.

**Projection.** That failure would miss the proposed CI requirement. Draft status already prevents merge. The main rule would first apply to stacked drafts on retargeting to main. Repository merge flags would affect every base immediately. Autonomy, platforms, desktop installers and readme shots filter pull requests by path. The readme shots commit workflow follows via `workflow_run`. Pages uses path-filtered pushes to main, published releases and manual dispatch, with no pull request trigger. Exclude all six. No observation here proves live enforcement.

## Retargeted stacks

The bare [pull_request trigger](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) defaults to `opened`, `synchronize` and `reopened`. It excludes `edited`. A base edit alone does not prove CI ran against the new base. A [manual branch dispatch](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch) runs this workflow on the selected branch tip. It does not establish coverage of the pull request merge ref.

Before merge, recheck the diff and conflicts. Bind the CI run and successful jobs to the intended head SHA, new base ref and SHA, and actual tested tree. Verify the test merge parents and tree against that pair and the revision checked out by CI. Recheck both tips before merge. Hold on stale, missing or ambiguous evidence, even with green head checks. Check GitHub's required contexts separately.

## Branch and schema comparison

**Separate branch survey, 02:41:54 to 02:43:01.** Paginated REST and GraphQL inventories agreed on 312 branches. Tips and the 26 open heads across eight bases matched at both ends. The earlier captures did not cover every base. Repository admin access, GraphQL ADMIN, zero classic rules and null protection rules on all refs corroborated 312 classic 404 responses with "Branch not protected". The parent-inclusive list contained one repository ruleset. Only main had effective rules, identical to the baseline. The other 311 returned empty rule lists. Repository flags, Actions permissions and all seven workflow blobs matched the reviewed tree and controls. With squash enabled and allowed on main, no observed branch would lose its last method. This is a method comparison, not a mergeability test.

**Open work sampled through 02:43:56.** Nineteen targets were main and seven were stacked. Of the 26 heads, 23 had passing sets, two had runs in progress and one had the Go failure above. One stacked head also had a cancelled run. No legacy head statuses or test merge checks appeared. Reconcile run IDs and revisions before treating repeated contexts as equivalent.

**Offline schema check.** The [pinned contract](plan.md) permits all six writable fields and their observed nested values, including the extra approval flag, empty arrays and all three original methods. Both directions of PUT and PATCH matched declared fields, types, required properties and applicable enums. The proposed ruleset explicitly declines the optional creation exception. No creation default is documented there. The two repository flags have schema defaults of true. Neither those defaults nor a schema match proves server behavior or write authority.

## Repeat the comparison

The [baseline](evidence/baseline.json) is a field projection from the historical reads checked against the refresh. Its SHA-256 is `96e06e3b6ac41c317b441fecea55521770c451db9cc4ae7c7326f6a39c86cdc7`. Use authenticated REST GETs relative to `/repos/FlyFission/Control-Rod`, following every page. Compare parsed values including empty arrays, false values and nested parameters. Object key order is immaterial. Require complete visibility. Stop on missing evidence. Compare against the expected stage for forward work and normal undo. For [incident recovery](ship.md#incident-recovery), compare against the specifically approved changed state and remedial delta.

Separate activity from the control comparison. A changed PR, ref inventory, head SHA, main SHA or timestamp requires fresh reads and impact reassessment. Recheck workflow identity, active state, content and context sources, including collisions. Evaluate every new base and reconcile removed bases. Investigate rule timestamp movement for other writers. Once explained, activity alone does not veto an authorized inverse. Never dismiss uncertain attribution or overwrite a competing edit.

1. Compare the repository root fields listed in the baseline and `/branches/main` commit SHA. Read `/rulesets?includes_parents=true` and each rule detail at `/rulesets/{id}`. The listing contained only [repository rule 25645703](https://github.com/FlyFission/Control-Rod/rules/25645703), no parent entries. Compare its six writable fields exactly. Track update times separately to detect competing changes.
2. Compare `/rules/branches/main` source type, repository and ID on each entry. Removing only those three source fields yielded exactly the stored rules array. Compare `/branches/main/protection` separately. Its observed 404 and message refer only to classic protection. Never treat an access error as proof of absence. Page through `/branches` and GraphQL head refs. Verify admin visibility and classic rule inventory. For every branch, encode its name, read effective and classic controls, and intersect all method restrictions with repository flags. Require squash on each base for forward work and normal undo. In an incident verify the approved method set for every branch. Reconcile inventory changes until coverage is complete.
3. Compare `/actions/permissions`, `/actions/workflows/ci.yml` and the SHA-256 of workflow bytes at the observed main commit. Review triggers, job dependencies, conditions, names and other workflows for collisions. Compare `/actions/runs/{run_id}/jobs` with `/commits/{sha}/check-runs` by name, app, source run, revision and conclusion. Inspect `/commits/{sha}/status` for legacy collisions. Check the latest head and available test merge SHA, including bots, docs and stacks.
4. Compare open bases, revisions and draft state from `/pulls?state=open` before and after collection. For a compact fingerprint, sort rows `[number,head.sha,base.ref,draft]` by numeric number and hash the UTF-8 JSON array with compact separators, ASCII escapes and no trailing newline. SHA-256 for 24 heads was `99e029c87f1528b26dae798d4a05d9662aaeea3301cf1f9c11f94c92f064b8a0`. For 26 it was `1a72116bd9e9f71f3bceef109f8dff9adbff183d3afc0cccf0c1d15c43863eff`. Reassess changed heads. A digest detects drift without retaining branch names here.

## Offline rehearsal

In memory, copy A from the baseline, expand the effective rules and construct B and C from the [two deltas](plan.md#expected-stages). For normal undo require equality of fresh, saved and expected controls plus squash eligibility after reassessing activity. Compare nested values after each mutation. Results below are local self-checks, with no server calls or simulation of GitHub propagation.

| Input | Observed result |
|---|---|
| Change open work, tips and timestamps during both inverses | Refreshed activity, rechecked workflow and base coverage, then restored saved controls. Permission, workflow, protection or creation policy drift still stopped reversal. |
| Remove a state field, disable squash or remove it from effective allowed methods at A, B or C | Guard refused the operation. |
| Change Code Owner review concurrently in either direction | Comparison failed and recovery held. |
| Timeout with unsettled outcome or unattributed change | Held even with matching values. Settled unchanged state needed no undo. An attributable exact after state required verification. |
| Only one repository flag changes, or stored and effective rules disagree | Held on partial state in both directions. |
| Only B succeeds, or both steps succeed | Restoring B to A and C to B to A recovered exact saved controls. A separate fixture with a different prior flag restored that value too. |
| Retargeted stack with green results for an old base, stale head or head-only checkout | Held the merge on each mismatch or missing tree. |
| Incident at C with a new merge-only restriction | Restoring only saved flags recovered a method and retained the restriction and CI. |
| Renamed workflow or changed Actions permissions | Removing only the identified check rule preserved live review edits, permissions and repository flags. |
| Missing approval, access or attribution, concurrent change, duplicate rule or ambiguous outcome | Stopped without proceeding to another operation. |

## Evidence custody and coupling

| Evidence ID | Claim ID | Decisive? | Artifact / raw result | Change actor | Generated by | Selected by | Transformed / summarized by | Executed / captured by | Retained by | Presented by | Verified / witnessed by |
|---|---|---|---|---|---|---|---|---|---|---|---|
| E-01 | T-01 | yes | Linked GitHub jobs and head observations above | Codex | GitHub Actions and REST | Codex | Codex | Codex via gh | GitHub runs and tracked summary | Codex | Self-check |
| E-02 | T-02 | yes | evidence/baseline.json | Codex | GitHub REST | Codex | Codex field projection | Codex via gh | Git record | Codex | Self-check |
| E-03 | T-03 | yes | Offline rehearsal table above | Codex | Local Python comparisons | Codex | Codex | Codex | Git record | Codex | Self-check |
| E-04 | T-02 | yes | Branch and schema comparison above | Codex | GitHub REST, GraphQL and pinned OpenAPI | Codex | Codex aggregate comparison | Codex | Git summary | Codex | Self-check |

| Evidence ID | Actor | Context | Mechanism | Authority | Resource | Classification | Admissibility / residual-risk disposition |
|---|---|---|---|---|---|---|---|
| E-01 | coupled: same author | coupled: same task | coupled: author compared results | separated: owner decides | coupled: same workspace | self-check | Sample only. [Hold](ship.md). |
| E-02 | coupled: same author | coupled: same task | coupled: author projected fields | separated: owner decides | coupled: same workspace | self-check | Snapshot only. [Hold](ship.md). |
| E-03 | coupled: same author | coupled: same task | coupled: author modeled transitions | separated: owner decides | coupled: same workspace | self-check | Offline only. [Hold](ship.md). |
| E-04 | coupled: same author | coupled: same task | coupled: author compared fields | separated: owner decides | coupled: same workspace | self-check | Observed scope only. [Hold](ship.md). |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Apply the separate review, implementation and release gates in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
