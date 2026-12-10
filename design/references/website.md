# Website references

The public site (`site/`) is built against the ten open-source project websites below. Read this before changing the site, together with the app's own bar in [README.md](README.md) and [screens.md](screens.md): the site borrows *moves* from these, never their art, layout or words, and stays in Control Rod's own nuclear control-room look.

## How they were chosen

Evidence: an open-source GitHub repository with at least 60,000 stars (GitHub search, 2026-12-07) that runs its own product website. Fit: a developer tool, a desktop app, or an agent tool, so the audience matches ours. Sites that are only the app itself (Excalidraw) or only docs (uv) were left out.

| # | Site | Repo stars (2026-12-07) | Why it fits |
|---|---|---|---|
| 1 | opencode.ai | 231,567 | Open-source coding agent; the closest audience to ours |
| 2 | n8n.io | 213,373 | Agents and workflows you can follow; shows the product as a diagram |
| 3 | ollama.com | 189,469 | Local-first AI tool with a desktop download |
| 4 | supabase.com | 115,951 | Developer platform with a strong open-source story |
| 5 | tauri.app | 113,619 | Desktop app framework; docs on Starlight like ours |
| 6 | bun.com | 97,348 | Developer toolkit; release banner and closing install |
| 7 | zed.dev | 96,505 | Desktop app with a design-led site |
| 8 | vite.dev | 84,494 | Developer tool; tight hero, "free and open source" band |
| 9 | ghostty.org | 65,004 | Desktop app whose hero is its own signature art |
| 10 | astro.build | 64,588 | Our site's framework; announcement pill, closing CTA |

## Moves we take

| Move | Seen on | Where it goes on our site |
|---|---|---|
| The hero is the product's own signature art, with very little text | Ghostty | Home hero: the Plant, with the SCRAM switch |
| A version pill above the headline that links to the release | Astro, Bun | Home hero: "v0.2.0: the Mac app is here", read from the latest release |
| Download buttons per chip, with the platforms named under them | opencode, Zed | Home hero and closing: Apple silicon first, Intel next to it |
| GitHub in the top bar with a star icon (count shown once it means something) | opencode, Ollama, Supabase, n8n, Vite | Nav on every page |
| The real product right under the hero, before any feature talk | n8n, Supabase, Zed | Home: a live drawn board in a console bezel (Area 01). Not a screenshot: the app changes weekly, so exact screens live in the README tour, which is regenerated with the app |
| How it works as a short numbered flow | n8n, opencode ("Get started" steps) | Home: "How a card moves" |
| A three-step "Get started" near the end | opencode | Home: Download, sign in your agents, add a card |
| A "free and open source" band with license and how to contribute | Vite, Supabase, opencode | Home: Apache 2.0, no telemetry, runs on your Mac, Contributing link |
| Repeat the main action at the bottom | Supabase, Vite, Astro, Bun | Home closing section |
| Footer in labeled columns | all ten | Every custom page |
| Docs on Starlight with search and a version-free sidebar | Tauri, Astro | Docs |

## Moves we do not take

- **Logo walls, user counts and testimonials** (Ollama, Supabase, n8n, Vite, Bun). We have none that are real yet, and the site only shows what is true. Add them when they exist.
- **Benchmark charts and comparison tables** (Bun, Astro). Our own benchmark has not been run; the site says so.
- **Sign-up and "Talk to sales"** (Supabase, n8n). Control Rod has no account or cloud.

## Dec 10 overhaul: one plant, not a template

Ben rated the first version 2/10: the first screen looked like Control Rod, everything under it like a generic dark template. The page is now one walk through the plant:

- One blueprint floor under every section and one process line down the left that fills as you scroll. Each section is a numbered plant area with a node on that line.
- Each section is a plant fixture, not a card grid: the board on a console (Area 01), the loop as a P&ID with a blind wall (02), the council as a control desk of stations (03), the research as an annunciator panel with our own unrun benchmark as the one dark tile (04), the method as a core with seven rods and a Light/Nuclear switch that shows the measured brief sizes (05), and a start-up checklist to close.
- The hero SCRAM trips the whole page: the line turns red, the board freezes, lamps go red and the rods drop.
- Nothing on the page is a capture of a current screen, so app changes do not stale it.
