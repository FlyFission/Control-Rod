# Workflow packs

A package runs one workflow: the plain playbook (no pack), or one of these. A workflow sets how the work is sequenced; the context profile (Light or Nuclear) sets how much evidence and decision discipline a run carries. The two are separate choices, and workflows never stack. Background and the stage maps: [docs/patterns/skill-workflows.md](../../docs/patterns/skill-workflows.md); a thank-you to the authors: [docs/patterns/ode-to-two-workflows.md](../../docs/patterns/ode-to-two-workflows.md).

| Pack | Author | Upstream | License |
|---|---|---|---|
| `superpowers/` | Jesse Vincent | https://github.com/obra/superpowers | MIT (`superpowers/LICENSE`) |
| `pocock/` | Matt Pocock | https://github.com/mattpocock/skills | MIT (`pocock/LICENSE`) |
| `pocock-superpowers/` | the hybrid of the two | references the two packs; holds no copies | as above |
| `agent-skills/` (add-on) | Addy Osmani | https://github.com/addyosmani/agent-skills | MIT (`agent-skills/LICENSE`) |
| `cloudflare-security/` (add-on) | Cloudflare | https://github.com/cloudflare/security-audit-skill | MIT (`cloudflare-security/LICENSE`) |

Add-on packs (`"addon": true` in `pins.json`) have no stage map and are not workflows. The editor offers them as lanes beside the workflows; a person drags their skills onto any workflow's stages, and a run ships the files of the skills its stage names, checked against the manifest like any pack.

## Skill conflicts

Packs disagree on the same jobs (the test-first rule, the review format, the plan format). `skill-jobs.json` tags each known skill with its job, and a workflow may hold only one skill per job; skills with no job are add-ons that layer onto any workflow, such as the security lane. See [docs/patterns/skill-conflicts.md](../../docs/patterns/skill-conflicts.md).

## What is generated and what is ours

- **Generated, never hand-edited:** each pack's `reference/` (the upstream skill folders, Markdown only, byte for byte), its `LICENSE`, and `manifest.json` (the upstream commit and a sha256 for every generated file). `scripts/generate-workflow-packs.mjs` writes them from a pinned checkout; `--check` fails on any hand edit.
- **Not shipped:** a skill `pins.json` excludes, with its reason, recorded again in the manifest's `excluded`. Today that is Superpowers' `writing-skills` (it reproduces Anthropic documentation not under the MIT licence) and Pocock's `pr` (it reproduces part of humanlayer/humanlayer, Apache-2.0). Neither is used by any stage.
- **Locked:** `lock.json` holds the digest of every manifest, `workflow.json` and stage card; the API refuses a pack whose files differ from it. After editing a card or map, run `node scripts/generate-workflow-packs.mjs --lock` and commit the change with it.
- **Ours, reviewed like policy:** `workflow.json` (which upstream skills each stage ships) and `stages/<role>.md` (the card that goes into the intake, author or pre-check brief), and `budgets.json` (measured brief sizes).

At run time the composer puts the stage's card in the brief and ships the skills the stage names as `inputs/workflow/<pack>/<skill>/...`, after checking each file against the manifest.

## Keeping pace with upstream

Packs move only when a person asks; nothing runs on a schedule. One command brings every pack to its author's newest commit:

```sh
pnpm update:workflow-packs --dry-run   # show what changed, write nothing
pnpm update:workflow-packs             # update the packs, notices and measured budgets
```

It prints the skills added, changed, renamed or removed, and any stage skill that no longer resolves (exit code 2). It stops if an author changed their `LICENSE`. A person reads the report and the diff before the update merges, and checks any added skill for third-party material (see `exclude` in `pins.json`). People get the new versions with their next `controlrod update`.

A pin with a `hold` stays at its commit and the command prints the reason. Today that is `cloudflare-security`: its newer versions work through helper scripts that Control Rod does not ship. To move one pack, or a held one, to a commit you checked out yourself: `node scripts/sync-workflow-packs.mjs --pack <id> --from <checkout>`.
