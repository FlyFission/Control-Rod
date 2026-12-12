# The README tour

`tour.gif` is drawn from the real web app against the recorded sample data in `apps/web/e2e/readme-shots.spec.ts` (test "captioned tour"). No real user, project or account appears in it.

To redraw it:

```sh
cd apps/web
THEME_TEST_RELEASE=true DEMO_DIR=/tmp/tour pnpm exec playwright test e2e/readme-shots.spec.ts --project=chromium -g "captioned tour"
```

Then stitch the seven frames with ffmpeg, about 3 to 4 seconds each with a 0.4 second fade, at 960 by 600 and 10 frames a second, using a 96-colour palette so the file stays near 2.5 MB. The same frames at 1920 by 1200 make the MP4 used for launch posts.

`app/terminal.png` is a crop of the `alarm` screenshot from `apps/web/e2e/card-terminal-run.spec.ts` (test "raises the agent's question as an alarm…", run with `RUN_VIEW_SHOTS=<folder>` at device scale 2).
