import { expect, test } from "@playwright/test";
import { view } from "../src/test/fixtures.js";
import type { Run } from "../src/api/types.js";
import { json, mockApi } from "./mock-api.js";

const at = (seconds: number) => new Date(Date.UTC(2026, 10, 2, 10, 0, seconds)).toISOString();
function attempt(id: string, role: Run["role"], status: Run["status"], queue: number, start: number, end: number): Run {
  return {
    schema_version: "0.1.0", id, package_id: "WP-0001", package_revision: 2, role, status, round: 1,
    runtime: { kind: "local", provider: role === "author" ? "claude" : "codex", model: "default" },
    agent_baseline: role, queued_at: at(queue), started_at: at(start), finished_at: at(end),
  };
}

for (const width of [390, 1440]) {
  test(`read a handoff and inspect a failed retry without requeuing it at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await mockApi(page);
    const runs = [
      { ...attempt("R-3", "pre-check", "failed", 420, 438, 570), requeue_of: "R-2", error: "The checker stopped before reporting a result." },
      { ...attempt("R-2", "pre-check", "failed", 210, 300, 330), requeued_as: "R-3" },
      attempt("R-1", "author", "succeeded", 0, 10, 210),
    ];
    const pkg = view({ runs, checker_attempts: [{
      schema_version: "0.1.0", id: "A-3", package_id: "WP-0001", package_revision: 2, run_id: "R-3",
      round: 1, checker_runtime: "codex", outcome: "timeout", counts_as: "inconclusive",
      started_at: at(438), finished_at: at(570), evidence: "Timed out",
    }] }, {
      revision: 2, status: "in-verification", depends_on: [{ package_id: "WP-0008", reason: "Approved layout" }],
    });
    const writes: string[] = [];
    await page.route("**/packages/WP-0001**", async route => {
      const request = route.request();
      if (request.resourceType() === "document") return route.fallback();
      if (request.method() !== "GET") writes.push(request.method());
      const path = new URL(request.url()).pathname;
      if (path === "/packages/WP-0001") return route.fulfill(json(pkg));
      if (path.endsWith("/events")) return route.fulfill(json({ events: [] }));
      if (path.endsWith("/preparation")) return route.fulfill({ status: 404 });
      const exact = runs.find(run => path.endsWith("/runs/" + run.id));
      return route.fulfill(json(exact ?? []));
    });
    await page.goto("/packages/WP-0001#activity");
    const region = page.getByRole("region", { name: "Run timeline" });
    await expect(region.getByText("9m 30s elapsed")).toBeVisible();
    await expect(region.getByText("Longest wait · R-2 · 1m 30s")).toBeVisible();
    await expect(region.getByRole("link", { name: "WP-0008" })).toHaveAttribute("href", "/packages/WP-0008");
    await expect(region.getByRole("button", { name: /Retry of R-2/ })).toContainText("Failed · No verdict");
    const recover = region.getByRole("link", { name: "Review recovery options" });
    await expect(recover).toHaveAttribute("href", "/packages/WP-0001#run-R-3");
    await region.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
    expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
    if (process.env.TIMELINE_SHOTS) await region.screenshot({ path: `${process.env.TIMELINE_SHOTS}/timeline-${width}.png` });
    await region.getByRole("button", { name: /Longest wait/ }).click();
    await expect(region.getByRole("link", { name: "Open run details" })).toHaveAttribute("href", "/packages/WP-0001#run-R-2");
    await region.getByRole("button", { name: /Author/ }).press("Enter");
    await expect(page.getByRole("heading", { name: "Author run R-1" })).toBeVisible();
    await expect(recover).toHaveCount(0);
    await region.getByRole("button", { name: /Retry of R-2/ }).click();
    await recover.click();
    await expect(page).toHaveURL(/#run-R-3$/);
    await expect(page.getByRole("button", { name: "Requeue this run" })).toBeVisible();
    expect(writes).toEqual([]);
  });
}

test("keeps long histories compact and lets a reader inspect the longest run outside the recent four", async ({ page }) => {
  await mockApi(page);
  const runs = Array.from({ length: 7 }, (_, i) => ({
    ...attempt(`R-${i + 1}`, "author", "succeeded", i * 60, i * 60 + 1, i * 60 + (i === 0 ? 50 : 10)),
    round: i + 1,
  }));
  await page.route("**/packages/WP-0001**", route => {
    if (route.request().resourceType() === "document") return route.fallback();
    const path = new URL(route.request().url()).pathname;
    if (path === "/packages/WP-0001") return route.fulfill(json(view({ runs }, { revision: 2, status: "in-verification" })));
    if (path.endsWith("/events")) return route.fulfill(json({ events: [] }));
    if (path.endsWith("/preparation")) return route.fulfill({ status: 404 });
    return route.fulfill(json([]));
  });
  await page.goto("/packages/WP-0001#activity");
  const region = page.getByRole("region", { name: "Run timeline" });
  await expect(region.getByRole("listitem")).toHaveCount(4);
  await region.getByRole("button", { name: /Longest run/ }).click();
  await expect(region.getByRole("button", { name: /Round 1 · R-1/, pressed: true })).toBeVisible();
  await region.getByRole("button", { name: "Show all 7 runs" }).click();
  await expect(region.getByRole("listitem")).toHaveCount(7);
  await region.getByRole("button", { name: "Show recent runs" }).click();
  await expect(region.getByRole("listitem")).toHaveCount(5);
});
