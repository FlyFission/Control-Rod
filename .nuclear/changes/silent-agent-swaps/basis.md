# Basis: Say every agent swap on the card

Dec 11 2026, live cards on the Ubuntu (WSL) build: a card whose author was Codex was written by Claude, and nothing on the card said so (Codex was refused for its version). Its check then held because the only ready agent was the author, with the line "install Codex", though Codex was installed and Grok was the chosen checker. And `controlrod card add` run inside a repository that is not in a Repo folder made a card with no repo, silently. ADR 0024 decision 6 already says author seats fall back, recorded on the run and flagged on the card; the code fell back without either.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the chosen author cannot run, the card is written by the next ready agent that is not the chosen checker (while another can write it), recorded as run.author-switched (from, to, why) and shown on the card through PackageView.author_switch. When the chosen checker cannot run and another independent agent checks, run.checker-switched records it with reason "unavailable" and why, and the card says so. A check that cannot go to any independent agent holds with the chosen checker named, the real reason and one fix. `controlrod card add` inside a repository sends the card to that repository; a card that ends up with no repo says so with the fix. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
