import { decisionTestView } from "../src/features/decisions/decisionTestView.js";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { AGENT, CARDS, CHAIN, event, INBOX } from "../src/test/decisionRecords.js";
import { json, mockApi } from "./mock-api.js";

/** Decisions in a real browser, over made-up records. DECISION_SHOTS=<dir> also saves pictures. */
const SHOTS = process.env.DECISION_SHOTS;

test.use({ actionTimeout: 10_000 });

async function expectRetryGap(retry: Locator) {
  await expect(retry).toBeFocused();
  const gap = await retry.evaluate(el => {
    const style = getComputedStyle(el);
    const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    return el.matches(":focus-visible") && outline > 0
      ? el.getBoundingClientRect().top - outline - el.previousElementSibling!.getBoundingClientRect().bottom : 0;
  });
  expect(gap).toBeGreaterThan(0);
}

async function open(page: Page) {
  await mockApi(page);
  await page.route(/\/events\?/, (r) => {
    const q = new URL(r.request().url()).searchParams;
    return r.fulfill(json(q.has("after") ? [] : [...CHAIN].reverse()));
  });
  await page.route(/\/inbox(\?|$)/, (r) => (r.request().headers()["accept"]?.includes("text/html") ? r.fallback() : r.fulfill(json(INBOX))));
  await page.route(/\/packages$/, (r) => (r.request().headers()["accept"]?.includes("text/html") ? r.fallback() : r.fulfill(json(CARDS))));
  await page.route(/\/packages\/WP-01\d\d$/, (r) => (r.request().headers()["accept"]?.includes("text/html") ? r.fallback() : r.fulfill(json(decisionTestView(r.request().url().split("/").at(-1)!)))));
  await page.goto("/decisions");
  await expect(page.getByRole("heading", { name: "Waiting on you (2)" })).toBeVisible();
}

for (const [name, size] of [["desktop", { width: 1440, height: 1100 }], ["phone", { width: 390, height: 844 }]] as const)
  test(`reads, opens and searches at ${name} width without sideways scroll`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page);
    const first = page.getByRole("article", { name: "Accept this work?" });
    await expect(first.locator(".dl-text")).toHaveText(["The check passed with a finding, so a person decides."]);
    await expect(first.getByRole("link", { name: "Open and decide" })).toBeInViewport();
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && [...document.querySelectorAll(".dl *")].every((el) => el.getBoundingClientRect().right <= window.innerWidth + 1));
    expect(await fits()).toBe(true);
    const checkAccessibility = async () => {
      const result = await new AxeBuilder({ page }).include(".dl").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([]);
    };
    await checkAccessibility();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/decisions-${name}-top.png` });

    await page.getByRole("searchbox", { name: "Search decisions" }).fill("steam");
    const row = page.getByRole("button", { name: /Two routes fit/ });
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Chosen by ben")).toBeVisible();
    expect(await fits()).toBe(true);
    await page.getByRole("searchbox", { name: "Search decisions" }).fill("");
    await page.getByRole("button", { name: "Accepted version 1" }).last().click();
    await expect(page.getByText("Signed with a passkey.")).toBeVisible();
    expect(await fits()).toBe(true);
    await checkAccessibility();
    if (SHOTS) {
      await row.evaluate((el) => el.closest(".dl-day")!.scrollIntoView());
      await page.screenshot({ path: `${SHOTS}/decisions-${name}-opened.png` });
    }
  });

test("a set aside decision leads to the one that replaced it", async ({ page }) => {
  await open(page);
  await page.getByRole("combobox", { name: "Show" }).selectOption("set-aside");
  await page.getByRole("button", { name: /Released version 1/ }).click();
  await page.locator(".dl-ref").click();
  const target = page.locator("button.dl-open", { hasText: "Sent back version 1" });
  await expect(target).toBeFocused();
  await expect(target).toHaveAttribute("aria-expanded", "true");
});

test("the actor and clock do not toggle the decision", async ({ page }) => {
  await open(page);
  const button = page.getByRole("button", { name: "Accepted version 1" }).last();
  const who = page.getByRole("article", { name: "Accepted version 1" }).last().locator(".dl-who");
  await who.locator("time").click({ timeout: 2000 });
  await who.locator("span").click({ timeout: 2000 });
  await expect(button).toHaveAttribute("aria-expanded", "false");
});

for (const width of [390, 1440]) test(`newest read failure at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await mockApi(page);
  let failing = true;
  await page.route(/\/events\?/, r => r.fulfill({ ...json([]), status: failing && r.request().url().includes("after=") ? 503 : 200 }));
  await page.goto("/decisions");
  await expect(page.getByText(/newest entries could not be read/)).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".dl")).not.toContainText(/No decision is recorded yet|record is empty|whole record/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).include(".dl").withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze()).violations).toEqual([]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/failure-${width}.png` });
  failing = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("The record is empty.")).toBeVisible();
  await expect(page.getByText(/newest entries could not be read/)).toHaveCount(0);
});

test("phone links and disclosures have room for touch", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const small = await page.locator(".dl-card a, .dl-go a, .dl-open, .dl-ref").evaluateAll(nodes =>
    nodes.filter(el => el.getBoundingClientRect().height < 24).map(el => el.className));
  expect(small).toEqual([]);
});

for (const width of [390, 1440]) test(`policy and check details at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await mockApi(page);
  const events = CHAIN.filter(e => e.seq === 13 || e.seq === 14).map(e => e.seq === 13
    ? { ...e, data: { ...e.data, shared_runtime: true, owner_override: true } } : e);
  await page.route(/\/events\?/, r => r.fulfill(json(r.request().url().includes("after=") ? [] : events.slice().reverse())));
  await page.route(/\/inbox(\?|$)/, r => r.fulfill(json({ items: [], waiting_on_others: [] })));
  await page.route(/\/packages$/, r => r.fulfill(json(CARDS)));
  const view = decisionTestView("WP-0103");
  await page.route(/\/packages\/WP-0103$/, r => r.fulfill(json({
    ...view, decisions: view.decisions.map(d => ({ ...d, assertion: { signature: "example" },
      signing_policy: { ...d.signing_policy, signed_by: "Sam" } })),
  })));
  await page.goto("/decisions");
  await page.getByRole("button", { name: "Accepted version 1" }).click();
  await expect(page.getByText(/Automatic under .*Policy signature recorded for Sam/)).toBeVisible();
  await expect(page.getByText(/Shared runtime.*owner override/)).toBeVisible();
  await expect(page.getByText("Signed with a passkey.")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const scan = await new AxeBuilder({ page }).include(".dl").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(scan.violations.map(v => v.id)).toEqual([]);
  if (SHOTS) {
    if (width === 390) await page.locator(".dl-detail").evaluate(el => el.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: `${SHOTS}/policy-${width}.png` });
  }
});

for (const width of [390, 1440]) test(`cached history and card recovery at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await mockApi(page);
  await page.clock.install();
  let failed = false;
  const events = CHAIN.filter(e => e.seq === 14);
  await page.route(/\/events\?/, r => r.fulfill(r.request().url().includes("after=")
    ? { ...json([]), status: failed ? 503 : 200 } : json(events)));
  await page.route(/\/packages$/, r => r.fulfill({ ...json(CARDS), status: failed ? 503 : 200 }));
  await page.route(/\/packages\/WP-0103$/, r => r.fulfill(json(decisionTestView("WP-0103"))));
  await page.route(/\/inbox(\?|$)/, r => r.fulfill(json({ items: [], waiting_on_others: [] })));
  await page.goto("/decisions");
  const entry = page.getByRole("button", { name: "Accepted version 1" });
  await entry.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/The card is still version/)).toBeVisible();
  failed = true;
  // Let the cached reads become stale, then use the app's ordinary focus refresh.
  await page.clock.fastForward(6000);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText(/newest entries could not be read/)).toBeVisible();
  await expect(page.getByText(/cards could not be refreshed/)).toBeVisible();
  await expect(page.getByText(/available records cannot confirm/)).toBeVisible();
  const inspect = async (state: string) => {
    await entry.evaluate(el => el.scrollIntoView({ block: "start" }));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const scan = await new AxeBuilder({ page }).include(".dl").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(scan.violations.map(v => v.id)).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${state}-${width}.png` });
  };
  await inspect("unconfirmed");
  failed = false;
  await page.getByRole("button", { name: "Try again" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/The card is still version/)).toBeVisible();
  await expect(page.locator(".dl [role=alert]")).toHaveCount(0);
  await inspect("recovered");
});

for (const width of [390, 1440]) test(`signing default and cached decision details at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await mockApi(page);
  await page.clock.install();
  const policy = { ...CHAIN[0]!, type: "settings.default-signing-policy-set", subject: "org" };
  const accepted = CHAIN.find(e => e.seq === 7)!;
  const evidence = [
    accepted,
    event(6, "package.pre-checked", accepted.subject, AGENT, { revision: 0, round: 1, outcome: "inconclusive" }),
    event(5, "output.mismatch", accepted.subject, { kind: "system", id: "control-plane" }, { revision: 0, run: "R-8", name: "plan" }),
    event(4, "package.pre-checked", accepted.subject, AGENT, { revision: 0, round: 1, outcome: "pass" }),
    event(3, "package.output", accepted.subject, AGENT, { revision: 0, round: 1 }),
    { ...CHAIN[0]!, seq: 2 },
    policy,
  ];
  let failing = false;
  await page.route(/\/events\?/, r => r.fulfill(json(r.request().url().includes("after=") ? [] : evidence)));
  await page.route(/\/inbox(\?|$)/, r => r.fulfill(json({ items: [], waiting_on_others: [] })));
  await page.route(/\/packages$/, r => r.fulfill(json(CARDS)));
  await page.route(/\/packages\/WP-0102$/, r => r.fulfill(failing ? { status: 503 } : json(decisionTestView("WP-0102"))));
  await page.goto("/decisions");
  const inspect = async (state: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const scan = await new AxeBuilder({ page }).include(".dl").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(scan.violations.map(v => [v.id, v.nodes.map(n => [n.target, n.failureSummary])])).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${state}-${width}.png` });
  };
  const exposed = async (target: Locator) => {
    await expect.poll(() => target.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    })).toBe(true);
  };
  const defaults = page.getByRole("button", { name: /organization.*signing default/ });
  await defaults.click();
  const scope = page.getByText(/eligible routine work.*without a project policy.*public or internal.*Nuclear-grade.*safety.*high-consequence/);
  await expect(scope).toBeVisible();
  await defaults.evaluate(el => el.scrollIntoView({ block: "center" }));
  await expect(scope).toBeInViewport({ ratio: 1 });
  // Walk back from the policy through the earlier disclosure and card to the filter.
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+Tab");
  const filter = page.getByRole("combobox", { name: "Show" });
  await expect(filter).toBeFocused();
  await exposed(filter);
  await inspect("filter-focus");
  if (width === 390) {
    await page.mouse.move(190, 510);
    await page.mouse.wheel(0, 480);
  }
  await exposed(scope);
  await inspect("default");
  await defaults.click();
  const project = page.getByRole("button", { name: /signing policy for project/ });
  await project.click();
  const limits = page.getByText(/eligible routine work on public or internal.*Nuclear-grade.*safety.*high-consequence/);
  await project.evaluate(el => el.scrollIntoView({ block: "center" }));
  await expect(limits).toBeInViewport({ ratio: 1 });
  await inspect("project");
  await project.click();

  const decision = page.getByRole("button", { name: "Accepted version 1" });
  await decision.focus();
  await page.keyboard.press("Enter");
  const reason = page.getByText(/The route clears/);
  await expect(reason).toBeVisible();
  const warning = page.getByText(/stored file.*digest after the earlier check and before the retry.*entry 5/);
  await expect(page.getByText(/earlier check passed.*entry 4/i)).toBeVisible();
  await expect(page.getByText(/inconclusive.*entry 6/i)).toBeVisible();
  await warning.evaluate(el => el.scrollIntoView({ block: "center" }));
  await expect(warning).toBeInViewport({ ratio: 1 });
  await inspect("mismatch");

  const notice = page.getByText(/Showing cached decision details/);
  failing = true;
  await page.clock.fastForward(6000);
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(notice).toBeVisible();
  await decision.evaluate(el => el.scrollIntoView({ block: "center" }));
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const retry = page.getByRole("button", { name: /Retry decision details for WP-0102/ });
  await expect(retry).toBeFocused();
  await exposed(retry);
  await expectRetryGap(retry);
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(reason).toBeVisible();
  await inspect("cached");
  failing = false;
  await page.keyboard.press("Enter");
  await expect(notice).toHaveCount(0);
  await expect(decision).toBeFocused();
  await exposed(decision);
  await expect(decision).toBeInViewport({ ratio: 1 });
  await expect(reason).toBeVisible();
  await inspect("refreshed");
});

for (const width of [390, 1440]) for (const cached of [false, true])
  test(`decision detail recovery with ${cached ? "a cached omission" : "no cache"} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockApi(page);
    await page.clock.install();
    const evidence = [7, 6, 20, 5].map((seq, i) => {
      const source = CHAIN.find(e => e.seq === seq)!;
      return event(4 - i, source.type, source.subject, source.actor, source.data);
    });
    const card = decisionTestView("WP-0102");
    await page.route(/\/events\?/, r => r.fulfill(json(r.request().url().includes("after=") ? [] : evidence)));
    await page.route(/\/inbox(\?|$)/, r => r.fulfill(json({ items: [], waiting_on_others: [] })));
    await page.route(/\/packages$/, r => r.fulfill(json(CARDS)));
    let reads = 0;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route(/\/packages\/WP-0102$/, async r => {
      expect(r.request().method()).toBe("GET");
      reads++;
      if (cached && reads === 1) return r.fulfill(json({ ...card, decisions: [] }));
      if (reads <= (cached ? 3 : 2)) return r.fulfill({ status: 503 });
      await pending;
      return r.fulfill(json(card));
    });
    await page.goto("/decisions");
    const decision = page.getByRole("button", { name: "Accepted version 1" });
    await decision.focus();
    await page.keyboard.press("Enter");
    const retry = page.getByRole("button", { name: /Retry decision details for WP-0102, DEC-0002/ });
    const reason = page.getByText(/The route clears/);
    if (cached) {
      await expect(page.getByText(/holds no decision/)).toBeVisible();
      await expect(retry).toHaveCount(0);
      await page.clock.fastForward(6000);
      await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    }
    await expect(page.getByText(cached ? /cached card.*refresh failed/i : /own record could not be read/)).toBeVisible();
    await expect(reason).toHaveCount(0);
    await expect(page.getByText(/digest before the check .*entry 2/)).toBeVisible();
    await expect(page.getByText(/passed.*entry 3/)).toBeVisible();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(retry).toBeFocused();
    const inspect = async (state: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [...document.querySelectorAll(".dl *")].every(el => el.getBoundingClientRect().right <= innerWidth + 1))).toBe(true);
      const scan = await new AxeBuilder({ page }).include(".dl").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
      expect(scan.violations.map(v => v.id)).toEqual([]);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/${cached ? "omitted" : "initial"}-${state}-${width}.png` });
    };
    await page.keyboard.press("Enter");
    await expect.poll(() => reads).toBe(cached ? 3 : 2);
    await expect(retry).toBeEnabled();
    await expect(retry).toBeFocused();
    await expect(retry).toBeInViewport({ ratio: 1 });
    await expectRetryGap(retry);
    await inspect("failed");
    await page.keyboard.press("Enter");
    await expect(retry).toBeDisabled();
    await page.keyboard.press("Enter");
    await expect(retry).toBeFocused();
    if (cached) await page.keyboard.press("Shift+Tab");
    const cardLink = page.locator(".dl-card a");
    if (cached) await expect(cardLink).toBeFocused();
    release();
    await expect(reason).toBeVisible();
    await expect(retry).toHaveCount(0);
    await expect(page.getByText("Signed with a passkey.")).toBeVisible();
    expect(reads).toBe(cached ? 4 : 3);
    if (cached) await expect(cardLink).toBeFocused();
    else await expect(decision).toBeFocused();
    await inspect("recovered");
  });

for (const width of [390, 1440]) test(`attempt records and a stale Inbox at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 844 });
  await mockApi(page);
  const system = { kind: "system", id: "control-plane" };
  const timeout = (seq: number, id: string) => event(seq, "package.checker-attempt", id, system, {
    revision: 0, round: 1, outcome: "timeout", counts_as: "inconclusive", attempt: `CA-${seq}`, run_id: `R-${seq}`,
  });
  const events = [
    event(1, "package.output", "WP-0101", system, { revision: 0, round: 1 }),
    timeout(2, "WP-0101"), CHAIN.find(e => e.seq === 18)!,
    ...CHAIN.filter(e => e.seq === 22 || e.seq === 23), timeout(24, "WP-0104"),
    event(26, "decision.accept", "WP-0104", { kind: "human", id: "ben" }, { revision: 0, status: "accepted" }),
  ];
  await page.route(/\/events\?/, r => r.fulfill(json(r.request().url().includes("after=") ? [] : events.slice().reverse())));
  await page.route(/\/inbox(\?|$)/, r => r.fulfill(json(INBOX)));
  await page.route(/\/packages$/, r => r.fulfill(json(CARDS)));
  await page.route(/\/packages\/WP-0101$/, r => r.fulfill(json(decisionTestView("WP-0101"))));
  await page.goto("/decisions");
  await expect(page.getByRole("heading", { name: "Waiting on you (1)" })).toBeVisible();
  await expect(page.getByText("Accept this work?")).toHaveCount(0);
  for (const [title, seq] of [["Sent back", 2], ["Accepted", 24]] as const) {
    const button = page.getByRole("button", { name: `${title} version 1` });
    await button.focus();
    await page.keyboard.press("Enter");
    const article = page.getByRole("article", { name: `${title} version 1` });
    const record = article.getByText(new RegExp(`timeout.*inconclusive.*entry ${seq}`));
    await expect(record).toBeVisible();
    await expect(article).toContainText(seq === 2 ? /No pre-check verdict/ : /passed.*entry 23.*recorded after/);
    await expect(article).not.toContainText(/No check is|last check|retry/i);
    await record.evaluate(el => el.scrollIntoView({ block: "center" }));
    await expect(record).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll(".dl *")].every(el => el.getBoundingClientRect().right <= innerWidth + 1))).toBe(true);
    const scan = await new AxeBuilder({ page }).include(".dl").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(scan.violations.map(v => v.id)).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/attempt-${seq}-${width}.png` });
    await button.press("Enter");
  }
});
