# Control Rod website (`site/`)

The public site: landing page, The method (nuclear-grade context engineering), and short docs. Built with [Astro](https://astro.build) and [Starlight](https://starlight.astro.build) (both MIT), published to GitHub Pages at https://flyfission.github.io/Control-Rod/.

## Rules

- **Nothing from another host.** Fonts, agent marks, Plant art and screenshots are copied in from the app at build time by `prepare-assets.mjs` (into the git-ignored `public/shared/` and `src/generated/`). No font CDN, analytics or trackers.
- **No typed numbers.** Token counts come from `packs/nuclear-grade/budgets.json`, Core skill names from the generated pack, and Download links from the newest GitHub release (falling back to the releases page).
- **Same claim discipline as the README.** `scripts/test/site.test.mjs` runs the public-claims rules over the built pages.
- **Calm.** One primary action per screen (Download), plain words, details folded. Visual bar: [`design/references/`](../design/references/README.md).

## Work on it

```sh
pnpm --filter @control-rod/site dev   # live reload at http://localhost:4321/Control-Rod/
node scripts/serve-site.mjs           # production build served at http://localhost:7310 with a self-only CSP
node --test scripts/test/site.test.mjs
```

Pages: `src/pages/index.astro` (home), `src/pages/method.astro`, docs in `src/content/docs/docs/*.md` (sidebar in `astro.config.mjs`). The social card is `public/og.jpg`.

## Deploy

`.github/workflows/pages.yml` builds and publishes on pushes to main that touch the site, and on each published release. One-time setup: Settings, Pages, Source "GitHub Actions".

For a custom domain later: add it under Settings, Pages, then set `SITE_BASE` to `/` and `SITE_URL` to `https://<domain>` in the workflow.
