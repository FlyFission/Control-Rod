/** Looking into work: status, a picked repository, and the lines behind an answer. */
import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { json, mockApi } from "./mock-api.js";

const repo = "repo-" + "a".repeat(24);
const about = { id: repo, name: "pump-tools", branch: "main", commit: "0123456789abcdef0123456789abcdef01234567" };
type Sent = { question: string; about?: string; web?: boolean };
const at = "2026-03-04T15:00:00Z";
const status = {
  readAt: at, read: ["pump-tools"], unread: ["old-tools"], running: [{ title: "Add a flow check", detail: "Writing: reading the plan", card: "WP-2", run: "r2" }],
  needsYou: [{ title: "Raise the pump limit", detail: "Pre-check passed. Review and accept.", at, card: "WP-1" }],
  finished: [], pulls: [{ repo: "pump-tools", number: 12, title: "Show the pump limit", url: "https://github.com/example/pump-tools/pull/12", draft: true, checks: "failing", review: "", branch: "limit", updated: at }],
};

async function open(page: Page) {
  const sent: Sent[] = [];
  const errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await mockApi(page);
  await page.route("**/*", async route => {
    if (route.request().resourceType() !== "document") return route.fallback();
    const response = await route.fetch();
    return route.fulfill({ response, body: (await response.text()).replace("<head>", '<head><meta name="controlrod-chat" content="enabled">') });
  });
  await page.route("**/chat/**", route => {
    const req = route.request();
    if (req.resourceType() === "document") return route.fallback();
    const url = new URL(req.url());
    const path = url.pathname;
    const answer = "The limit is 4 (`src/pump.ts:3`), set with `npm test`.";
    const turns = sent.map((s, i) => ({ turnId: "a" + i, parentTurnId: i ? "a" + (i - 1) : null, question: s.question, model: "Claude", depth: "quick", reason: "", state: "completed", seq: 4, answer, citations: [],
      ...(s.about ? { about, looked: ["Searched for “limit”", "Read src/pump.ts lines 1 to 6"] } : {}) }));
    if (path === "/chat/capabilities") return route.fulfill(json({ enabled: true, model: "Claude", challenge: true, cost: "subscription", work: true,
      seats: [{ id: "claude", name: "Claude", by: "Anthropic", place: "cloud", ready: true, web: true }] }));
    if (path === "/chat/places") return route.fulfill(json({ places: [{ id: "work", name: "My work", kind: "work" }, { id: repo, name: "pump-tools", kind: "repo" }] }));
    if (path === "/chat/status") return route.fulfill(json(status));
    if (path === "/chat/threads") return route.fulfill(json({ id: "t", threads: [] }));
    if (path === "/chat/threads/t") return route.fulfill(json({ id: "t", turns, proposals: [] }));
    if (path === "/chat/threads/t/turns") { sent.push(req.postDataJSON() as Sent); return route.fulfill(json({ turnId: "a" + (sent.length - 1) })); }
    if (path.endsWith("/events")) return route.fulfill({ contentType: "text/event-stream",
      body: [{ kind: "look", text: "Searched for “limit”" }, { kind: "look", text: "Read src/pump.ts lines 1 to 6" }, { kind: "delta", text: answer }, { kind: "finished", text: "", state: "completed" }]
        .map((e, i) => "data: " + JSON.stringify({ ...e, seq: i + 1, turnId: path.split("/")[3] }) + "\n\n").join("") });
    if (path.endsWith("/page")) {
      expect([url.searchParams.get("path"), url.searchParams.get("line")]).toEqual(["src/pump.ts", "3"]);
      return route.fulfill(json({ path: "src/pump.ts", commit: about.commit, from: 1, to: 4, total: 4, lines: ["", "// Pump head", "export const limit = 4;", ""] }));
    }
    throw new Error("Unexpected Chat request " + path);
  });
  await page.goto("/chat");
  return { sent, errors };
}
const shot = (page: Page, name: string) => page.screenshot({ animations: "disabled", path: test.info().outputPath(name + ".png") });
const clean = async (page: Page) => {
  const scan = await new AxeBuilder({ page }).include(".chat-page").analyze();
  expect(scan.violations.filter(v => v.impact === "critical" || v.impact === "serious").map(v => v.id)).toEqual([]);
};

test("a picked repository is read, the place behind the answer opens, and a follow-up stays with it", async ({ page }) => {
  const { sent, errors } = await open(page);
  await page.getByRole("button", { name: /^Look into/ }).click();
  await expect(page.getByRole("group", { name: "Look into" })).toContainText("Code, history, pull requests and issues");
  await shot(page, "picker");
  await page.getByRole("button", { name: /^pump-tools/ }).click();
  await expect(page.getByRole("button", { name: "Web" })).toHaveCount(0);
  await expect(page.getByText("can look into pump-tools")).toBeVisible();
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill("What is the limit?");
  await input.press("Enter");
  await expect(page.getByText("Looking into pump-tools · main at 01234567")).toBeVisible();
  await page.getByText("2 look-ups in pump-tools").click();
  await expect(page.getByText("Read src/pump.ts lines 1 to 6")).toBeVisible();
  await clean(page);
  await expect(page.getByRole("button", { name: "npm test" })).toHaveCount(0);
  await page.getByRole("button", { name: "src/pump.ts:3" }).click();
  await expect(page.locator(".folder-file-lines [aria-current]")).toHaveText("export const limit = 4;");
  await shot(page, "lines");
  await input.fill("Why?");
  await input.press("Enter");
  await expect(page.getByText("Looking into pump-tools")).toHaveCount(2);
  expect(sent).toMatchObject([{ about: repo }, { about: repo }]);
  expect(sent.some(s => s.web)).toBe(false);
  await page.getByRole("button", { name: /^Look into/ }).click();
  await page.getByRole("button", { name: "Look into nothing" }).click();
  // The web stays off after reading the work, until it is pressed.
  await expect(page.getByRole("button", { name: "Web" })).toHaveAttribute("aria-pressed", "false");
  await input.fill("And in general?");
  await input.press("Enter");
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]!.about).toBeUndefined();
  expect(sent[2]!.web).toBeUndefined();
  await page.getByRole("button", { name: "Web" }).click();
  await input.fill("And elsewhere?");
  await input.press("Enter");
  await expect.poll(() => sent.length).toBe(4);
  expect(sent[3]!.web).toBe(true);
  expect(errors).toEqual([]);
});

test("status shows what needs the person, on a phone too, and leads into a question", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { sent } = await open(page);
  await expect(page.getByRole("button", { name: /My work.*What needs me now/ })).toBeVisible();
  await shot(page, "phone-empty");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Status" }).click();
  const panel = page.locator(".chat-status");
  await expect(panel.getByRole("region", { name: "Needs you" }).getByRole("link", { name: "Raise the pump limit" })).toHaveAttribute("href", "/packages/WP-1");
  await expect(panel).toContainText("pump-tools #12 · checks failing · draft");
  await expect(panel).toContainText("Could not read pull requests for old-tools.");
  await expect(panel).toContainText("Up to 8 recent repositories, 20 requests each.");
  await shot(page, "phone-status");
  await page.getByRole("button", { name: "Ask about this" }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveValue("What needs me now, and what should I look at first?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => sent[0]?.about).toBe("work");
});

test("Status opens with a mouse on a computer, on a new chat and beside an answer", async ({ page }) => {
  await open(page);
  const button = page.getByRole("button", { name: "Status" });
  // A real press at the middle of the button. A clipped button would not take it.
  const box = (await button.boundingBox())!;
  expect(box.width).toBeGreaterThan(40);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator(".chat-status")).toContainText("From pump-tools.");
  await expect(button).toBeHidden();
  await shot(page, "computer-status");
  await page.keyboard.press("Escape");
  await expect(button).toBeVisible();
  await page.getByRole("textbox", { name: "Message" }).fill("Hello?");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("The limit is 4")).toBeVisible();
  await page.setViewportSize({ width: 1000, height: 800 });
  await shot(page, "computer-answer");
});

test("a failed refresh hides old work until retry and no origin means unknown", async ({ page }) => {
  await open(page);
  let failing = false;
  await page.route("**/chat/status", route => failing
    ? route.fulfill({ status: 503, body: "{}" })
    : route.fulfill(json({ ...status, read: [], unread: [], pulls: [] })));
  await page.getByRole("button", { name: "Status" }).click();
  const panel = page.locator(".chat-status");
  await expect(panel).toContainText("No pull request list was read.");
  await expect(panel).toContainText("Raise the pump limit");
  failing = true;
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await expect(panel).toHaveCount(0);
  failing = false;
  await retry.click();
  await expect(panel).toContainText("Raise the pump limit");
});
