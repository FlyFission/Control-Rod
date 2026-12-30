import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { acceptedView, inconclusiveView } from "../src/test/cardOutcomeFixture.js";

/**
 * The review drawer on the owner's real card (src/test/cardOutcomeFixture.ts), against recorded API
 * answers: the in-verification card whose check is inconclusive, and the accepted card whose empty
 * patch produced no pull request (also with a pull request opened, and one that failed).
 *
 * Run: pnpm -C apps/web exec playwright test -c playwright.board.config.ts e2e/board-card-outcome.spec.ts --project=chromium
 * Set CARD_OUTCOME_SHOTS=<folder> to also save screenshots.
 */
test.skip(process.env["THEME_TEST_LEGACY"] === "true", "Dedicated legacy rollback run");
test.skip(process.env["THEME_TEST_RELEASE"] === "true", "Dedicated release artifact run");

const SHOTS = process.env["CARD_OUTCOME_SHOTS"];
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ animations: "disabled", path: join(SHOTS, `${name}.png`) });
};

const withId = (v: ReturnType<typeof inconclusiveView>, id: string, title: string) => ({ ...v, package: { ...v.package, id, title, mode: "software" as const } });
const views: Record<string, ReturnType<typeof inconclusiveView>> = {
  "UX-CHECKING": withId(inconclusiveView(), "UX-CHECKING", "Recommend UI/UX upgrades"),
  "UX-DONE": withId(acceptedView(), "UX-DONE", "Report, no code changes"),
  "UX-PR-OPENED": withId(acceptedView({ state: "opened", url: "https://github.com/FlyFission/Control-Rod/pull/123", branch: "controlrod/ux", at: "2026-12-08T19:32:00Z" }), "UX-PR-OPENED", "Pull request opened"),
  "UX-PR-FAILED": withId(acceptedView({ state: "not-opened", detail: "The checkout is not inside its workspace root.", at: "2026-12-08T19:32:00Z" }), "UX-PR-FAILED", "Pull request failed"),
};

async function mockApp(page: Page, extra: Record<string, ReturnType<typeof inconclusiveView>> = {}) {
  const all = { ...views, ...extra };
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    window.localStorage.setItem("cr.look", "a");
    window.localStorage.setItem("cr.mode", "software");
    class Source {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readyState = 1;
      constructor() {
        setTimeout(() => this.onopen?.(), 30);
      }
      addEventListener() {}
      close() {}
    }
    Object.defineProperty(window, "EventSource", { value: Source, configurable: true });
  });
  const ok = (json: unknown) => ({ json });
  await page.route("**/workspace/projects", (r) => r.fulfill(ok([])));
  await page.route("**/workspace/projects/archived", (r) => r.fulfill(ok([])));
  await page.route("**/auth/session", (r) => r.fulfill(ok({ registered: true, signed_in: true, user: "ben" })));
  await page.route("**/inbox**", (r) => r.fulfill(ok({ items: [], since: [] })));
  await page.route("**/office", (r) => r.fulfill(ok([])));
  await page.route("**/admin", (r) => r.fulfill(ok({ bootstrap: false, actions: [], members: [{ id: "mem_ben", org_id: "o", user_name: "ben", display_name: "Ben", status: "active" }], registry: { qualifications: [] } })));
  await page.route("**/captures", (r) => r.fulfill(ok([])));
  await page.route("**/packages", (r) => r.fulfill(ok(Object.values(all).map((v) => v.package))));
  await page.route("**/packages/*", (r) => {
    const id = new URL(r.request().url()).pathname.split("/")[2]!;
    return r.fulfill(ok(all[id]));
  });
  await page.route("**/packages/*/actions", (r) => {
    const id = new URL(r.request().url()).pathname.split("/")[2]!;
    const list = id === "UX-CHECKING" ? ["accept-with-findings", "return", "reject"] : [];
    return r.fulfill(ok(list.map((command) => ({ command, label: command === "return" ? "Return with direction" : command === "reject" ? "Close card" : "Accept with findings", allowed: true, signature: "direct" }))));
  });
  await page.route("**/packages/*/person-verifications", (r) => r.fulfill(ok([])));
  await page.route("**/packages/*/outputs/**", (r) => r.fulfill({ contentType: "text/markdown", body: "# UX recommendations\n\nThe board needs one clear next step on every card.\n\n- Show where each card stands\n- Say what each choice does\n" }));
  await page.route("**/packages/*/terminal", (r) => r.fulfill(ok({ folder: "/work/.worktrees/app/cr-card", terminal: null })));
  await page.route("**/runtimes", (r) => r.fulfill(ok({ runtimes: [], pins: [] })));
  await page.route("**/scrams", (r) => r.fulfill(ok({ scrams: [] })));
  // The top bar's Control Room chip counts active runs from this read.
  await page.route("**/runs/active", (r) => r.fulfill(ok([])));
  await page.route("**/subscriptions", (r) => r.fulfill(ok({ reported: true, platform: "darwin", probes: [], checkers: [], tiers: [], local_rule: "", pins: [] })));
  await page.route("**/update-notice", (r) => r.fulfill(ok(null)));
  await page.route("**/usage/limits", (r) => r.fulfill(ok({ providers: [] })));
  return errors;
}

test("the inconclusive card: where it stands, what inconclusive means, readable findings, what each choice does", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  const errors = await mockApp(page);
  await page.goto("/");
  await shot(page, "board");
  await page.getByRole("button", { name: "Recommend UI/UX upgrades", exact: true }).click();
  const drawer = page.getByRole("complementary", { name: "Review UX-CHECKING" });
  const where = drawer.getByRole("region", { name: "Where this stands" });
  await expect(where.getByRole("list")).toBeHidden();
  await where.getByText("Workflow stages").click();
  await expect(where.getByRole("list")).toBeVisible();
  await expect(where).toContainText("Being checked");
  await expect(where.locator("[aria-current=step]")).toHaveText(/Being checked/);
  await where.getByText("Workflow stages").click();
  await expect(where).toContainText("Checked 3 times without a clear result. It is waiting for you.");
  await expect(drawer).not.toContainText("step 3 of 5");
  await expect(drawer.getByText("It did not find it wrong.")).toBeVisible();
  await expect(drawer.getByText(/All 3 findings are about the checking environment, not the work itself\./)).toBeVisible();
  await expect(drawer.getByText("Checked by Antigravity. 3 findings: 2 major, 1 minor.")).toBeVisible();
  await expect(drawer.getByText("The check found issues.")).toHaveCount(0);
  await expect(drawer.getByRole("list", { name: "What each choice does" })).toContainText("Marks this done and records the 3 findings as open.");
  await expect(drawer.getByRole("button", { name: "Accept with findings" })).toBeVisible();
  await shot(page, "drawer-inconclusive-top");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(drawer.getByRole("button", { name: "Accept with findings" })).toBeInViewport({ ratio: 1 });
  await expect(where.getByText("3 findings: 2 major, 1 minor")).toBeInViewport({ ratio: 1 });
  await shot(page, "drawer-inconclusive-phone");
  const check = drawer.getByRole("button", { name: /^Check result/ });
  await check.click();
  await where.getByRole("button", { name: "Review evidence" }).click();
  await expect(check).toBeFocused();
  await expect(drawer.getByRole("list", { name: "Findings" }).getByRole("listitem").first()).toBeInViewport();
  await page.setViewportSize({ width: 1440, height: 1100 });
  // The evidence is folded until asked for.
  const first = drawer.getByRole("list", { name: "Findings" }).getByRole("listitem").first();
  await expect(first.getByText(/git rev-parse --show-toplevel exited 128/)).toBeHidden();
  await first.scrollIntoViewIfNeeded();
  await shot(page, "drawer-inconclusive-findings-collapsed");
  await first.getByText("What the checker saw").click();
  await expect(first.getByText(/git rev-parse --show-toplevel exited 128/)).toBeVisible();
  await first.scrollIntoViewIfNeeded();
  await shot(page, "drawer-inconclusive-finding-expanded");
  await drawer.getByRole("list", { name: "What each choice does" }).scrollIntoViewIfNeeded();
  await shot(page, "drawer-inconclusive-decisions");
  expect(errors).toEqual([]);
});

test("the accepted card: the outcome first, the report opens, no pull request is said in plain words", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  const errors = await mockApp(page);
  await page.goto("/");
  await expect(page.getByText("Report ready · No pull request: no code changes")).toBeVisible();
  await shot(page, "board-accepted");
  await page.getByRole("button", { name: "Report, no code changes", exact: true }).click();
  const drawer = page.getByRole("complementary", { name: "Review UX-DONE" });
  const out = drawer.getByRole("region", { name: "Outcome" });
  await expect(out).toContainText("You accepted this with 3 open findings");
  await expect(out.getByText("No pull request. This card produced a report, not code changes, so there was nothing to push.")).toBeVisible();
  await expect(out.getByText(/No valid patches/)).toBeHidden();
  await expect(drawer.getByText("You accepted this during the pre-check, so the later review steps were skipped.")).toBeVisible();
  await shot(page, "drawer-accepted-outcome");
  await out.getByRole("button", { name: "Open the report: UX-RECOMMENDATIONS.md" }).click();
  await expect(drawer.getByText("The board needs one clear next step on every card.")).toBeVisible();
  await shot(page, "drawer-accepted-report-open");
  expect(errors).toEqual([]);
});

test("the pull request opened and failed variants", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  const errors = await mockApp(page);
  await page.goto("/");
  await expect(page.getByText("Report ready · Pull request #123")).toBeVisible();
  await page.getByRole("button", { name: "Pull request opened", exact: true }).click();
  let drawer = page.getByRole("complementary", { name: "Review UX-PR-OPENED" });
  await expect(drawer.getByRole("link", { name: "FlyFission/Control-Rod/pull/123" })).toBeVisible();
  await shot(page, "drawer-accepted-pr-opened");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Pull request failed", exact: true }).click();
  drawer = page.getByRole("complementary", { name: "Review UX-PR-FAILED" });
  await expect(drawer.getByText("The pull request could not be opened.")).toBeVisible();
  await expect(drawer.getByText(/Push the branch yourself and open the pull request on GitHub/)).toBeVisible();
  await shot(page, "drawer-accepted-pr-failed");
  expect(errors).toEqual([]);
});

// #442: opening a low card in the right-hand column left a blank board beside the panel: the board
// narrowed and the card's column scrolled out of sight.
test("opening a card in the right-hand column keeps it in sight beside the panel", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 760 });
  const extra = Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [`DONE-${i}`, withId(acceptedView(), `DONE-${i}`, `Accepted card ${i}`)]),
  );
  const errors = await mockApp(page, extra);
  await page.goto("/");
  const low = page.getByRole("button", { name: "Accepted card 1", exact: true });
  await low.scrollIntoViewIfNeeded();
  await low.click();
  await expect(page.getByRole("complementary", { name: "Review DONE-1" })).toBeVisible();
  // The card stays in sight beside its panel, not scrolled out of the narrowed board.
  const panel = (await page.getByRole("complementary", { name: "Review DONE-1" }).boundingBox())!;
  await expect(low).toBeInViewport();
  const card = (await low.boundingBox())!;
  expect(card.x + card.width).toBeLessThanOrEqual(panel.x + 1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("complementary", { name: "Review DONE-1" })).toHaveCount(0);
  await expect(low).toBeInViewport();
  expect(errors).toEqual([]);
});
