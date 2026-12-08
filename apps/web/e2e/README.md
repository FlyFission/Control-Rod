# Web e2e specs

Playwright specs for the web app, run against `vite preview` with recorded API answers (`mock-api.ts`). The live suites in `live/` run the real stack; see `live/README.md`.

Install browsers once: `pnpm exec playwright install firefox webkit chromium`.

Cross-browser smoke (the only spec that runs on Firefox and WebKit as well as Chromium):

```sh
pnpm exec playwright test e2e/smoke-cross-browser.spec.ts --project=chromium --project=firefox --project=webkit --reporter=list
```

The other specs skip Firefox and WebKit. For example, the phase 3 exit checks run on Chromium only:

```sh
pnpm exec playwright test e2e/phase3-exit.spec.ts --project=chromium --reporter=list
```
